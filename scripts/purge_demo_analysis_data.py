#!/usr/bin/env python3
"""清除演示假业务数据（demo_analysis_ / demo_seed_）。

保留税收分类编码等预置主数据；真实试跑批次请按 batch 另删。
详见 docs/v1_ods_gate_checklist.md。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def main() -> int:
    parser = argparse.ArgumentParser(description="Purge InvoiceLens demo analysis seed data")
    parser.add_argument(
        "--no-refresh",
        action="store_true",
        help="删除后不重算企业年度关系 / DWS",
    )
    parser.add_argument(
        "--reset-import-reports",
        action="store_true",
        help="将 data/import_reports 整目录恢复为空初始态（默认仅删 demo_analysis_ 批次报告）",
    )
    args = parser.parse_args()

    from db.duckdb_conn import get_conn
    from src.bootstrap.demo_analysis_seed import purge_demo_analysis_data

    conn = get_conn()
    result = purge_demo_analysis_data(
        conn,
        refresh_aggregates=not args.no_refresh,
        reset_import_reports_all=bool(args.reset_import_reports),
    )
    print(json.dumps(result, ensure_ascii=False, indent=2, default=str))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
