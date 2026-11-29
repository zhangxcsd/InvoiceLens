"""Smoke: 解析成功回包在有拒收时标警告，并分计合计行跳过。"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def main() -> None:
    from src.ingestion.excel_to_ods import _finalize_excel_parse_success

    sheets = [
        {
            "sheet": "发票基本信息",
            "rows_skipped_summary": 1,
            "reject_row_ranges": [{"seq_no_start": 12, "seq_no_end": 12, "reason": "开票日期缺失"}],
            "reject_row_samples": [
                {
                    "seq_no": 12,
                    "sheet": "发票基本信息",
                    "field": "kprq",
                    "reason": "开票日期缺失",
                    "exception_type": "DateMissingError",
                }
            ],
        }
    ]
    ok = _finalize_excel_parse_success(
        path=Path("demo.xlsx"),
        file_hash="sha256:x",
        sheets_payload=sheets,
        total_valid_rows=10,
        total_reject_rows=1,
        total_summary_rows=1,
    )
    assert ok["status"] == "警告", ok
    assert ok["rows_loaded"] == 12, ok
    assert ok["rows_written_ods"] == 10, ok
    assert ok["rows_dropped_within_file"] == 1, ok
    assert ok["rows_skipped_summary"] == 1, ok
    assert len(ok["reject_row_samples"]) == 1, ok
    assert ok["reject_row_samples"][0]["seq_no"] == 12

    clean = _finalize_excel_parse_success(
        path=Path("demo.xlsx"),
        file_hash="sha256:y",
        sheets_payload=[{"sheet": "a", "reject_row_ranges": [], "reject_row_samples": []}],
        total_valid_rows=5,
        total_reject_rows=0,
        total_summary_rows=1,
    )
    assert clean["status"] == "成功", clean
    assert clean["rows_loaded"] == 6, clean
    assert clean["rows_skipped_summary"] == 1, clean

    print("ok: excel parse row gap smoke")


if __name__ == "__main__":
    main()
