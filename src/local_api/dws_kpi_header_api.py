"""概览卡片下钻：按票头返回红票 / 不平账 / 孤立红票。

张数与 dws_inv_trend.red_cnt、dws_quality 的不平账+孤立红票同一判定。
列表按购销两侧展开，因此行数等于卡片上的计数；去重发票数另计。
不另建归档表，每次从 dwd_inv_header 现查。
"""

from __future__ import annotations

import csv
import io
import logging
from typing import Any

from src.etl.invoice_kpi_sql import (
    IS_ORPHAN_RED,
    IS_RED_INVOICE,
    IS_UNBALANCED,
    NORM_TAX,
)

logger = logging.getLogger(__name__)

_LIST_MAX_PAGE_SIZE = 200
_EXPORT_MAX_ROWS = 50000

_SLICES = ("red", "unbalanced", "orphan_red")

_SLICE_PREDICATE = {
    "red": IS_RED_INVOICE,
    "unbalanced": IS_UNBALANCED,
    "orphan_red": IS_ORPHAN_RED,
}

_LIST_COLUMNS = [
    ("role_type", "角色"),
    ("sdfphm", "数电票号码"),
    ("fpdm", "发票代码"),
    ("fphm", "发票号码"),
    ("kprq", "开票日期"),
    ("fpzt", "发票状态"),
    ("xfmc", "销方名称"),
    ("xfsbh", "销方税号"),
    ("gfmc", "购方名称"),
    ("gfsbh", "购方税号"),
    ("net_jshj", "净额"),
    ("jshj", "价税合计"),
    ("is_balanced", "平账状态"),
    ("is_orphan_red", "孤立红票"),
]


def _slice_name(raw: str | None) -> str | None:
    name = str(raw or "").strip()
    if name in _SLICE_PREDICATE:
        return name
    return None


def _time_for_slice(
    slice_name: str,
    *,
    stat_year: int,
    stat_month: str | None,
    date_from: str | None,
    date_to: str | None,
) -> tuple[str, list[Any], dict[str, Any]]:
    """红票跟 dws_inv_trend 的月份粒度；质量跟概览在有时间筛选时的 DWD 重算。"""
    from src.local_api.dws_dashboard_api import (
        _dwd_header_time_filter,
        _dws_trend_time_filter,
        _has_dws_time_filter,
    )

    if slice_name == "red":
        clause, params, meta = _dws_trend_time_filter(
            stat_month=stat_month,
            date_from=date_from,
            date_to=date_to,
            stat_year=stat_year,
        )
        # 趋势表按 stat_month 过滤；下钻落到票头时用同一列。
        return clause.replace("stat_month", "h.stat_month"), params, meta
    if _has_dws_time_filter(stat_month, date_from, date_to):
        return _dwd_header_time_filter(
            stat_month=stat_month,
            date_from=date_from,
            date_to=date_to,
            stat_year=stat_year,
        )
    return "", [], {}


def _hits_sql(
    *,
    predicate: str,
    time_clause: str,
    seller_entity_clause: str,
    buyer_entity_clause: str,
) -> str:
    norm_xfs = NORM_TAX.format(col="h.xfsbh")
    norm_gfs = NORM_TAX.format(col="h.gfsbh")
    cols = """
            h.header_uuid,
            h.sdfphm,
            h.fpdm,
            h.fphm,
            h.kprq,
            h.invoice_date,
            h.fpzt,
            h.xfmc,
            h.xfsbh,
            h.gfmc,
            h.gfsbh,
            COALESCE(h.net_jshj, h.jshj, 0) AS net_jshj,
            COALESCE(h.jshj, 0) AS jshj,
            coalesce(h.is_balanced, '未校验') AS is_balanced,
            COALESCE(h.is_orphan_red, FALSE) AS is_orphan_red
    """
    return f"""
        SELECT '销项' AS role_type, {cols}
        FROM dwd_inv_header h
        WHERE h.stat_year = ?
          -- 审计含义：销方税号能归到主体才计销项侧，与 dws_inv_trend / dws_quality 的销方分支一致
          AND length({norm_xfs}) > 0
          -- 审计含义：只保留本切片票头，判定与汇总卡片相同
          AND ({predicate})
          {time_clause}{seller_entity_clause}
        UNION ALL
        SELECT '进项' AS role_type, {cols}
        FROM dwd_inv_header h
        WHERE h.stat_year = ?
          -- 审计含义：购方税号能归到主体才计进项侧；同一张票两侧都有税号时各出现一次
          AND length({norm_gfs}) > 0
          AND ({predicate})
          {time_clause}{buyer_entity_clause}
    """


def _scope(
    *,
    slice_name: str,
    stat_year: int,
    entity_id: str | None,
    stat_month: str | None,
    date_from: str | None,
    date_to: str | None,
) -> tuple[str, list[Any], dict[str, Any]]:
    from src.local_api.dws_dashboard_api import _norm_entity

    norm_xfs = NORM_TAX.format(col="h.xfsbh")
    norm_gfs = NORM_TAX.format(col="h.gfsbh")
    time_clause, time_params, meta = _time_for_slice(
        slice_name,
        stat_year=stat_year,
        stat_month=stat_month,
        date_from=date_from,
        date_to=date_to,
    )
    eid = _norm_entity(entity_id)
    seller_clause = ""
    buyer_clause = ""
    seller_params: list[Any] = []
    buyer_params: list[Any] = []
    if eid:
        # 审计含义：选定主体时，销项只看销方税号、进项只看购方税号
        seller_clause = f" AND {norm_xfs} = ?"
        buyer_clause = f" AND {norm_gfs} = ?"
        seller_params = [eid]
        buyer_params = [eid]
        meta["entity_id"] = eid
    sql = _hits_sql(
        predicate=_SLICE_PREDICATE[slice_name],
        time_clause=time_clause,
        seller_entity_clause=seller_clause,
        buyer_entity_clause=buyer_clause,
    )
    params = [stat_year, *time_params, *seller_params, stat_year, *time_params, *buyer_params]
    return sql, params, meta


def _count_hits(conn: Any, hits_sql: str, params: list[Any]) -> tuple[int, int]:
    row = conn.execute(
        f"""
        WITH hits AS (
            {hits_sql}
        )
        SELECT COUNT(*)::BIGINT, COUNT(DISTINCT header_uuid)::BIGINT
        FROM hits
        """,
        params,
    ).fetchone()
    if not row:
        return 0, 0
    return int(row[0] or 0), int(row[1] or 0)


def _row_dict(rec: tuple[Any, ...]) -> dict[str, Any]:
    kprq = str(rec[5] or "") if rec[5] is not None else ""
    if not kprq and rec[6] is not None:
        kprq = str(rec[6])[:10]
    return {
        "role_type": str(rec[0] or ""),
        "header_uuid": str(rec[1] or ""),
        "sdfphm": str(rec[2] or ""),
        "fpdm": str(rec[3] or ""),
        "fphm": str(rec[4] or ""),
        "kprq": kprq,
        "fpzt": str(rec[7] or ""),
        "xfmc": str(rec[8] or ""),
        "xfsbh": str(rec[9] or ""),
        "gfmc": str(rec[10] or ""),
        "gfsbh": str(rec[11] or ""),
        "net_jshj": float(rec[12] or 0),
        "jshj": float(rec[13] or 0),
        "is_balanced": str(rec[14] or ""),
        "is_orphan_red": bool(rec[15]),
    }


def _prepare(
    conn: Any,
    *,
    stat_year: str | None,
    entity_id: str | None,
    stat_month: str | None,
    date_from: str | None,
    date_to: str | None,
    slice_name: str,
) -> tuple[str, list[Any], dict[str, Any], dict[str, int]]:
    from src.local_api.dws_dashboard_api import _safe_int_year

    y = _safe_int_year(stat_year)
    hits_sql, params, meta = _scope(
        slice_name=slice_name,
        stat_year=y,
        entity_id=entity_id,
        stat_month=stat_month,
        date_from=date_from,
        date_to=date_to,
    )
    role_hit, distinct_cnt = _count_hits(conn, hits_sql, params)
    counts = {
        "role_hit_cnt": role_hit,
        "distinct_invoice_cnt": distinct_cnt,
    }
    if slice_name in ("unbalanced", "orphan_red"):
        # 两个页签的两侧合计一起返回，卡片上的「不平账 + 孤立红票」等于二者之和。
        for sibling, count_key in (
            ("unbalanced", "unbalanced_role_hit_cnt"),
            ("orphan_red", "orphan_role_hit_cnt"),
        ):
            sib_sql, sib_params, _ = _scope(
                slice_name=sibling,
                stat_year=y,
                entity_id=entity_id,
                stat_month=stat_month,
                date_from=date_from,
                date_to=date_to,
            )
            sib_hit, _sib_distinct = _count_hits(conn, sib_sql, sib_params)
            counts[count_key] = sib_hit
    meta["stat_year"] = y
    meta["slice"] = slice_name
    return hits_sql, params, meta, counts


def api_dws_kpi_header_list(
    conn: Any,
    *,
    stat_year: str | None,
    slice_name: str | None,
    entity_id: str | None = None,
    stat_month: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    name = _slice_name(slice_name)
    if not name:
        return {
            "ok": False,
            "rows": [],
            "total": 0,
            "error": {"code": "bad_slice", "message": "slice 必须是 red、unbalanced 或 orphan_red"},
        }
    try:
        hits_sql, params, meta, counts = _prepare(
            conn,
            stat_year=stat_year,
            entity_id=entity_id,
            stat_month=stat_month,
            date_from=date_from,
            date_to=date_to,
            slice_name=name,
        )
        lim = max(1, min(int(limit or 50), _LIST_MAX_PAGE_SIZE))
        off = max(0, int(offset or 0))
        rows_raw = conn.execute(
            f"""
            WITH hits AS (
                {hits_sql}
            )
            SELECT *
            FROM hits
            ORDER BY invoice_date DESC NULLS LAST, header_uuid, role_type
            LIMIT ? OFFSET ?
            """,
            [*params, lim, off],
        ).fetchall()
        return {
            "ok": True,
            "total": counts["role_hit_cnt"],
            "limit": lim,
            "offset": off,
            "rows": [_row_dict(r) for r in rows_raw or []],
            **counts,
            **meta,
        }
    except Exception as exc:
        logger.exception("dws_kpi_header_list")
        return {
            "ok": False,
            "rows": [],
            "total": 0,
            "error": {"message": str(exc), "exception_type": type(exc).__name__},
        }


def export_dws_kpi_header_csv_bytes(
    conn: Any,
    *,
    stat_year: str | None,
    slice_name: str | None,
    entity_id: str | None = None,
    stat_month: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> tuple[bytes | None, int, int]:
    name = _slice_name(slice_name)
    if not name:
        return None, 0, 0
    hits_sql, params, _meta, counts = _prepare(
        conn,
        stat_year=stat_year,
        entity_id=entity_id,
        stat_month=stat_month,
        date_from=date_from,
        date_to=date_to,
        slice_name=name,
    )
    total = counts["role_hit_cnt"]
    if total <= 0:
        return None, 0, 0
    lim = min(total, _EXPORT_MAX_ROWS)
    rows_raw = conn.execute(
        f"""
        WITH hits AS (
            {hits_sql}
        )
        SELECT *
        FROM hits
        ORDER BY invoice_date DESC NULLS LAST, header_uuid, role_type
        LIMIT {lim}
        """,
        params,
    ).fetchall()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([label for _key, label in _LIST_COLUMNS])
    for rec in rows_raw or []:
        item = _row_dict(rec)
        writer.writerow(
            [
                "是" if item[key] is True else "否" if item[key] is False else item[key]
                for key, _label in _LIST_COLUMNS
            ]
        )
    return buf.getvalue().encode("utf-8-sig"), len(rows_raw or []), total


def api_dws_kpi_header_export(
    conn: Any,
    *,
    stat_year: str | None,
    slice_name: str | None,
    entity_id: str | None = None,
    stat_month: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> tuple[int, bytes | dict[str, Any], str, str]:
    """返回 (status, body, content_type, filename)。"""
    try:
        from src.local_api.license_gate import check_export_allowed

        denied = check_export_allowed()
        if denied:
            return 403, denied, "", ""

        name = _slice_name(slice_name)
        if not name:
            return 400, {"ok": False, "error": {"code": "bad_slice", "message": "slice 无效"}}, "", ""

        data, exported, total = export_dws_kpi_header_csv_bytes(
            conn,
            stat_year=stat_year,
            slice_name=name,
            entity_id=entity_id,
            stat_month=stat_month,
            date_from=date_from,
            date_to=date_to,
        )
        if total <= 0:
            return 404, {"ok": False, "error": {"message": "无匹配票头可导出"}}, "", ""
        if total > _EXPORT_MAX_ROWS:
            return (
                400,
                {
                    "ok": False,
                    "error": {
                        "code": "export_row_cap_exceeded",
                        "message": (
                            f"匹配 {total:,} 行票头，超过单次导出上限 {_EXPORT_MAX_ROWS:,}。"
                            "请缩小筛选范围后重试。"
                        ),
                        "row_count": total,
                        "max_export_rows": _EXPORT_MAX_ROWS,
                    },
                },
                "",
                "",
            )
        year_tag = str(stat_year or "all")
        fname = f"kpi_header_{name}_{year_tag}.csv"
        return 200, data or b"", "text/csv; charset=utf-8", fname
    except Exception as exc:
        logger.exception("dws_kpi_header_export")
        return 500, {"ok": False, "error": {"message": str(exc), "exception_type": type(exc).__name__}}, "", ""
