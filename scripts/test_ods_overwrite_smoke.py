# -*- coding: utf-8 -*-
"""同文件覆盖：指纹归属 / 删旧路径 / 会话日志摘路径 / 覆盖后清 DWD 冒烟。"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

import duckdb

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))


def _seed_dwd_header(conn: duckdb.DuckDBPyConnection, *, header_uuid: str, source_parquet: str) -> None:
    conn.execute(
        """
        INSERT INTO dwd_inv_header(
          header_uuid, stat_year, stat_month,
          import_batch_id, import_session_id, source_parquet_file,
          first_import_batch_id, first_import_file
        ) VALUES (?, 2024, 1, ?, ?, ?, ?, ?)
        """,
        [
            header_uuid,
            "20260101",
            "s_old",
            source_parquet,
            "20260101",
            "seed.xlsx",
        ],
    )


def main() -> None:
    from db.schema_sqlfiles import init_all_tables
    from src.local_api.dwd_preview import delete_dwd_rows_by_source_parquet_files
    from src.services.ods_overwrite import (
        clear_fingerprints_for_session,
        finalize_same_file_overwrite,
        prior_landing_still_present,
        resolve_prior_file_landing,
        upsert_fingerprint_after_success,
    )

    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        db = root / "t.duckdb"
        conn = duckdb.connect(str(db))
        init_all_tables(conn)

        # 伪造两处 parquet
        old_p = root / "old.parquet"
        new_p = root / "new.parquet"
        old_p.write_bytes(b"old")
        new_p.write_bytes(b"new")

        fh = "hash_demo_001"
        # 首次成功
        upsert_fingerprint_after_success(
            conn,
            file_hash=fh,
            batch_id="20260101",
            session_id="s_old",
            status="成功",
            parquet_paths=[str(old_p)],
        )
        conn.execute(
            """
            INSERT INTO ods_load_log(
              import_batch_id, import_session_id, file_count, success_count, fail_count, warn_count,
              parquet_paths, detail_json
            ) VALUES (?, ?, 1, 1, 0, 0, ?, ?)
            """,
            [
                "20260101",
                "s_old",
                json.dumps([str(old_p)], ensure_ascii=False),
                json.dumps(
                    [
                        {
                            "file_hash": fh,
                            "status": "成功",
                            "written_parquet_files": [str(old_p)],
                        }
                    ],
                    ensure_ascii=False,
                ),
            ],
        )

        present, prior = prior_landing_still_present(conn, file_hash=fh)
        assert present and prior, "应能定位旧落地"
        assert Path(prior["parquet_paths"][0]).exists()

        # DWD：一条指向旧落地（反斜杠），一条指向应保留路径；另测斜杠变体入参
        old_path_win = str(old_p)
        keep_path = str(root / "keep.parquet")
        _seed_dwd_header(conn, header_uuid="h_old", source_parquet=old_path_win)
        _seed_dwd_header(conn, header_uuid="h_keep", source_parquet=keep_path)
        n0 = int(conn.execute("SELECT COUNT(*) FROM dwd_inv_header").fetchone()[0])
        assert n0 == 2

        # 覆盖：写新后删旧
        meta = finalize_same_file_overwrite(
            conn,
            file_hash=fh,
            prior=prior,
            new_batch_id="20260102",
            new_session_id="s_new",
            new_parquet_paths=[str(new_p)],
        )
        assert meta["overwrite_applied"], meta
        assert not old_p.exists(), "旧 parquet 应已删除"
        assert new_p.exists(), "新 parquet 应保留"

        removed = list(meta.get("removed_parquet_paths") or [])
        assert removed, "应回报已删路径"
        # 故意用正斜杠变体调用，验证路径归一化
        slash_variant = removed[0].replace("\\", "/")
        dwd_clean = delete_dwd_rows_by_source_parquet_files(conn, parquet_paths=[slash_variant])
        assert dwd_clean.get("ok") is True, dwd_clean
        assert int((dwd_clean.get("deleted_rows_by_table") or {}).get("dwd_inv_header") or 0) == 1
        left = [
            r[0]
            for r in conn.execute("SELECT header_uuid FROM dwd_inv_header ORDER BY 1").fetchall()
        ]
        assert left == ["h_keep"], f"应只保留非覆盖行，实际={left}"

        # 空入参应安全 no-op
        noop = delete_dwd_rows_by_source_parquet_files(conn, parquet_paths=[])
        assert noop.get("ok") is True and noop.get("path_count") == 0

        upsert_fingerprint_after_success(
            conn,
            file_hash=fh,
            batch_id="20260102",
            session_id="s_new",
            status="成功",
            parquet_paths=[str(new_p)],
        )

        present2, prior2 = prior_landing_still_present(conn, file_hash=fh)
        assert present2 and prior2
        assert prior2["session_id"] == "s_new"
        assert str(new_p) in prior2["parquet_paths"]

        # 旧会话日志应已摘路径
        row = conn.execute(
            "SELECT parquet_paths, detail_json FROM ods_load_log WHERE import_session_id='s_old'"
        ).fetchone()
        paths = json.loads(row[0] or "[]")
        assert str(old_p) not in paths
        detail = json.loads(row[1] or "[]")
        assert detail[0]["status"] == "已覆盖取代"

        # 删除新会话后指纹应清掉，避免空跳过
        clear_fingerprints_for_session(conn, batch_id="20260102", session_id="s_new")
        assert resolve_prior_file_landing(conn, file_hash=fh) is None or not prior_landing_still_present(
            conn, file_hash=fh
        )[0]

        # 模拟 HEAD 断链：函数必须可从 dwd_preview 导入（同文件覆盖调用方依赖）
        from src.local_api import dwd_preview as _dp

        assert callable(getattr(_dp, "delete_dwd_rows_by_source_parquet_files", None))

        conn.close()
        print("overwrite smoke ok")


if __name__ == "__main__":
    main()
