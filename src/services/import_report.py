"""
导入会话报告落盘：便于日后查阅，与 ODS Parquet 解耦。

目录约定：
  data/import_reports/{batch_id}/{session_id}.json
  data/import_reports/{batch_id}/{session_id}.md   （简短可读摘要）

清演示数据时：仅删除 demo_analysis_ 前缀批次目录；可选整目录恢复为空初始态。
真实试跑批次报告默认保留。
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

_SCHEMA_VERSION = 1
_DEMO_PREFIX_DEFAULT = "demo_analysis_"


def _project_root() -> Path:
    return Path(__file__).resolve().parents[2]


def default_import_reports_dir() -> Path:
    env = (os.getenv("INVOICELENS_IMPORT_REPORTS_DIR") or "").strip()
    if env:
        return Path(env)
    return _project_root() / "data" / "import_reports"


def sanitize_path_segment(value: str, *, fallback: str = "unknown") -> str:
    """批次/会话 ID 用作目录名时去掉危险字符。"""
    s = str(value or "").strip()
    if not s:
        return fallback
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", s)
    s = s.strip(" .")
    return s or fallback


def report_paths(
    *,
    batch_id: str,
    session_id: str,
    reports_dir: Path | None = None,
) -> dict[str, Path]:
    root = Path(reports_dir) if reports_dir is not None else default_import_reports_dir()
    batch_seg = sanitize_path_segment(batch_id, fallback="batch")
    sess_seg = sanitize_path_segment(session_id, fallback="session")
    folder = root / batch_seg
    return {
        "root": root,
        "folder": folder,
        "json": folder / f"{sess_seg}.json",
        "md": folder / f"{sess_seg}.md",
    }


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def build_import_report_payload(
    *,
    batch_id: str,
    session_id: str,
    excel_paths: list[str] | None = None,
    path_labels: list[str] | None = None,
    target_sheet_keys: list[str] | None = None,
    fail_policy: str | None = None,
    force_reimport: bool = False,
    field_mapping_template: dict[str, Any] | None = None,
    summary: dict[str, Any] | None = None,
    events: list[dict[str, Any]] | None = None,
    post_dwd: dict[str, Any] | None = None,
    ods_dir: str | None = None,
) -> dict[str, Any]:
    """从会话事件与元数据组装报告 JSON（不写盘）。"""
    file_results: list[dict[str, Any]] = []
    reject_samples: list[dict[str, Any]] = []
    reject_ranges: list[dict[str, Any]] = []
    for ev in events or []:
        if not isinstance(ev, dict):
            continue
        if str(ev.get("type") or "") != "file_result":
            continue
        payload = ev.get("payload") if isinstance(ev.get("payload"), dict) else {}
        file_name = str(payload.get("file_name") or "")
        file_results.append(
            {
                "file_key": payload.get("file_key"),
                "file_name": file_name,
                "file_index": payload.get("file_index"),
                "path_label": payload.get("path_label"),
                "result": payload.get("result"),
                "reason": payload.get("reason"),
                "exception_type": payload.get("exception_type"),
                "rows_loaded": payload.get("rows_loaded"),
                "rows_written_ods": payload.get("rows_written_ods"),
                "rows_dropped_within_file": payload.get("rows_dropped_within_file"),
            }
        )
        samples = payload.get("reject_row_samples")
        if isinstance(samples, list):
            for s in samples:
                if isinstance(s, dict):
                    reject_samples.append({"file_name": file_name, **s})
        ranges = payload.get("reject_row_ranges")
        if isinstance(ranges, list):
            for r in ranges:
                if isinstance(r, dict):
                    reject_ranges.append({"file_name": file_name, **r})

    sources: list[dict[str, Any]] = []
    paths = list(excel_paths or [])
    labels = list(path_labels or [])
    for i, p in enumerate(paths):
        entry: dict[str, Any] = {"absolute_path": p, "file_name": Path(p).name}
        if i < len(labels) and str(labels[i]).strip():
            entry["path_label"] = str(labels[i]).strip()
        try:
            st = Path(p).stat()
            entry["size_bytes"] = int(st.st_size)
            entry["mtime"] = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).replace(
                microsecond=0
            ).isoformat()
        except OSError:
            pass
        sources.append(entry)

    written_at = _utc_now_iso()
    return {
        "schema_version": _SCHEMA_VERSION,
        "written_at": written_at,
        "import_batch_id": batch_id,
        "import_session_id": session_id,
        "ods_dir": ods_dir,
        "source_files": sources,
        "target_sheet_keys": list(target_sheet_keys or []),
        "fail_policy": fail_policy,
        "force_reimport": bool(force_reimport),
        "field_mapping_template": field_mapping_template,
        "summary": dict(summary or {}),
        "files": file_results,
        "reject_row_samples": reject_samples[:200],
        "reject_row_ranges": reject_ranges[:200],
        "post_dwd": post_dwd,
        # landed=仍有/曾有落盘意图；deleted=ODS 产物已由用户删除（台账保留）
        "ods_lifecycle": {
            "status": "landed",
            "updated_at": written_at,
        },
        "note": "本报告为导入台账归档；不含源 Excel 副本。清演示数据时仅清除 demo_analysis_ 批次报告。",
    }


def _lifecycle_status(payload: dict[str, Any]) -> str:
    life = payload.get("ods_lifecycle")
    if isinstance(life, dict):
        st = str(life.get("status") or "").strip().lower()
        if st:
            return st
    return "landed"


def _render_markdown_summary(payload: dict[str, Any]) -> str:
    summary = payload.get("summary") if isinstance(payload.get("summary"), dict) else {}
    life = payload.get("ods_lifecycle") if isinstance(payload.get("ods_lifecycle"), dict) else {}
    life_status = _lifecycle_status(payload)
    life_label = "已删除（ODS 产物已清除）" if life_status == "deleted" else "已落盘/有效"
    lines = [
        f"# 导入报告 {payload.get('import_batch_id')} / {payload.get('import_session_id')}",
        "",
        f"- 写入时间：`{payload.get('written_at')}`",
        f"- ODS 状态：`{life_label}`",
    ]
    if life_status == "deleted":
        lines.append(f"- 删除时间：`{life.get('deleted_at') or life.get('updated_at') or '—'}`")
        if life.get("delete_scope"):
            lines.append(f"- 删除范围：`{life.get('delete_scope')}`")
        if life.get("reason"):
            lines.append(f"- 删除原因：`{life.get('reason')}`")
    lines.extend(
        [
            f"- 成功文件：{summary.get('success_files', '—')}",
            f"- 失败文件：{summary.get('failed_files', '—')}",
            f"- 跳过文件：{summary.get('skipped_files', '—')}",
            f"- 拒收样本数：{len(payload.get('reject_row_samples') or [])}",
            "",
            "## 源文件",
            "",
        ]
    )
    for src in payload.get("source_files") or []:
        if not isinstance(src, dict):
            continue
        path = src.get("absolute_path") or src.get("path_label") or src.get("file_name")
        lines.append(f"- `{path}`")
    files = payload.get("files") or []
    if files:
        lines.extend(["", "## 按文件结果", ""])
        for f in files:
            if not isinstance(f, dict):
                continue
            name = f.get("file_name") or "?"
            result = f.get("result") or "?"
            reason = f.get("reason")
            extra = f"（{reason}）" if reason else ""
            lines.append(f"- {name}: **{result}**{extra}")
    post = payload.get("post_dwd")
    if isinstance(post, dict):
        lines.extend(
            [
                "",
                "## 导入后 DWD",
                "",
                f"- ok: `{post.get('ok')}`",
            ]
        )
        if post.get("error"):
            lines.append(f"- error: `{post.get('error')}`")
    lines.append("")
    return "\n".join(lines)


def write_import_session_report(
    *,
    batch_id: str,
    session_id: str,
    excel_paths: list[str] | None = None,
    path_labels: list[str] | None = None,
    target_sheet_keys: list[str] | None = None,
    fail_policy: str | None = None,
    force_reimport: bool = False,
    field_mapping_template: dict[str, Any] | None = None,
    summary: dict[str, Any] | None = None,
    events: list[dict[str, Any]] | None = None,
    post_dwd: dict[str, Any] | None = None,
    ods_dir: str | None = None,
    reports_dir: Path | None = None,
) -> dict[str, Any]:
    """写入 JSON + Markdown 报告；失败不抛到导入主流程（返回 ok=false）。"""
    try:
        paths = report_paths(batch_id=batch_id, session_id=session_id, reports_dir=reports_dir)
        paths["folder"].mkdir(parents=True, exist_ok=True)
        # 保持目录可被 git 跟踪为空态
        gitkeep = paths["root"] / ".gitkeep"
        if not gitkeep.exists():
            try:
                gitkeep.write_text("", encoding="utf-8")
            except OSError:
                pass

        payload = build_import_report_payload(
            batch_id=batch_id,
            session_id=session_id,
            excel_paths=excel_paths,
            path_labels=path_labels,
            target_sheet_keys=target_sheet_keys,
            fail_policy=fail_policy,
            force_reimport=force_reimport,
            field_mapping_template=field_mapping_template,
            summary=summary,
            events=events,
            post_dwd=post_dwd,
            ods_dir=ods_dir,
        )
        tmp_json = paths["json"].with_suffix(".json.tmp")
        tmp_md = paths["md"].with_suffix(".md.tmp")
        tmp_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp_md.write_text(_render_markdown_summary(payload), encoding="utf-8")
        tmp_json.replace(paths["json"])
        tmp_md.replace(paths["md"])
        try:
            relative_json = str(paths["json"].relative_to(paths["root"]))
        except ValueError:
            relative_json = str(paths["json"])
        return {
            "ok": True,
            "import_batch_id": batch_id,
            "import_session_id": session_id,
            "json_path": str(paths["json"]),
            "md_path": str(paths["md"]),
            "relative_json": relative_json,
        }
    except Exception as exc:  # noqa: BLE001
        logger.exception("write_import_session_report")
        return {
            "ok": False,
            "import_batch_id": batch_id,
            "import_session_id": session_id,
            "error": {"message": str(exc), "exception_type": type(exc).__name__},
        }


def read_import_session_report(
    *,
    batch_id: str,
    session_id: str,
    reports_dir: Path | None = None,
) -> dict[str, Any]:
    paths = report_paths(batch_id=batch_id, session_id=session_id, reports_dir=reports_dir)
    if not paths["json"].is_file():
        return {
            "ok": False,
            "error": {"message": "未找到该批次/会话的导入报告"},
            "json_path": str(paths["json"]),
        }
    try:
        raw = json.loads(paths["json"].read_text(encoding="utf-8"))
        return {
            "ok": True,
            "report": raw,
            "json_path": str(paths["json"]),
            "md_path": str(paths["md"]) if paths["md"].is_file() else None,
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "ok": False,
            "error": {"message": str(exc), "exception_type": type(exc).__name__},
            "json_path": str(paths["json"]),
        }



def _write_report_payload_files(paths: dict[str, Path], payload: dict[str, Any]) -> None:
    tmp_json = paths["json"].with_suffix(".json.tmp")
    tmp_md = paths["md"].with_suffix(".md.tmp")
    tmp_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_md.write_text(_render_markdown_summary(payload), encoding="utf-8")
    tmp_json.replace(paths["json"])
    tmp_md.replace(paths["md"])


def _mark_one_report_deleted(
    *,
    json_path: Path,
    delete_scope: str,
    reason: str,
    deleted_at: str,
) -> dict[str, Any]:
    """回写单份报告为 deleted；报告不存在则 skipped。"""
    if not json_path.is_file():
        return {
            "ok": True,
            "skipped": True,
            "reason": "report_missing",
            "json_path": str(json_path),
        }
    try:
        raw = json.loads(json_path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return {
                "ok": False,
                "error": {"message": "报告 JSON 根节点不是对象"},
                "json_path": str(json_path),
            }
        prev = raw.get("ods_lifecycle") if isinstance(raw.get("ods_lifecycle"), dict) else {}
        # 已删除则刷新元数据，仍视为成功（幂等）
        raw["ods_lifecycle"] = {
            **prev,
            "status": "deleted",
            "updated_at": deleted_at,
            "deleted_at": deleted_at,
            "delete_scope": delete_scope,
            "reason": reason,
        }
        batch_id = str(raw.get("import_batch_id") or json_path.parent.name)
        session_id = str(raw.get("import_session_id") or json_path.stem)
        paths = {
            "root": json_path.parent.parent,
            "folder": json_path.parent,
            "json": json_path,
            "md": json_path.with_suffix(".md"),
        }
        _write_report_payload_files(paths, raw)
        return {
            "ok": True,
            "skipped": False,
            "import_batch_id": batch_id,
            "import_session_id": session_id,
            "json_path": str(json_path),
            "ods_lifecycle_status": "deleted",
            "deleted_at": deleted_at,
        }
    except Exception as exc:  # noqa: BLE001
        logger.exception("mark import report deleted failed: %s", json_path)
        return {
            "ok": False,
            "json_path": str(json_path),
            "error": {"message": str(exc), "exception_type": type(exc).__name__},
        }


def mark_import_reports_ods_deleted(
    *,
    batch_id: str,
    session_id: str | None = None,
    delete_scope: str = "session",
    reason: str = "manual_ods_delete",
    reports_dir: Path | None = None,
) -> dict[str, Any]:
    """
    ODS 删除后回写导入台账生命周期（不删报告文件）。

    session_id 有值：仅标记该会话报告。
    session_id 为空：标记该批次目录下全部会话报告（整批删除）。
    """
    deleted_at = _utc_now_iso()
    scope = str(delete_scope or "session").strip().lower() or "session"
    why = str(reason or "manual_ods_delete").strip() or "manual_ods_delete"
    marked: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []

    def _consume(one: dict[str, Any]) -> None:
        if one.get("ok") and one.get("skipped"):
            skipped.append(one)
        elif one.get("ok"):
            marked.append(one)
        else:
            errors.append(one)

    try:
        root = Path(reports_dir) if reports_dir is not None else default_import_reports_dir()
        if session_id:
            paths = report_paths(batch_id=batch_id, session_id=session_id, reports_dir=root)
            if paths["json"].is_file():
                _consume(
                    _mark_one_report_deleted(
                        json_path=paths["json"],
                        delete_scope=scope,
                        reason=why,
                        deleted_at=deleted_at,
                    )
                )
            else:
                # 路径不完全一致时按 session_id 兜底扫描（避免批次目录名差异导致漏标）
                found = False
                sid_want = str(session_id).strip()
                if root.is_dir():
                    for jp in root.rglob("*.json"):
                        if jp.name.endswith(".tmp"):
                            continue
                        try:
                            raw = json.loads(jp.read_text(encoding="utf-8"))
                        except Exception:
                            continue
                        if not isinstance(raw, dict):
                            continue
                        if str(raw.get("import_session_id") or jp.stem).strip() != sid_want:
                            continue
                        found = True
                        _consume(
                            _mark_one_report_deleted(
                                json_path=jp,
                                delete_scope=scope,
                                reason=why,
                                deleted_at=deleted_at,
                            )
                        )
                        break
                if not found:
                    skipped.append(
                        {
                            "ok": True,
                            "skipped": True,
                            "reason": "report_missing",
                            "json_path": str(paths["json"]),
                            "import_batch_id": batch_id,
                            "import_session_id": session_id,
                        }
                    )
                    logger.warning(
                        "mark_import_reports_ods_deleted: report missing batch=%s session=%s path=%s",
                        batch_id,
                        session_id,
                        paths["json"],
                    )
        else:
            batch_seg = sanitize_path_segment(batch_id, fallback="batch")
            folder = root / batch_seg
            if not folder.is_dir():
                return {
                    "ok": True,
                    "deleted_at": deleted_at,
                    "delete_scope": scope,
                    "marked": [],
                    "skipped": [{"reason": "batch_report_dir_missing", "path": str(folder)}],
                    "errors": [],
                }
            for jp in sorted(folder.glob("*.json")):
                if jp.name.endswith(".tmp"):
                    continue
                _consume(
                    _mark_one_report_deleted(
                        json_path=jp,
                        delete_scope=scope,
                        reason=why,
                        deleted_at=deleted_at,
                    )
                )

        return {
            "ok": len(errors) == 0,
            "deleted_at": deleted_at,
            "delete_scope": scope,
            "reason": why,
            "marked_count": len(marked),
            "marked": marked,
            "skipped": skipped,
            "errors": errors,
        }
    except Exception as exc:  # noqa: BLE001
        logger.exception("mark_import_reports_ods_deleted")
        return {
            "ok": False,
            "deleted_at": deleted_at,
            "delete_scope": scope,
            "reason": why,
            "marked": marked,
            "skipped": skipped,
            "errors": errors
            + [{"error": {"message": str(exc), "exception_type": type(exc).__name__}}],
        }


def reconcile_import_reports_with_ods(
    conn: Any,
    *,
    reports_dir: Path | None = None,
    heal: bool = True,
) -> dict[str, Any]:
    """
    用 ods_load_log 对账导入台账：
    报告仍标 landed/缺省，但库中已无对应会话时，回写为 deleted（heal=True）或仅统计。
    """
    root = Path(reports_dir) if reports_dir is not None else default_import_reports_dir()
    living: set[tuple[str, str]] = set()
    try:
        rows = conn.execute(
            "SELECT import_batch_id, import_session_id FROM ods_load_log"
        ).fetchall()
        for bid, sid in rows or []:
            b = str(bid or "").strip()
            s = str(sid or "").strip()
            if b and s:
                living.add((b, s))
    except Exception as exc:  # noqa: BLE001
        logger.warning("reconcile_import_reports_with_ods: load_log query failed: %s", exc)
        return {
            "ok": False,
            "error": {"message": str(exc), "exception_type": type(exc).__name__},
            "healed": [],
            "already_deleted": 0,
            "still_landed": 0,
        }

    healed: list[dict[str, Any]] = []
    already_deleted = 0
    still_landed = 0
    scanned = 0
    if not root.is_dir():
        return {
            "ok": True,
            "scanned": 0,
            "living_sessions": len(living),
            "healed": [],
            "already_deleted": 0,
            "still_landed": 0,
        }

    deleted_at = _utc_now_iso()
    for jp in root.rglob("*.json"):
        if jp.name.endswith(".tmp"):
            continue
        try:
            raw = json.loads(jp.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                continue
        except Exception:
            continue
        scanned += 1
        bid = str(raw.get("import_batch_id") or jp.parent.name).strip()
        sid = str(raw.get("import_session_id") or jp.stem).strip()
        status = _lifecycle_status(raw)
        if (bid, sid) in living:
            if status != "deleted":
                still_landed += 1
            continue
        # 库中已无该会话
        if status == "deleted":
            already_deleted += 1
            continue
        if not heal:
            healed.append(
                {
                    "ok": True,
                    "dry_run": True,
                    "import_batch_id": bid,
                    "import_session_id": sid,
                    "json_path": str(jp),
                }
            )
            continue
        one = _mark_one_report_deleted(
            json_path=jp,
            delete_scope="session",
            reason="reconcile_missing_ods",
            deleted_at=deleted_at,
        )
        healed.append(one)

    return {
        "ok": True,
        "scanned": scanned,
        "living_sessions": len(living),
        "healed_count": sum(1 for x in healed if x.get("ok") and not x.get("skipped") and not x.get("dry_run")),
        "healed": healed,
        "already_deleted": already_deleted,
        "still_landed": still_landed,
    }


def _summarize_report_item(
    *,
    batch_id: str,
    session_id: str,
    payload: dict[str, Any],
    json_path: Path,
    md_path: Path,
    reports_root: Path,
) -> dict[str, Any]:
    summary = payload.get("summary") if isinstance(payload.get("summary"), dict) else {}
    sources = payload.get("source_files") if isinstance(payload.get("source_files"), list) else []
    files = payload.get("files") if isinstance(payload.get("files"), list) else []
    reject_samples = payload.get("reject_row_samples") if isinstance(payload.get("reject_row_samples"), list) else []
    names: list[str] = []
    total_size = 0
    for src in sources:
        if not isinstance(src, dict):
            continue
        name = str(src.get("file_name") or Path(str(src.get("absolute_path") or "")).name or "").strip()
        if name:
            names.append(name)
        try:
            total_size += int(src.get("size_bytes") or 0)
        except (TypeError, ValueError):
            pass
    try:
        relative_json = str(json_path.relative_to(reports_root))
    except ValueError:
        relative_json = str(json_path)
    written_at = str(payload.get("written_at") or "").strip()
    if not written_at:
        try:
            written_at = datetime.fromtimestamp(json_path.stat().st_mtime, tz=timezone.utc).replace(
                microsecond=0
            ).isoformat()
        except OSError:
            written_at = ""
    life = payload.get("ods_lifecycle") if isinstance(payload.get("ods_lifecycle"), dict) else {}
    life_status = _lifecycle_status(payload)
    return {
        "import_batch_id": str(payload.get("import_batch_id") or batch_id),
        "import_session_id": str(payload.get("import_session_id") or session_id),
        "written_at": written_at,
        "success_files": int(summary.get("success_files") or 0),
        "failed_files": int(summary.get("failed_files") or 0),
        "skipped_files": int(summary.get("skipped_files") or 0),
        "source_file_count": len(sources) if sources else len(files),
        "source_file_names": names[:8],
        "source_total_bytes": total_size,
        "fail_policy": payload.get("fail_policy"),
        "force_reimport": bool(payload.get("force_reimport")),
        "reject_sample_count": len(reject_samples),
        "has_post_dwd": isinstance(payload.get("post_dwd"), dict),
        "ods_lifecycle_status": life_status,
        "ods_deleted_at": str(life.get("deleted_at") or "").strip() or None,
        "ods_delete_scope": str(life.get("delete_scope") or "").strip() or None,
        "json_path": str(json_path),
        "md_path": str(md_path) if md_path.is_file() else None,
        "relative_json": relative_json,
    }


def list_import_session_reports(
    *,
    limit: int = 100,
    reports_dir: Path | None = None,
) -> dict[str, Any]:
    """扫描 data/import_reports，返回按写入时间倒序的台账摘要列表。"""
    root = Path(reports_dir) if reports_dir is not None else default_import_reports_dir()
    lim = max(1, min(int(limit or 100), 500))
    items: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []
    try:
        if not root.exists():
            return {
                "ok": True,
                "reports_dir": str(root),
                "items": [],
                "total": 0,
                "limit": lim,
            }
        for batch_dir in sorted(root.iterdir(), key=lambda p: p.name, reverse=True):
            if not batch_dir.is_dir() or batch_dir.name == ".gitkeep":
                continue
            batch_id = batch_dir.name
            try:
                json_files = sorted(
                    batch_dir.glob("*.json"),
                    key=lambda p: p.stat().st_mtime,
                    reverse=True,
                )
            except OSError as exc:
                errors.append({"path": str(batch_dir), "message": str(exc)})
                continue
            for jp in json_files:
                if jp.name.endswith(".tmp"):
                    continue
                session_id = jp.stem
                try:
                    raw = json.loads(jp.read_text(encoding="utf-8"))
                    if not isinstance(raw, dict):
                        raise ValueError("报告 JSON 根节点不是对象")
                    items.append(
                        _summarize_report_item(
                            batch_id=batch_id,
                            session_id=session_id,
                            payload=raw,
                            json_path=jp,
                            md_path=jp.with_suffix(".md"),
                            reports_root=root,
                        )
                    )
                except Exception as exc:  # noqa: BLE001
                    errors.append(
                        {
                            "path": str(jp),
                            "message": f"{type(exc).__name__}: {exc}",
                        }
                    )
        items.sort(key=lambda x: str(x.get("written_at") or ""), reverse=True)
        total = len(items)
        return {
            "ok": True,
            "reports_dir": str(root),
            "items": items[:lim],
            "total": total,
            "limit": lim,
            "truncated": bool(total > lim),
            "errors": errors[:20],
        }
    except Exception as exc:  # noqa: BLE001
        logger.exception("list_import_session_reports")
        return {
            "ok": False,
            "reports_dir": str(root),
            "items": [],
            "total": 0,
            "limit": lim,
            "error": {"message": str(exc), "exception_type": type(exc).__name__},
            "errors": errors[:20],
        }


def ensure_import_reports_initial(reports_dir: Path | None = None) -> dict[str, Any]:
    """将报告目录恢复为空初始态（仅保留 .gitkeep）。"""
    root = Path(reports_dir) if reports_dir is not None else default_import_reports_dir()
    deleted: list[str] = []
    try:
        if root.exists():
            for child in list(root.iterdir()):
                if child.name == ".gitkeep":
                    continue
                try:
                    if child.is_dir():
                        shutil.rmtree(child)
                    else:
                        child.unlink()
                    deleted.append(str(child))
                except OSError as exc:
                    logger.warning("remove %s failed: %s", child, exc)
        root.mkdir(parents=True, exist_ok=True)
        gitkeep = root / ".gitkeep"
        if not gitkeep.exists():
            gitkeep.write_text("", encoding="utf-8")
        return {"ok": True, "reports_dir": str(root), "deleted": deleted, "mode": "reset_all"}
    except Exception as exc:  # noqa: BLE001
        logger.exception("ensure_import_reports_initial")
        return {
            "ok": False,
            "reports_dir": str(root),
            "deleted": deleted,
            "error": {"message": str(exc), "exception_type": type(exc).__name__},
        }


def purge_demo_import_reports(
    *,
    demo_prefix: str = _DEMO_PREFIX_DEFAULT,
    reset_all: bool = False,
    reports_dir: Path | None = None,
) -> dict[str, Any]:
    """
    清演示导入报告。

    - reset_all=True：整目录恢复为空初始态（演示环境「推倒报告」）。
    - 默认：仅删除 batch 目录名以 demo_prefix 开头的报告；真实试跑批次保留。
    """
    if reset_all:
        return ensure_import_reports_initial(reports_dir=reports_dir)

    root = Path(reports_dir) if reports_dir is not None else default_import_reports_dir()
    prefix = str(demo_prefix or _DEMO_PREFIX_DEFAULT)
    deleted: list[str] = []
    if not root.exists():
        return {
            "ok": True,
            "reports_dir": str(root),
            "demo_prefix": prefix,
            "deleted": [],
            "mode": "prefix",
        }
    try:
        for child in list(root.iterdir()):
            if child.name == ".gitkeep":
                continue
            if not child.is_dir():
                continue
            if not child.name.startswith(prefix):
                continue
            try:
                shutil.rmtree(child)
                deleted.append(str(child))
            except OSError as exc:
                logger.warning("purge report dir %s failed: %s", child, exc)
        return {
            "ok": True,
            "reports_dir": str(root),
            "demo_prefix": prefix,
            "deleted": deleted,
            "mode": "prefix",
        }
    except Exception as exc:  # noqa: BLE001
        logger.exception("purge_demo_import_reports")
        return {
            "ok": False,
            "reports_dir": str(root),
            "demo_prefix": prefix,
            "deleted": deleted,
            "error": {"message": str(exc), "exception_type": type(exc).__name__},
        }
