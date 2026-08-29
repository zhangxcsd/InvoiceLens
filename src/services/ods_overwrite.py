"""
同文件覆盖（force_reimport）支撑：

- 按 file_hash 定位上次成功落地的 Parquet
- 新数据 staging 提交成功后删除旧文件，并摘掉旧会话日志中的路径引用
- 维护 ods_file_fingerprint 的 last_* 归属，保证删除批次/会话后可再次正常导入
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


def _safe_json_loads(raw: Any) -> Any:
    if raw is None:
        return None
    if isinstance(raw, (list, dict)):
        return raw
    try:
        return json.loads(str(raw))
    except Exception:
        return None


def _file_logs_from_detail(detail: Any) -> tuple[list[dict[str, Any]], str]:
    """返回 (file_logs, shape)：shape 为 list | wrapped | empty。"""
    if isinstance(detail, list):
        return [x for x in detail if isinstance(x, dict)], "list"
    if isinstance(detail, dict):
        logs = detail.get("file_logs")
        if isinstance(logs, list):
            return [x for x in logs if isinstance(x, dict)], "wrapped"
    return [], "empty"


def _dump_detail_with_file_logs(detail: Any, shape: str, file_logs: list[dict[str, Any]]) -> str:
    if shape == "wrapped" and isinstance(detail, dict):
        out = dict(detail)
        out["file_logs"] = file_logs
        return json.dumps(out, ensure_ascii=False)
    return json.dumps(file_logs, ensure_ascii=False)


def _norm_paths(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for x in raw:
        s = str(x or "").strip()
        if not s or s in seen:
            continue
        seen.add(s)
        out.append(s)
    return out


def fingerprint_has_last_columns(conn: Any) -> bool:
    try:
        cols = {str(r[0]).lower() for r in conn.execute("DESCRIBE ods_file_fingerprint").fetchall()}
        return "last_success_import_batch_id" in cols and "last_parquet_paths" in cols
    except Exception:
        return False


def resolve_prior_file_landing(conn: Any, *, file_hash: str) -> dict[str, Any] | None:
    """
    定位同 file_hash 当前有效落地（用于覆盖前快照）。

    返回：
      {
        batch_id, session_id,
        parquet_paths, raw_parquet_paths,
        source: fingerprint_last | fingerprint_first | load_log_scan
      }
    找不到则 None。
    """
    fh = str(file_hash or "").strip()
    if not fh or conn is None:
        return None

    has_last = fingerprint_has_last_columns(conn)
    try:
        if has_last:
            row = conn.execute(
                """
                SELECT
                  first_success_import_batch_id,
                  first_success_import_session_id,
                  last_success_import_batch_id,
                  last_success_import_session_id,
                  last_status,
                  last_parquet_paths,
                  last_raw_parquet_paths
                FROM ods_file_fingerprint
                WHERE file_hash = ?
                """,
                [fh],
            ).fetchone()
        else:
            row = conn.execute(
                """
                SELECT
                  first_success_import_batch_id,
                  first_success_import_session_id,
                  NULL, NULL, last_status, NULL, NULL
                FROM ods_file_fingerprint
                WHERE file_hash = ?
                """,
                [fh],
            ).fetchone()
    except Exception as exc:
        logger.warning("resolve_prior_file_landing fingerprint 查询失败: %s", exc)
        row = None

    if row is not None:
        first_b, first_s, last_b, last_s, last_status, last_paths_raw, last_raw_raw = row
        if str(last_status or "") in ("成功", "警告", "已覆盖取代"):
            paths = _norm_paths(_safe_json_loads(last_paths_raw))
            raw_paths = _norm_paths(_safe_json_loads(last_raw_raw))
            b = str(last_b or "").strip() or str(first_b or "").strip()
            s = str(last_s or "").strip() or str(first_s or "").strip()
            if paths and any(_path_exists(p) for p in paths):
                return {
                    "batch_id": b,
                    "session_id": s,
                    "parquet_paths": [p for p in paths if _path_exists(p)],
                    "raw_parquet_paths": [p for p in raw_paths if _path_exists(p)],
                    "source": "fingerprint_last",
                }
            # 指纹有归属但路径列空：回退到该会话 detail 扫描
            scanned = _scan_session_for_file_hash(conn, batch_id=b, session_id=s, file_hash=fh)
            if scanned:
                scanned["source"] = "fingerprint_first" if not last_b else "fingerprint_last"
                return scanned

    # 全库扫描最近会话（兼容旧指纹无 last_*）
    return _scan_recent_logs_for_file_hash(conn, file_hash=fh)


def _path_exists(p: str) -> bool:
    try:
        return bool(p) and Path(p).is_file()
    except Exception:
        return False


def _scan_session_for_file_hash(
    conn: Any, *, batch_id: str, session_id: str, file_hash: str
) -> dict[str, Any] | None:
    b = str(batch_id or "").strip()
    s = str(session_id or "").strip()
    fh = str(file_hash or "").strip()
    if not b or not s or not fh:
        return None
    try:
        row = conn.execute(
            """
            SELECT detail_json
            FROM ods_load_log
            WHERE import_batch_id = ? AND import_session_id = ?
            LIMIT 1
            """,
            [b, s],
        ).fetchone()
    except Exception:
        return None
    if not row:
        return None
    detail = _safe_json_loads(row[0])
    file_logs, _ = _file_logs_from_detail(detail)
    parquet_paths: list[str] = []
    raw_paths: list[str] = []
    for item in file_logs:
        if str(item.get("file_hash") or "").strip() != fh:
            continue
        if str(item.get("status") or "") in ("跳过重复", "失败"):
            continue
        parquet_paths.extend(_norm_paths(item.get("written_parquet_files")))
        raw_paths.extend(_norm_paths(item.get("written_raw_parquet_files")))
    parquet_paths = [p for p in _norm_paths(parquet_paths) if _path_exists(p)]
    raw_paths = [p for p in _norm_paths(raw_paths) if _path_exists(p)]
    if not parquet_paths:
        return None
    return {
        "batch_id": b,
        "session_id": s,
        "parquet_paths": parquet_paths,
        "raw_parquet_paths": raw_paths,
        "source": "load_log_scan",
    }


def _scan_recent_logs_for_file_hash(conn: Any, *, file_hash: str, limit: int = 80) -> dict[str, Any] | None:
    fh = str(file_hash or "").strip()
    if not fh:
        return None
    try:
        rows = conn.execute(
            """
            SELECT import_batch_id, import_session_id, detail_json
            FROM ods_load_log
            ORDER BY load_time DESC
            LIMIT ?
            """,
            [int(limit)],
        ).fetchall()
    except Exception:
        return None
    for b, s, detail_raw in rows or []:
        detail = _safe_json_loads(detail_raw)
        file_logs, _ = _file_logs_from_detail(detail)
        parquet_paths: list[str] = []
        raw_paths: list[str] = []
        for item in file_logs:
            if str(item.get("file_hash") or "").strip() != fh:
                continue
            if str(item.get("status") or "") in ("跳过重复", "失败"):
                continue
            if item.get("superseded_by_session_id"):
                continue
            parquet_paths.extend(_norm_paths(item.get("written_parquet_files")))
            raw_paths.extend(_norm_paths(item.get("written_raw_parquet_files")))
        parquet_paths = [p for p in _norm_paths(parquet_paths) if _path_exists(p)]
        raw_paths = [p for p in _norm_paths(raw_paths) if _path_exists(p)]
        if parquet_paths:
            return {
                "batch_id": str(b or "").strip(),
                "session_id": str(s or "").strip(),
                "parquet_paths": parquet_paths,
                "raw_parquet_paths": raw_paths,
                "source": "load_log_scan",
            }
    return None


def unlink_paths_quietly(paths: list[str]) -> tuple[list[str], list[str]]:
    """删除文件；返回 (removed, skipped)。"""
    removed: list[str] = []
    skipped: list[str] = []
    for p in _norm_paths(paths):
        try:
            pp = Path(p)
            if not pp.exists():
                continue
            if not pp.is_file():
                skipped.append(p)
                continue
            pp.unlink()
            removed.append(str(pp))
            try:
                parent = pp.parent
                if parent.exists() and parent.is_dir() and not any(parent.iterdir()):
                    parent.rmdir()
            except Exception:
                pass
        except Exception as exc:
            skipped.append(f"{p} ({type(exc).__name__}: {exc})")
    return removed, skipped


def patch_session_log_remove_paths(
    conn: Any,
    *,
    batch_id: str,
    session_id: str,
    file_hash: str,
    removed_paths: list[str],
    superseded_by_batch: str,
    superseded_by_session: str,
) -> bool:
    """
    从旧会话 ods_load_log 摘掉已覆盖路径，并把对应 file_log 标为 superseded。
    不删除整行日志（保留审计）。
    """
    b = str(batch_id or "").strip()
    s = str(session_id or "").strip()
    fh = str(file_hash or "").strip()
    if not b or not s or conn is None:
        return False
    # 同一会话内覆盖：由本次 INSERT OR REPLACE 重写，无需补丁
    if b == str(superseded_by_batch or "").strip() and s == str(superseded_by_session or "").strip():
        return True

    try:
        row = conn.execute(
            """
            SELECT parquet_paths, detail_json
            FROM ods_load_log
            WHERE import_batch_id = ? AND import_session_id = ?
            LIMIT 1
            """,
            [b, s],
        ).fetchone()
    except Exception as exc:
        logger.warning("patch_session_log_remove_paths 查询失败: %s", exc)
        return False
    if not row:
        return False

    remove_set = set(_norm_paths(removed_paths))
    old_paths = _norm_paths(_safe_json_loads(row[0]))
    new_paths = [p for p in old_paths if p not in remove_set]

    detail = _safe_json_loads(row[1])
    file_logs, shape = _file_logs_from_detail(detail)
    patched_logs: list[dict[str, Any]] = []
    for item in file_logs:
        it = dict(item)
        if fh and str(it.get("file_hash") or "").strip() == fh:
            it["status"] = "已覆盖取代"
            it["superseded_by_batch_id"] = superseded_by_batch
            it["superseded_by_session_id"] = superseded_by_session
            it["written_parquet_files"] = []
            it["written_raw_parquet_files"] = []
            it["rows_written_ods"] = 0
            it["reason"] = (
                f"已被后续会话覆盖取代：{superseded_by_batch}/{superseded_by_session}"
            )
        else:
            w = _norm_paths(it.get("written_parquet_files"))
            wr = _norm_paths(it.get("written_raw_parquet_files"))
            it["written_parquet_files"] = [p for p in w if p not in remove_set]
            it["written_raw_parquet_files"] = [p for p in wr if p not in remove_set]
        patched_logs.append(it)

    try:
        conn.execute(
            """
            UPDATE ods_load_log
            SET parquet_paths = ?, detail_json = ?
            WHERE import_batch_id = ? AND import_session_id = ?
            """,
            [
                json.dumps(new_paths, ensure_ascii=False),
                _dump_detail_with_file_logs(detail, shape, patched_logs),
                b,
                s,
            ],
        )
        return True
    except Exception as exc:
        logger.warning("patch_session_log_remove_paths 更新失败: %s", exc)
        return False


def finalize_same_file_overwrite(
    conn: Any,
    *,
    file_hash: str,
    prior: dict[str, Any] | None,
    new_batch_id: str,
    new_session_id: str,
    new_parquet_paths: list[str],
    new_raw_parquet_paths: list[str] | None = None,
) -> dict[str, Any]:
    """
    新落地成功后：删旧 Parquet、摘旧会话引用。
    不更新指纹（由 upsert_fingerprint_after_success 统一写）。
    """
    out: dict[str, Any] = {
        "overwrite_applied": False,
        "removed_parquet_paths": [],
        "removed_raw_parquet_paths": [],
        "skipped_paths": [],
        "prior_batch_id": None,
        "prior_session_id": None,
        "log_patched": False,
    }
    if not prior or not conn:
        return out

    prior_batch = str(prior.get("batch_id") or "").strip()
    prior_session = str(prior.get("session_id") or "").strip()
    old_paths = _norm_paths(prior.get("parquet_paths"))
    old_raw = _norm_paths(prior.get("raw_parquet_paths"))
    # 避免误删刚写出的新文件（同路径极罕见，但仍防护）
    new_set = set(_norm_paths(new_parquet_paths)) | set(_norm_paths(new_raw_parquet_paths or []))
    old_paths = [p for p in old_paths if p not in new_set]
    old_raw = [p for p in old_raw if p not in new_set]

    removed, skipped = unlink_paths_quietly(old_paths)
    removed_raw, skipped_raw = unlink_paths_quietly(old_raw)
    skipped.extend(skipped_raw)

    log_patched = patch_session_log_remove_paths(
        conn,
        batch_id=prior_batch,
        session_id=prior_session,
        file_hash=str(file_hash or "").strip(),
        removed_paths=removed + removed_raw,
        superseded_by_batch=str(new_batch_id or "").strip(),
        superseded_by_session=str(new_session_id or "").strip(),
    )

    out.update(
        {
            "overwrite_applied": bool(removed or removed_raw or log_patched),
            "removed_parquet_paths": removed,
            "removed_raw_parquet_paths": removed_raw,
            "skipped_paths": skipped,
            "prior_batch_id": prior_batch or None,
            "prior_session_id": prior_session or None,
            "log_patched": bool(log_patched),
        }
    )
    return out


def upsert_fingerprint_after_success(
    conn: Any,
    *,
    file_hash: str,
    batch_id: str,
    session_id: str,
    status: str,
    parquet_paths: list[str],
    raw_parquet_paths: list[str] | None = None,
) -> None:
    """成功/警告写出后更新指纹；保留 first_*，刷新 last_* 与路径。"""
    fh = str(file_hash or "").strip()
    if not fh or conn is None:
        return
    b = str(batch_id or "").strip()
    s = str(session_id or "").strip()
    st = str(status or "成功").strip() or "成功"
    paths_json = json.dumps(_norm_paths(parquet_paths), ensure_ascii=False)
    raw_json = json.dumps(_norm_paths(raw_parquet_paths or []), ensure_ascii=False)
    has_last = fingerprint_has_last_columns(conn)

    try:
        exists = conn.execute(
            """
            SELECT first_success_import_batch_id, first_success_import_session_id
            FROM ods_file_fingerprint
            WHERE file_hash = ?
            """,
            [fh],
        ).fetchone()
    except Exception:
        exists = None

    first_batch = b if exists is None else (exists[0] or b)
    first_session = s if exists is None else (exists[1] or s)

    try:
        if has_last:
            conn.execute(
                """
                INSERT OR REPLACE INTO ods_file_fingerprint(
                    file_hash,
                    first_success_import_batch_id,
                    first_success_import_session_id,
                    last_status,
                    last_seen_at,
                    updated_at,
                    last_success_import_batch_id,
                    last_success_import_session_id,
                    last_parquet_paths,
                    last_raw_parquet_paths
                )
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, ?, ?, ?, ?)
                """,
                [fh, first_batch, first_session, st, b, s, paths_json, raw_json],
            )
        else:
            conn.execute(
                """
                INSERT OR REPLACE INTO ods_file_fingerprint(
                    file_hash,
                    first_success_import_batch_id,
                    first_success_import_session_id,
                    last_status,
                    last_seen_at,
                    updated_at
                )
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
                """,
                [fh, first_batch, first_session, st],
            )
    except Exception as exc:
        logger.warning("upsert_fingerprint_after_success 失败: %s", exc)


def clear_fingerprints_for_session(conn: Any, *, batch_id: str, session_id: str) -> int:
    """删除会话落地后：清掉以该会话为 last（或仅 first）归属的指纹，避免空跳过。"""
    b = str(batch_id or "").strip()
    s = str(session_id or "").strip()
    if not b or not s or conn is None:
        return 0
    n = 0
    try:
        if fingerprint_has_last_columns(conn):
            r = conn.execute(
                """
                DELETE FROM ods_file_fingerprint
                WHERE
                  (last_success_import_batch_id = ? AND last_success_import_session_id = ?)
                  OR (
                    (last_success_import_batch_id IS NULL OR trim(CAST(last_success_import_batch_id AS VARCHAR)) = '')
                    AND first_success_import_batch_id = ?
                    AND first_success_import_session_id = ?
                  )
                """,
                [b, s, b, s],
            )
            try:
                n = int(r.rowcount or 0)
            except Exception:
                n = 0
        else:
            r = conn.execute(
                """
                DELETE FROM ods_file_fingerprint
                WHERE first_success_import_batch_id = ?
                  AND first_success_import_session_id = ?
                """,
                [b, s],
            )
            try:
                n = int(r.rowcount or 0)
            except Exception:
                n = 0
    except Exception as exc:
        logger.warning("clear_fingerprints_for_session 失败: %s", exc)
    return n


def clear_fingerprints_for_batch(conn: Any, *, batch_id: str) -> int:
    b = str(batch_id or "").strip()
    if not b or conn is None:
        return 0
    n = 0
    try:
        if fingerprint_has_last_columns(conn):
            r = conn.execute(
                """
                DELETE FROM ods_file_fingerprint
                WHERE last_success_import_batch_id = ?
                   OR (
                     (last_success_import_batch_id IS NULL OR trim(CAST(last_success_import_batch_id AS VARCHAR)) = '')
                     AND first_success_import_batch_id = ?
                   )
                """,
                [b, b],
            )
            try:
                n = int(r.rowcount or 0)
            except Exception:
                n = 0
        else:
            r = conn.execute(
                """
                DELETE FROM ods_file_fingerprint
                WHERE first_success_import_batch_id = ?
                """,
                [b],
            )
            try:
                n = int(r.rowcount or 0)
            except Exception:
                n = 0
    except Exception as exc:
        logger.warning("clear_fingerprints_for_batch 失败: %s", exc)
    return n


def prior_landing_still_present(conn: Any, *, file_hash: str) -> tuple[bool, dict[str, Any] | None]:
    """供跳过重复判定：同 hash 是否仍有有效落地。"""
    prior = resolve_prior_file_landing(conn, file_hash=file_hash)
    if not prior:
        return False, None
    paths = _norm_paths(prior.get("parquet_paths"))
    if any(_path_exists(p) for p in paths):
        return True, prior
    return False, prior
