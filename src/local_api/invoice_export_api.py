"""DWD 发票明细导出（CSV / XLSX，按 100 万行分片，多文件打 ZIP）。"""

from __future__ import annotations

import csv
import io
import logging
import math
import re
import tempfile
import zipfile
from datetime import date, datetime
from pathlib import Path
from typing import Any, Iterable, Sequence

logger = logging.getLogger(__name__)

_EXPORT_COLUMNS = [
    ("sdfphm", "数电票号码"),
    ("fpdm", "发票代码"),
    ("fphm", "发票号码"),
    ("kprq", "开票日期"),
    ("fpzt", "发票状态"),
    ("xfmc", "销方名称"),
    ("xfsbh", "销方税号"),
    ("gfmc", "购方名称"),
    ("gfsbh", "购方税号"),
    ("hwlwmc", "货物名称"),
    ("je", "金额"),
    ("se", "税额"),
    ("jshj", "价税合计"),
    ("slv", "税率"),
    ("stat_year", "统计年度"),
    ("stat_month", "统计月份"),
]

# 每文件恰好 100 万行数据（不含表头）。Excel 单表上限 1,048,576 行（含表头），
# 1 + 1_000_000 = 1_000_001，远低于上限，CSV/XLSX 共用同一分片大小，不做缩片或二次再切。
ROWS_PER_FILE = 1_000_000
_FETCH_BATCH = 5_000
# 交付包等场景的软上限（截断返回），与页面导出分片无关
_PACKAGE_EXPORT_HARD_CEILING = 50_000


def _norm_entity(v: str | None) -> str:
    return re.sub(r"[\s-]+", "", str(v or "").strip()).upper()


def _safe_int_year(v: str | int | None, default: int | None = None) -> int:
    d = date.today().year if default is None else default
    if v is None or str(v).strip() == "":
        return d
    if not str(v).strip().isdigit():
        return d
    y = int(str(v).strip())
    if y < 1990 or y > 2100:
        return d
    return y


def _safe_optional_year(v: str | int | None) -> int | None:
    if v is None or str(v).strip() == "":
        return None
    if not str(v).strip().isdigit():
        return None
    y = int(str(v).strip())
    if y < 1990 or y > 2100:
        return None
    return y


def _norm_party_side(v: str | None) -> str:
    s = (v or "both").strip().lower()
    if s in ("buyer", "购方", "进项", "gfsbh"):
        return "buyer"
    if s in ("seller", "销方", "销项", "xfsbh"):
        return "seller"
    return "both"


def _norm_member_mode(v: str | None) -> str:
    s = (v or "").strip().lower()
    if s in ("selected", "select", "partial", "选定", "多选"):
        return "selected"
    if s in ("all", "group_all", "全部", "全部成员"):
        return "all"
    return ""


def _parse_entity_ids(raw: Any) -> list[str]:
    parts: list[Any]
    if raw is None:
        return []
    if isinstance(raw, str):
        parts = re.split(r"[,;\s]+", raw)
    elif isinstance(raw, (list, tuple, set)):
        parts = list(raw)
    else:
        parts = [raw]
    out: list[str] = []
    seen: set[str] = set()
    for p in parts:
        eid = _norm_entity(str(p) if p is not None else "")
        if eid and eid not in seen:
            seen.add(eid)
            out.append(eid)
    return out


def _file_count_for_rows(n: int) -> int:
    if n <= 0:
        return 0
    return int(math.ceil(n / float(ROWS_PER_FILE)))


def _header_labels() -> list[str]:
    return [label for _, label in _EXPORT_COLUMNS]


def _norm_sql_tax(col_expr: str) -> str:
    return f"upper(regexp_replace(trim(COALESCE({col_expr}, '')), '[\\s-]+', '', 'g'))"


def list_group_member_ids(
    conn: Any,
    *,
    roster_year: int,
    group_id: str,
) -> list[str]:
    """花名册年度 + 一级/集团税号 → 可导出税号列表。

    口径：集团本部（一级企业税号本身）始终纳入，再并上花名册中
    is_member=true 且归属该集团的下属成员；税号去重，本部置顶。
    """
    gid = _norm_entity(group_id)
    if not gid:
        return []
    group_name = ""
    try:
        row = conn.execute(
            """
            SELECT any_value(trim(COALESCE(state_investor, '')))
            FROM dim_enterprise_year_roster
            WHERE CAST(stat_year AS INTEGER) = ?
              AND upper(regexp_replace(trim(COALESCE(state_investor_unified_credit_code, '')), '[\\s-]+', '', 'g')) = ?
            """,
            [roster_year, gid],
        ).fetchone()
        if row and row[0]:
            group_name = str(row[0]).strip()
    except Exception as exc:  # noqa: BLE001
        logger.warning("resolve group name for export: %s", exc)

    sql = """
        SELECT DISTINCT
            upper(regexp_replace(trim(COALESCE(ro.enterprise_id, '')), '[\\s-]+', '', 'g')) AS eid
        FROM dim_enterprise_year_roster ro
        WHERE CAST(ro.stat_year AS INTEGER) = ?
          AND COALESCE(ro.is_member, TRUE)
          AND trim(COALESCE(ro.enterprise_id, '')) <> ''
          AND (
              upper(regexp_replace(trim(COALESCE(ro.state_investor_unified_credit_code, '')), '[\\s-]+', '', 'g')) = ?
              OR (
                  trim(COALESCE(ro.state_investor_unified_credit_code, '')) = ''
                  AND ? <> ''
                  AND lower(trim(COALESCE(ro.state_investor, ''))) = lower(?)
              )
          )
        ORDER BY eid
    """
    ids: list[str] = []
    try:
        for (eid,) in conn.execute(sql, [roster_year, gid, group_name, group_name]).fetchall() or []:
            n = _norm_entity(str(eid or ""))
            if n:
                ids.append(n)
    except Exception as exc:  # noqa: BLE001
        logger.warning("list_group_member_ids: %s", exc)
        raise
    # 本部始终纳入（花名册无下属、或本部未作为成员行写入时仍可导出）
    out: list[str] = [gid]
    seen = {gid}
    for n in ids:
        if n not in seen:
            out.append(n)
            seen.add(n)
    return out


def resolve_export_entity_ids(
    conn: Any,
    *,
    roster_year: int | None,
    group_id: str | None,
    member_mode: str,
    entity_ids: Sequence[str] | None,
    legacy_entity_id: str | None,
) -> tuple[list[str] | None, dict[str, Any] | None]:
    """
    返回 (税号列表或 None=不按主体过滤, error)。
    - 有 group：按花名册展开/校验
    - 无 group：legacy 单税号或不过滤
    """
    mode = _norm_member_mode(member_mode)
    gid = _norm_entity(group_id)
    selected = _parse_entity_ids(entity_ids)
    legacy = _norm_entity(legacy_entity_id)

    if gid:
        if roster_year is None:
            return None, {
                "ok": False,
                "error": {
                    "message": "已选择企业集团时必须指定花名册年度（roster_year）",
                    "exception_type": "ValidationError",
                },
            }
        try:
            allowed = list_group_member_ids(conn, roster_year=roster_year, group_id=gid)
        except Exception as exc:  # noqa: BLE001
            return None, {
                "ok": False,
                "error": {"message": str(exc), "exception_type": type(exc).__name__},
            }
        allowed_set = set(allowed)
        if mode == "selected":
            if not selected:
                return None, {
                    "ok": False,
                    "error": {
                        "message": "已选择「选定成员」时请至少勾选一家企业",
                        "exception_type": "ValidationError",
                    },
                }
            bad = [e for e in selected if e not in allowed_set]
            if bad:
                return None, {
                    "ok": False,
                    "error": {
                        "message": (
                            f"所选企业不在该集团 {roster_year} 年本部及花名册有效成员范围内"
                            f"（示例：{bad[0]}）"
                        ),
                        "exception_type": "ValidationError",
                        "invalid_entity_ids": bad[:20],
                    },
                }
            return selected, None
        # default / all
        if not allowed:
            return [], None
        return allowed, None

    if selected:
        return selected, None
    if legacy:
        return [legacy], None
    return None, None


def _build_where(
    *,
    invoice_stat_year: int | None,
    entity_ids: Sequence[str] | None,
    party_side: str,
    seller_tax_no: str | None,
    date_from: str | None,
    date_to: str | None,
    fpzt: str | None,
) -> tuple[str, list[Any]]:
    clauses = ["d.logic_line_no > 0"]
    params: list[Any] = []
    if invoice_stat_year is not None:
        clauses.append("h.stat_year = ?")
        params.append(invoice_stat_year)

    ids = [_norm_entity(x) for x in (entity_ids or []) if _norm_entity(x)]
    if ids:
        norm_xfs = _norm_sql_tax("h.xfsbh")
        norm_gfs = _norm_sql_tax("h.gfsbh")
        placeholders = ", ".join(["?"] * len(ids))
        side = _norm_party_side(party_side)
        if side == "buyer":
            clauses.append(f"{norm_gfs} IN ({placeholders})")
            params.extend(ids)
        elif side == "seller":
            clauses.append(f"{norm_xfs} IN ({placeholders})")
            params.extend(ids)
        else:
            clauses.append(f"({norm_xfs} IN ({placeholders}) OR {norm_gfs} IN ({placeholders}))")
            params.extend(ids)
            params.extend(ids)

    seller = _norm_entity(seller_tax_no)
    if seller:
        clauses.append(f"{_norm_sql_tax('h.xfsbh')} = ?")
        params.append(seller)
    if date_from:
        clauses.append("h.invoice_date >= ?")
        params.append(date_from)
    if date_to:
        clauses.append("h.invoice_date <= ?")
        params.append(date_to)
    status = (fpzt or "").strip()
    if status and status.lower() not in ("all", "全部"):
        clauses.append("coalesce(nullif(trim(cast(h.fpzt AS VARCHAR)), ''), '正常') = ?")
        params.append(status)
    return " AND ".join(clauses), params


def _select_sql(where: str) -> str:
    return f"""
        SELECT
            h.sdfphm, h.fpdm, h.fphm, h.kprq, h.fpzt,
            h.xfmc, h.xfsbh, h.gfmc, h.gfsbh,
            d.hwlwmc, d.je, d.se, d.jshj, d.slv,
            h.stat_year, h.stat_month
        FROM dwd_inv_detail d
        INNER JOIN dwd_inv_header h ON d.header_uuid = h.header_uuid
        WHERE {where}
        ORDER BY h.invoice_date DESC NULLS LAST, h.sdfphm, d.logic_line_no
    """


def _resolve_invoice_stat_year(
    *,
    roster_year: int | None,
    invoice_stat_year: str | int | None,
    legacy_stat_year: str | int | None,
) -> int | None:
    # 新模式（带花名册年度）：默认不按发票统计年度过滤；仅显式 invoice_stat_year 生效
    if roster_year is not None:
        return _safe_optional_year(invoice_stat_year)
    # 兼容旧调用：stat_year 即发票统计年度
    return _safe_optional_year(invoice_stat_year if invoice_stat_year is not None else legacy_stat_year)


def _prepare_export_query(
    conn: Any,
    *,
    roster_year: str | int | None = None,
    group_id: str | None = None,
    member_mode: str | None = None,
    entity_ids: Any = None,
    entity_id: str | None = None,
    party_side: str | None = None,
    seller_tax_no: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    fpzt: str | None = None,
    invoice_stat_year: str | int | None = None,
    stat_year: str | int | None = None,
) -> tuple[str, list[Any], list[str] | None, int | None, dict[str, Any] | None]:
    ry = _safe_optional_year(roster_year)
    entities, err = resolve_export_entity_ids(
        conn,
        roster_year=ry,
        group_id=group_id,
        member_mode=member_mode or "",
        entity_ids=_parse_entity_ids(entity_ids),
        legacy_entity_id=entity_id,
    )
    if err:
        return "", [], None, None, err
    inv_year = _resolve_invoice_stat_year(
        roster_year=ry,
        invoice_stat_year=invoice_stat_year,
        legacy_stat_year=stat_year,
    )
    where, params = _build_where(
        invoice_stat_year=inv_year,
        entity_ids=entities,
        party_side=_norm_party_side(party_side),
        seller_tax_no=seller_tax_no,
        date_from=date_from,
        date_to=date_to,
        fpzt=fpzt,
    )
    return _select_sql(where), params, entities, ry, None


def api_export_invoices_count(
    conn: Any,
    *,
    stat_year: str | None = None,
    entity_id: str | None = None,
    seller_tax_no: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    fpzt: str | None = None,
    roster_year: str | None = None,
    group_id: str | None = None,
    member_mode: str | None = None,
    entity_ids: Any = None,
    party_side: str | None = None,
    invoice_stat_year: str | None = None,
) -> dict[str, Any]:
    try:
        sql, params, entities, ry, err = _prepare_export_query(
            conn,
            roster_year=roster_year,
            group_id=group_id,
            member_mode=member_mode,
            entity_ids=entity_ids,
            entity_id=entity_id,
            party_side=party_side,
            seller_tax_no=seller_tax_no,
            date_from=date_from,
            date_to=date_to,
            fpzt=fpzt,
            invoice_stat_year=invoice_stat_year,
            stat_year=stat_year,
        )
        if err:
            return err
        if entities is not None and len(entities) == 0:
            return {
                "ok": True,
                "row_count": 0,
                "rows_per_file": ROWS_PER_FILE,
                "file_count": 0,
                "resolved_entity_count": 0,
                "roster_year": str(ry) if ry is not None else None,
                "message": "该集团在所选花名册年度下无可导出主体（本部及有效成员）",
            }
        count_sql = f"SELECT COUNT(*)::BIGINT FROM ({sql}) sub"
        total = int(conn.execute(count_sql, params).fetchone()[0] or 0)
        files = _file_count_for_rows(total)
        msg = None
        if files > 1:
            msg = f"将拆成 {files} 个文件（每文件最多 {ROWS_PER_FILE:,} 行），打包为 ZIP 下载。"
        return {
            "ok": True,
            "row_count": total,
            "rows_per_file": ROWS_PER_FILE,
            "file_count": files,
            "resolved_entity_count": len(entities) if entities is not None else None,
            "roster_year": str(ry) if ry is not None else None,
            "capped": False,
            "message": msg,
        }
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": {"message": str(exc), "exception_type": type(exc).__name__}}


def api_export_invoices_meta(conn: Any) -> dict[str, Any]:
    try:
        inv_years: set[int] = set()
        for (yv,) in conn.execute(
            "SELECT DISTINCT stat_year FROM dwd_inv_header WHERE stat_year IS NOT NULL ORDER BY stat_year DESC"
        ).fetchall() or []:
            if yv is not None:
                yi = int(yv)
                if 1990 <= yi <= 2100:
                    inv_years.add(yi)
        roster_years: set[int] = set()
        for sql in (
            "SELECT DISTINCT CAST(stat_year AS INTEGER) FROM dim_enterprise_year_roster WHERE stat_year IS NOT NULL",
            "SELECT DISTINCT CAST(stat_year AS INTEGER) FROM dim_level1_enterprise_year WHERE stat_year IS NOT NULL",
        ):
            try:
                for (yv,) in conn.execute(sql).fetchall() or []:
                    if yv is not None:
                        yi = int(yv)
                        if 1990 <= yi <= 2100:
                            roster_years.add(yi)
            except Exception as exc:  # noqa: BLE001
                logger.warning("export meta roster years: %s", exc)
        inv_list = [str(y) for y in sorted(inv_years, reverse=True)] or [str(date.today().year)]
        roster_list = [str(y) for y in sorted(roster_years, reverse=True)] or inv_list
        statuses = ["全部", "正常", "作废", "红冲"]
        cnt = int(conn.execute("SELECT COUNT(*)::BIGINT FROM dwd_inv_header").fetchone()[0] or 0)
        return {
            "ok": True,
            "stat_years": inv_list,
            "default_stat_year": inv_list[0],
            "roster_years": roster_list,
            "default_roster_year": roster_list[0],
            "invoice_status_options": statuses,
            "total_headers": cnt,
            "rows_per_file": ROWS_PER_FILE,
            "formats": ["csv", "xlsx"],
            "party_side_options": [
                {"value": "both", "label": "两侧（购方或销方）"},
                {"value": "buyer", "label": "仅进项（购方）"},
                {"value": "seller", "label": "仅销项（销方）"},
            ],
            "member_mode_options": [
                {"value": "all", "label": "集团本部及全部成员"},
                {"value": "selected", "label": "选定成员（含本部）"},
            ],
        }
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": {"message": str(exc), "exception_type": type(exc).__name__}}


def export_invoices_csv_bytes(
    conn: Any,
    *,
    stat_year: int | None,
    entity_id: str | None = None,
    seller_tax_no: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    fpzt: str | None = None,
    max_rows: int = 5000,
) -> tuple[bytes | None, int, int]:
    """
    导出发票明细 CSV（用于交付包等场景）。
    返回 (csv_bytes_or_none, exported_rows, total_matched_rows)。
    超过 max_rows 时截断并仍返回 CSV。
    """
    try:
        sql, params, entities, _, err = _prepare_export_query(
            conn,
            entity_id=entity_id,
            seller_tax_no=seller_tax_no,
            date_from=date_from,
            date_to=date_to,
            fpzt=fpzt,
            stat_year=stat_year,
            party_side="both",
        )
        if err or (entities is not None and len(entities) == 0):
            return None, 0, 0
        count_sql = f"SELECT COUNT(*)::BIGINT FROM ({sql}) sub"
        total = int(conn.execute(count_sql, params).fetchone()[0] or 0)
        if total <= 0:
            return None, 0, 0
        lim = max(1, min(int(max_rows or 5000), _PACKAGE_EXPORT_HARD_CEILING))
        limited = sql + f"\n        LIMIT {lim}\n"
        rows = conn.execute(limited, params).fetchall()
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(_header_labels())
        for r in rows or []:
            writer.writerow([r[i] for i in range(len(_EXPORT_COLUMNS))])
        return buf.getvalue().encode("utf-8-sig"), len(rows or []), total
    except Exception as exc:  # noqa: BLE001
        logger.warning("export_invoices_csv_bytes: %s", exc)
        return None, 0, 0


def _iter_result_rows(result: Any) -> Iterable[Sequence[Any]]:
    while True:
        batch = result.fetchmany(_FETCH_BATCH)
        if not batch:
            break
        for row in batch:
            yield row


def _shard_basename(
    *,
    export_fmt: str,
    roster_year: int | None,
    group_id: str | None,
    part: int,
    total_parts: int,
    stamp: str,
) -> str:
    year_tag = str(roster_year) if roster_year is not None else "all"
    gtag = _norm_entity(group_id)[:12] if group_id else "scope"
    if total_parts <= 1:
        return f"invoice_export_r{year_tag}_{gtag}_{stamp}.{export_fmt}"
    return f"invoice_export_r{year_tag}_{gtag}_{stamp}_part{part:02d}-of-{total_parts:02d}.{export_fmt}"


class _ShardWriter:
    """流式写入单个分片（CSV 或 XLSX write_only）。"""

    def __init__(self, path: Path, export_fmt: str) -> None:
        self.path = path
        self.export_fmt = export_fmt
        self.rows = 0
        self._closed = False
        if export_fmt == "xlsx":
            from openpyxl import Workbook

            self._wb = Workbook(write_only=True)
            self._ws = self._wb.create_sheet(title="发票明细")
            self._ws.append(_header_labels())
            self._fp = None
            self._writer = None
        else:
            self._wb = None
            self._ws = None
            self._fp = path.open("w", newline="", encoding="utf-8-sig")
            self._writer = csv.writer(self._fp)
            self._writer.writerow(_header_labels())

    def append(self, row: Sequence[Any]) -> None:
        if self._closed:
            raise RuntimeError("shard writer already closed")
        cells = [row[i] for i in range(len(_EXPORT_COLUMNS))]
        if self.export_fmt == "xlsx":
            self._ws.append(cells)
        else:
            self._writer.writerow(cells)
        self.rows += 1

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self.export_fmt == "xlsx":
            self._wb.save(self.path)
        else:
            self._fp.close()


def _build_export_payload(
    conn: Any,
    *,
    sql: str,
    params: list[Any],
    export_fmt: str,
    roster_year: int | None,
    group_id: str | None,
    total_rows: int,
) -> tuple[int, bytes | dict[str, Any], str, str]:
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    file_count = max(1, _file_count_for_rows(total_rows)) if total_rows > 0 else 1
    ext = "xlsx" if export_fmt == "xlsx" else "csv"

    ctype_single = (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        if export_fmt == "xlsx"
        else "text/csv; charset=utf-8"
    )

    with tempfile.TemporaryDirectory(prefix="il_export_") as td:
        td_path = Path(td)
        # 先写临时分片名，完成后按实际分片数重命名为 partXX-of-YY
        raw_paths: list[Path] = []

        def open_part(part_no: int) -> _ShardWriter:
            path = td_path / f"_part_{part_no:04d}.{ext}"
            raw_paths.append(path)
            return _ShardWriter(path, export_fmt)

        if total_rows == 0:
            w = open_part(1)
            w.close()
            final_name = _shard_basename(
                export_fmt=ext,
                roster_year=roster_year,
                group_id=group_id,
                part=1,
                total_parts=1,
                stamp=stamp,
            )
            final_path = td_path / final_name
            raw_paths[0].rename(final_path)
            return 200, final_path.read_bytes(), ctype_single, final_name

        result = conn.execute(sql, params)
        writer = open_part(1)
        try:
            for row in _iter_result_rows(result):
                if writer.rows >= ROWS_PER_FILE:
                    if writer.rows != ROWS_PER_FILE:
                        raise RuntimeError(
                            f"export mid-shard must be exactly {ROWS_PER_FILE} rows, got {writer.rows}"
                        )
                    writer.close()
                    writer = open_part(len(raw_paths) + 1)
                writer.append(row)
        finally:
            writer.close()

        actual_parts = len(raw_paths)
        if actual_parts == 0:
            raise RuntimeError("export produced no files")
        # file_count 仅作预估参考；实际分片数以写出为准（竞态下可能略有出入）
        _ = file_count
        final_paths: list[Path] = []
        for idx, raw in enumerate(raw_paths, start=1):
            final_name = _shard_basename(
                export_fmt=ext,
                roster_year=roster_year,
                group_id=group_id,
                part=idx,
                total_parts=actual_parts,
                stamp=stamp,
            )
            final = td_path / final_name
            raw.rename(final)
            final_paths.append(final)

        if len(final_paths) == 1:
            return 200, final_paths[0].read_bytes(), ctype_single, final_paths[0].name

        zip_name = (
            f"invoice_export_r{roster_year or 'all'}"
            f"_{_norm_entity(group_id)[:12] or 'scope'}_{stamp}.zip"
        )
        zip_path = td_path / zip_name
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for p in final_paths:
                zf.write(p, arcname=p.name)
        return 200, zip_path.read_bytes(), "application/zip", zip_name


def api_export_invoices(
    conn: Any,
    *,
    stat_year: str | None = None,
    entity_id: str | None = None,
    seller_tax_no: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    fpzt: str | None = None,
    fmt: str = "csv",
    roster_year: str | None = None,
    group_id: str | None = None,
    member_mode: str | None = None,
    entity_ids: Any = None,
    party_side: str | None = None,
    invoice_stat_year: str | None = None,
) -> tuple[int, bytes | dict[str, Any], str, str]:
    """返回 (status, body, content_type, filename)。"""
    try:
        from src.local_api.license_gate import check_export_allowed

        denied = check_export_allowed()
        if denied:
            return 403, denied, "", ""

        export_fmt = (fmt or "csv").strip().lower()
        if export_fmt not in ("csv", "xlsx"):
            export_fmt = "csv"
        if export_fmt == "xlsx":
            try:
                import openpyxl  # noqa: F401
            except ImportError:
                return 400, {"ok": False, "error": {"message": "缺少 openpyxl 依赖"}}, "", ""

        sql, params, entities, ry, err = _prepare_export_query(
            conn,
            roster_year=roster_year,
            group_id=group_id,
            member_mode=member_mode,
            entity_ids=entity_ids,
            entity_id=entity_id,
            party_side=party_side,
            seller_tax_no=seller_tax_no,
            date_from=date_from,
            date_to=date_to,
            fpzt=fpzt,
            invoice_stat_year=invoice_stat_year,
            stat_year=stat_year,
        )
        if err:
            return 400, err, "", ""
        if entities is not None and len(entities) == 0:
            return (
                400,
                {
                    "ok": False,
                    "error": {
                        "message": "该集团在所选花名册年度下无可导出主体（本部及有效成员），无法导出",
                        "exception_type": "ValidationError",
                    },
                },
                "",
                "",
            )

        count_sql = f"SELECT COUNT(*)::BIGINT FROM ({sql}) sub"
        total = int(conn.execute(count_sql, params).fetchone()[0] or 0)
        return _build_export_payload(
            conn,
            sql=sql,
            params=params,
            export_fmt=export_fmt,
            roster_year=ry,
            group_id=group_id,
            total_rows=total,
        )
    except Exception as exc:  # noqa: BLE001
        logger.exception("export_invoices")
        return 500, {"ok": False, "error": {"message": str(exc), "exception_type": type(exc).__name__}}, "", ""
