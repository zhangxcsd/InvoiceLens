"""发票明细导出：花名册范围、购销口径、100 万分片 ZIP 冒烟。"""

from __future__ import annotations

import io
import sys
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import duckdb

from src.local_api import invoice_export_api as mod
from src.local_api.invoice_export_api import (
    ROWS_PER_FILE,
    api_export_invoices,
    api_export_invoices_count,
    list_group_member_ids,
)


def _setup(conn: duckdb.DuckDBPyConnection) -> None:
    conn.execute(
        """
        CREATE TABLE dim_enterprise_year_roster (
            stat_year INTEGER,
            enterprise_id VARCHAR,
            enterprise_name VARCHAR,
            is_member BOOLEAN,
            state_investor VARCHAR,
            state_investor_unified_credit_code VARCHAR,
            quality_status VARCHAR,
            quality_issue VARCHAR
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE dwd_inv_header (
            header_uuid VARCHAR PRIMARY KEY,
            sdfphm VARCHAR, fpdm VARCHAR, fphm VARCHAR, kprq VARCHAR, fpzt VARCHAR,
            xfmc VARCHAR, xfsbh VARCHAR, gfmc VARCHAR, gfsbh VARCHAR,
            invoice_date DATE, stat_year INTEGER, stat_month INTEGER
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE dwd_inv_detail (
            header_uuid VARCHAR,
            detail_uuid VARCHAR,
            logic_line_no INTEGER,
            hwlwmc VARCHAR, je DOUBLE, se DOUBLE, jshj DOUBLE, slv VARCHAR,
            stat_year INTEGER
        )
        """
    )
    # 集团 G1：两家成员 + 一家非成员
    conn.execute(
        """
        INSERT INTO dim_enterprise_year_roster VALUES
        (2025, 'M001', '成员一', TRUE, '集团甲', 'G1', 'ok', NULL),
        (2025, 'M002', '成员二', TRUE, '集团甲', 'G1', 'conflict', '待核对'),
        (2025, 'M003', '非成员', FALSE, '集团甲', 'G1', 'ok', NULL),
        (2024, 'M001', '成员一-旧年', TRUE, '集团甲', 'G1', 'ok', NULL)
        """
    )
    # 2025 票：购方 M001；销方 M002；购方 M003（非成员，不应进集团全量）
    rows = [
        ("H1", "M001", "OUT1", "2025-01-10", 2025),
        ("H2", "IN2", "M002", "2025-02-10", 2025),
        ("H3", "M003", "OUT3", "2025-03-10", 2025),
        ("H4", "M001", "OUT4", "2024-06-01", 2024),  # 历史票，花名册 2025 全量日期空时应包含
    ]
    for uid, buyer, seller, d, y in rows:
        conn.execute(
            """
            INSERT INTO dwd_inv_header VALUES
            (?, ?, '', ?, ?, '正常', '销', ?, '购', ?, CAST(? AS DATE), ?, 1)
            """,
            [uid, uid, uid, d, seller, buyer, d, y],
        )
        conn.execute(
            """
            INSERT INTO dwd_inv_detail VALUES (?, ?, 1, '货', 100, 13, 113, '13%', ?)
            """,
            [uid, f"{uid}-d", y],
        )


def test_group_members_filter_is_member() -> None:
    conn = duckdb.connect(":memory:")
    _setup(conn)
    ids = list_group_member_ids(conn, roster_year=2025, group_id="G1")
    # 本部 G1 置顶，再并上 is_member=true 的下属
    assert ids == ["G1", "M001", "M002"]


def test_group_hq_included_when_roster_empty() -> None:
    conn = duckdb.connect(":memory:")
    _setup(conn)
    ids = list_group_member_ids(conn, roster_year=2026, group_id="G1")
    assert ids == ["G1"]
    out = api_export_invoices_count(
        conn,
        roster_year="2026",
        group_id="G1",
        member_mode="all",
        party_side="both",
    )
    assert out["ok"] is True
    assert out["resolved_entity_count"] == 1
    assert out["row_count"] == 0


def test_count_group_all_no_date_includes_history() -> None:
    conn = duckdb.connect(":memory:")
    _setup(conn)
    out = api_export_invoices_count(
        conn,
        roster_year="2025",
        group_id="G1",
        member_mode="all",
        party_side="both",
    )
    assert out["ok"] is True
    # H1(M001购), H2(M002销), H4(M001购历史)；不含 H3(M003)；本部 G1 无票
    assert out["row_count"] == 3
    assert out["resolved_entity_count"] == 3


def test_party_side_buyer_only() -> None:
    conn = duckdb.connect(":memory:")
    _setup(conn)
    out = api_export_invoices_count(
        conn,
        roster_year="2025",
        group_id="G1",
        member_mode="all",
        party_side="buyer",
    )
    assert out["ok"] is True
    # H1、H4 购方命中；H2 仅销方命中 → 不含
    assert out["row_count"] == 2


def test_selected_members_validated() -> None:
    conn = duckdb.connect(":memory:")
    _setup(conn)
    bad = api_export_invoices_count(
        conn,
        roster_year="2025",
        group_id="G1",
        member_mode="selected",
        entity_ids=["M003"],
    )
    assert bad["ok"] is False
    ok = api_export_invoices_count(
        conn,
        roster_year="2025",
        group_id="G1",
        member_mode="selected",
        entity_ids=["M001"],
        party_side="both",
    )
    assert ok["ok"] is True
    assert ok["row_count"] == 2
    hq = api_export_invoices_count(
        conn,
        roster_year="2025",
        group_id="G1",
        member_mode="selected",
        entity_ids=["G1"],
        party_side="both",
    )
    assert hq["ok"] is True
    assert hq["resolved_entity_count"] == 1
    assert hq["row_count"] == 0


def test_shard_zip_exact_rows_per_file() -> None:
    conn = duckdb.connect(":memory:")
    _setup(conn)
    # 再插入使总数 = 5（便于用小 ROWS_PER_FILE 测 2+1）
    for i in range(2):
        uid = f"HX{i}"
        conn.execute(
            """
            INSERT INTO dwd_inv_header VALUES
            (?, ?, '', ?, '2025-04-01', '正常', '销', 'OUTX', '购', 'M001', DATE '2025-04-01', 2025, 4)
            """,
            [uid, uid, uid],
        )
        conn.execute(
            "INSERT INTO dwd_inv_detail VALUES (?, ?, 1, '货', 1, 0, 1, '0%', 2025)",
            [uid, f"{uid}-d"],
        )

    with (
        patch.object(mod, "ROWS_PER_FILE", 2),
        patch("src.local_api.license_gate.check_export_allowed", return_value=None),
    ):
        status, body, ctype, fname = api_export_invoices(
            conn,
            roster_year="2025",
            group_id="G1",
            member_mode="selected",
            entity_ids=["M001"],
            party_side="buyer",
            fmt="csv",
        )
    assert status == 200
    assert ctype == "application/zip"
    assert fname.endswith(".zip")
    assert isinstance(body, bytes)
    with zipfile.ZipFile(io.BytesIO(body)) as zf:
        names = sorted(zf.namelist())
        assert len(names) == 2  # 4 行 → 2+2；或 3 行? M001 buyer: H1,H4,HX0,HX1 = 4 → 2 files
        # 验证每片数据行（不含表头）≤ 2，且非末片恰好 2
        counts = []
        for n in names:
            text = zf.read(n).decode("utf-8-sig")
            lines = [ln for ln in text.splitlines() if ln.strip()]
            data_rows = max(0, len(lines) - 1)
            counts.append(data_rows)
            assert data_rows <= 2
        assert counts[0] == 2
        assert sum(counts) == 4


def test_xlsx_single_file_under_excel_cap() -> None:
    conn = duckdb.connect(":memory:")
    _setup(conn)
    with patch("src.local_api.license_gate.check_export_allowed", return_value=None):
        status, body, ctype, fname = api_export_invoices(
            conn,
            roster_year="2025",
            group_id="G1",
            member_mode="selected",
            entity_ids=["M002"],
            party_side="seller",
            fmt="xlsx",
        )
    assert status == 200
    assert "spreadsheetml" in ctype
    assert fname.endswith(".xlsx")
    assert isinstance(body, bytes) and len(body) > 100


def test_legacy_stat_year_still_works() -> None:
    conn = duckdb.connect(":memory:")
    _setup(conn)
    out = api_export_invoices_count(conn, stat_year="2025", entity_id="M001")
    assert out["ok"] is True
    assert out["row_count"] == 1  # 仅 H1（stat_year=2025）


if __name__ == "__main__":
    test_group_members_filter_is_member()
    test_group_hq_included_when_roster_empty()
    test_count_group_all_no_date_includes_history()
    test_party_side_buyer_only()
    test_selected_members_validated()
    test_shard_zip_exact_rows_per_file()
    test_xlsx_single_file_under_excel_cap()
    test_legacy_stat_year_still_works()
    print("ok", "ROWS_PER_FILE=", ROWS_PER_FILE)
