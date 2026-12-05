"""Smoke: 概览卡片票头下钻与汇总判定一致。"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import duckdb

from src.etl.dws_build import _IS_CANCEL, _IS_ORPHAN_RED, _IS_RED, _IS_UNBALANCED
from src.etl.invoice_kpi_sql import IS_CANCEL, IS_ORPHAN_RED, IS_RED, IS_UNBALANCED
from src.local_api.dws_kpi_header_api import (
    api_dws_kpi_header_list,
    export_dws_kpi_header_csv_bytes,
)


def _seed(conn: duckdb.DuckDBPyConnection) -> None:
    conn.execute(
        """
        CREATE TABLE dwd_inv_header (
            header_uuid VARCHAR PRIMARY KEY,
            stat_year SMALLINT NOT NULL,
            stat_month SMALLINT NOT NULL,
            sdfphm VARCHAR,
            fpdm VARCHAR,
            fphm VARCHAR,
            xfsbh VARCHAR,
            xfmc VARCHAR,
            gfsbh VARCHAR,
            gfmc VARCHAR,
            kprq VARCHAR,
            invoice_date DATE,
            jshj DECIMAL(18,2),
            net_jshj DECIMAL(18,2),
            fpzt VARCHAR,
            is_balanced VARCHAR,
            is_orphan_red BOOLEAN,
            net_calc_status VARCHAR
        )
        """
    )
    conn.execute(
        """
        INSERT INTO dwd_inv_header (
            header_uuid, stat_year, stat_month, sdfphm, fpdm, fphm,
            xfsbh, xfmc, gfsbh, gfmc, kprq, invoice_date,
            jshj, net_jshj, fpzt, is_balanced, is_orphan_red, net_calc_status
        ) VALUES
            ('H1', 2025, 1, 'N1', '', '', 'SELLER001', '销方', 'BUYER0001', '购方',
             '2025-01-02', DATE '2025-01-02', 100, 100, '正常', '平账', FALSE, '蓝票已计算'),
            ('H2', 2025, 3, 'R2', '', '', 'SELLER001', '销方', 'BUYER0001', '购方',
             '2025-03-02', DATE '2025-03-02', -50, -50, '正常', '平账', FALSE, '蓝票已计算'),
            ('H3', 2025, 3, 'C3', '', '', 'SELLER001', '销方', 'BUYER0001', '购方',
             '2025-03-04', DATE '2025-03-04', -8, -8, '作废', '平账', FALSE, '已作废'),
            ('H4', 2025, 1, 'U4', '', '', 'SELLER001', '销方', 'BUYER0001', '购方',
             '2025-01-15', DATE '2025-01-15', 20, 20, '正常', '不平账', FALSE, '蓝票已计算'),
            ('H5', 2025, 8, 'O5', '', '', 'SELLER001', '销方', 'BUYER0001', '购方',
             '2025-08-01', DATE '2025-08-01', -5, -5, '正常', '平账', TRUE, '孤立红票'),
            ('H6', 2025, 6, 'U6', '', '', 'SELLER001', '销方', '', '',
             '2025-06-01', DATE '2025-06-01', 9, 9, '正常', '未校验', FALSE, '未计算'),
            ('H7', 2025, 3, 'R7', '', '', 'SELLER001', '销方', 'BUYER0001', '购方',
             '2025-03-20', DATE '2025-03-20', -3, -3, '正常', '平账', FALSE, '蓝票已计算'),
            ('H8', 2025, 8, 'O8', '', '', 'SELLER001', '销方', 'BUYER0001', '购方',
             '2025-08-09', DATE '2025-08-09', 10, 10, '正常', '平账', TRUE, '孤立红票'),
            ('H9', 2025, 8, 'O9', '', '', 'SELLER001', '销方', 'BUYER0001', '购方',
             '2025-08-11', DATE '2025-08-11', -1, -1, '作废', '平账', TRUE, '已作废')
        """
    )


def _ids(payload: dict) -> set[str]:
    return {str(r["header_uuid"]) for r in payload["rows"]}


def main() -> int:
    assert _IS_RED == IS_RED
    assert _IS_CANCEL == IS_CANCEL
    assert _IS_UNBALANCED == IS_UNBALANCED
    assert _IS_ORPHAN_RED == IS_ORPHAN_RED

    conn = duckdb.connect(":memory:")
    _seed(conn)

    red = api_dws_kpi_header_list(conn, stat_year="2025", slice_name="red", limit=50)
    assert red.get("ok"), red
    # H2 H5 H7 H8 两侧各一次；作废红票 H3/H9 不计
    assert red["role_hit_cnt"] == 8, red
    assert red["distinct_invoice_cnt"] == 4, red
    assert red["total"] == 8
    assert _ids(red) == {"H2", "H5", "H7", "H8"}
    assert any(r["role_type"] == "销项" for r in red["rows"])
    assert any(r["role_type"] == "进项" for r in red["rows"])

    page = api_dws_kpi_header_list(conn, stat_year="2025", slice_name="red", limit=1, offset=0)
    assert page.get("ok") and page["total"] == 8 and len(page["rows"]) == 1

    buyer = api_dws_kpi_header_list(
        conn, stat_year="2025", slice_name="red", entity_id="buyer0001", limit=20
    )
    assert buyer.get("ok"), buyer
    assert buyer["role_hit_cnt"] == 4
    assert buyer["distinct_invoice_cnt"] == 4
    assert {r["role_type"] for r in buyer["rows"]} == {"进项"}

    month = api_dws_kpi_header_list(conn, stat_year="2025", slice_name="red", stat_month="3", limit=20)
    assert month.get("ok") and _ids(month) == {"H2", "H7"}
    assert month["role_hit_cnt"] == 4

    # 日期区间在红票卡片上按整月，3 月 20 日的 H7 仍在 3 月 1–15 日的月份桶里
    red_dates = api_dws_kpi_header_list(
        conn,
        stat_year="2025",
        slice_name="red",
        date_from="2025-03-01",
        date_to="2025-03-15",
        limit=20,
    )
    assert red_dates.get("ok") and _ids(red_dates) == {"H2", "H7"}, red_dates

    unbalanced = api_dws_kpi_header_list(conn, stat_year="2025", slice_name="unbalanced", limit=20)
    assert unbalanced.get("ok"), unbalanced
    # H4 两侧 + H6 仅销方
    assert unbalanced["role_hit_cnt"] == 3, unbalanced
    assert unbalanced["distinct_invoice_cnt"] == 2
    assert unbalanced["unbalanced_role_hit_cnt"] == 3
    assert unbalanced["orphan_role_hit_cnt"] == 6
    assert _ids(unbalanced) == {"H4", "H6"}

    orphan = api_dws_kpi_header_list(conn, stat_year="2025", slice_name="orphan_red", limit=20)
    assert orphan.get("ok"), orphan
    # 含已作废的孤立红票 H9；红票张数不含它
    assert orphan["role_hit_cnt"] == 6, orphan
    assert orphan["distinct_invoice_cnt"] == 3
    assert _ids(orphan) == {"H5", "H8", "H9"}

    quality_dates = api_dws_kpi_header_list(
        conn,
        stat_year="2025",
        slice_name="unbalanced",
        date_from="2025-03-01",
        date_to="2025-03-15",
        limit=20,
    )
    assert quality_dates.get("ok") and quality_dates["role_hit_cnt"] == 0, quality_dates

    bad = api_dws_kpi_header_list(conn, stat_year="2025", slice_name="all")
    assert not bad.get("ok")

    csv_bytes, exported, total = export_dws_kpi_header_csv_bytes(
        conn, stat_year="2025", slice_name="red"
    )
    assert csv_bytes and exported == 8 and total == 8
    text = csv_bytes.decode("utf-8-sig")
    assert "角色" in text and "销项" in text and "R2" in text

    print("SMOKE PASS: kpi header drill matches red / unbalanced / orphan predicates")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
