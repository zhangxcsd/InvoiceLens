# -*- coding: utf-8 -*-
"""同文件覆盖：指纹归属 / 删旧路径 / 会话日志摘路径 冒烟。"""
from __future__ import annotations

import json
import tempfile
from pathlib import Path

import duckdb


def main() -> None:
    from db.schema_sqlfiles import init_all_tables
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

        conn.close()
        print("overwrite smoke ok")


if __name__ == "__main__":
    main()
