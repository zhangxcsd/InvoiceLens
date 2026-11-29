"""Smoke: ODS inventory overview aggregates from ods_load_log without reading Parquet bodies."""

from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from db.schema_sqlfiles import init_all_tables
from src.local_api.ods_preview import list_ods_inventory_overview


def _setup(conn, *, ods_root: Path):
    init_all_tables(conn)
    # 真实落盘：仅 b1 有文件；b2 路径登记但不存在；b3 无路径（跳过重复）
    p_a = ods_root / "批次=b1" / "表类型=inv_header" / "ods_file_seq=1" / "a.parquet"
    p_b = ods_root / "批次=b1" / "表类型=inv_detail" / "ods_file_seq=1" / "b.parquet"
    p_c = ods_root / "批次=b2" / "表类型=inv_header" / "ods_file_seq=1" / "c.parquet"
    for p in (p_a, p_b):
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"PAR1" + b"\0" * 12)
    # 孤儿磁盘批次（不在 load_log）
    orphan = ods_root / "批次=orphan_disk" / "表类型=inv_header" / "ods_file_seq=1" / "x.parquet"
    orphan.parent.mkdir(parents=True, exist_ok=True)
    orphan.write_bytes(b"PAR1" + b"\0" * 4)

    paths_a = [str(p_a), str(p_b)]
    paths_b = [str(p_c)]  # 登记但不落盘
    detail_legacy = "[]"
    detail_written = json.dumps(
        {
            "file_logs": [
                {"status": "成功", "rows_loaded": 50, "rows_written_ods": 48},
            ]
        },
        ensure_ascii=False,
    )
    detail_skip = json.dumps(
        [
            {
                "status": "跳过重复",
                "rows_loaded": 619025,
                "rows_written_ods": 0,
                "written_parquet_files": [],
            }
        ],
        ensure_ascii=False,
    )
    conn.execute(
        """
        INSERT INTO ods_load_log(
          import_batch_id, import_session_id, load_time,
          file_count, total_rows, success_count, fail_count, warn_count,
          parquet_paths, detail_json
        ) VALUES
          ('b1', 's1', TIMESTAMP '2026-08-01 10:00:00', 2, 100, 2, 0, 0, ?, ?),
          ('b1', 's0', TIMESTAMP '2026-07-01 10:00:00', 1, 40, 1, 0, 0, ?, ?),
          ('b2', 's2', TIMESTAMP '2026-08-02 10:00:00', 1, 50, 1, 0, 0, ?, ?),
          ('b3', 's3', TIMESTAMP '2026-08-03 10:00:00', 1, 619025, 1, 0, 0, ?, ?)
        """,
        [
            json.dumps(paths_a),
            detail_legacy,
            json.dumps([]),
            detail_legacy,
            json.dumps(paths_b),
            detail_written,
            json.dumps([]),
            detail_skip,
        ],
    )


def main() -> None:
    import duckdb

    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        db = td_path / "t.duckdb"
        ods_root = td_path / "ods"
        reports_root = td_path / "import_reports"
        ods_root.mkdir(parents=True, exist_ok=True)
        reports_root.mkdir(parents=True, exist_ok=True)
        os.environ["INVOICELENS_ODS_DIR"] = str(ods_root)
        os.environ["INVOICELENS_IMPORT_REPORTS_DIR"] = str(reports_root)

        # 台账仍标 landed，但库中无该会话 → reconcile 应检出
        ghost = reports_root / "ghost_b" / "ghost_s.json"
        ghost.parent.mkdir(parents=True, exist_ok=True)
        ghost.write_text(
            json.dumps(
                {
                    "import_batch_id": "ghost_b",
                    "import_session_id": "ghost_s",
                    "summary": {"success_files": 1},
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )

        conn = duckdb.connect(str(db))
        try:
            _setup(conn, ods_root=ods_root)
            payload = list_ods_inventory_overview(conn, limit=100)
            assert payload.get("ok") is True, payload
            kpi = payload["kpi"]
            assert kpi["batch_count"] == 3
            assert kpi["session_count"] == 4
            assert kpi["sessions_with_parquet"] == 2
            assert kpi["total_rows"] == 100 + 40 + 50 + 619025
            # b1 s1 legacy 100 + b1 s0 no-path 0 + b2 explicit 48 + b3 skip 0
            assert kpi["rows_written"] == 100 + 0 + 48 + 0, kpi
            assert kpi["parquet_path_count"] == 3
            assert kpi["table_type_count"] == 2
            assert kpi["disk_parquet_count"] == 3, kpi  # a+b+orphan
            assert kpi["disk_batch_dir_count"] == 2, kpi  # b1 + orphan_disk（b2 目录未创建）
            assert kpi["disk_bytes"] > 0

            by_tt = {r["table_type"]: r for r in payload["table_types"]}
            assert by_tt["inv_header"]["parquet_path_count"] == 2
            assert by_tt["inv_header"]["batch_count"] == 2
            assert by_tt["inv_detail"]["parquet_path_count"] == 1
            assert by_tt["inv_detail"]["batch_count"] == 1

            sessions = payload["sessions"]
            assert len(sessions) == 4
            by_session = {(r["batch_id"], r["session_id"]): r for r in sessions}
            assert by_session[("b1", "s1")]["total_rows"] == 100
            assert by_session[("b1", "s1")]["rows_written"] == 100
            assert by_session[("b1", "s1")]["rows_delta"] == 0
            assert by_session[("b1", "s1")]["parquet_path_count"] == 2
            assert by_session[("b1", "s1")]["paths_by_table_type"] == {
                "inv_header": 1,
                "inv_detail": 1,
            }
            assert set(by_session[("b1", "s1")]["table_types"]) == {"inv_header", "inv_detail"}
            assert by_session[("b2", "s2")]["paths_by_table_type"] == {"inv_header": 1}
            assert by_session[("b1", "s0")]["total_rows"] == 40
            assert by_session[("b1", "s0")]["parquet_path_count"] == 0
            assert by_session[("b2", "s2")]["rows_written"] == 48
            assert by_session[("b2", "s2")]["rows_delta"] == 2  # 50 读入 - 48 写出
            assert by_session[("b3", "s3")]["rows_written"] == 0
            assert by_session[("b3", "s3")]["rows_delta"] == 619025
            # 按 load_time 倒序：s3 > s2 > s1 > s0
            assert [r["session_id"] for r in sessions] == ["s3", "s2", "s1", "s0"]

            by_batch = {r["batch_id"]: r for r in payload["batches"]}
            assert by_batch["b1"]["session_count"] == 2
            assert by_batch["b1"]["sessions_with_parquet"] == 1
            assert by_batch["b1"]["latest_session_id"] == "s1"
            assert by_batch["b1"]["total_rows"] == 140
            assert by_batch["b1"]["rows_written"] == 100
            assert by_batch["b1"]["disk_parquet_count"] == 2
            assert by_batch["b1"]["disk_bytes"] > 0
            assert by_batch["b2"]["total_rows"] == 50
            assert by_batch["b2"]["rows_written"] == 48
            assert by_batch["b2"]["disk_parquet_count"] == 0
            assert by_batch["b3"]["session_count"] == 1
            assert by_batch["b3"]["sessions_with_parquet"] == 0
            assert by_batch["b3"]["parquet_path_count"] == 0
            assert by_batch["b3"]["total_rows"] == 619025
            assert by_batch["b3"]["rows_written"] == 0

            storage = payload["storage"]
            assert storage["exists"] is True
            assert storage["parquet_file_count"] == 3
            assert storage["batch_dir_count"] == 2
            assert storage["total_bytes"] > 0

            rec = payload["reconcile"]
            assert rec["ok"] is True
            assert rec["report_landed_missing_log"] == 1, rec
            assert rec["log_paths_missing_on_disk"] == 1, rec  # b2/s2
            assert rec["disk_batch_dirs_not_in_log"] == 1, rec  # orphan_disk
            print("ok: ods inventory overview smoke")
        finally:
            conn.close()


if __name__ == "__main__":
    main()
