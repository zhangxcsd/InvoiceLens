"""Smoke: 本机路径 Sheet 类型覆盖扫描（轻量读表名）。"""
from __future__ import annotations

import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.services.sheet_coverage import (
    classify_sheets,
    list_workbook_sheet_names,
    scan_excel_path_sheet_coverage,
    scan_excel_paths_sheet_coverage,
)


def _write_minimal_xlsx(path: Path, sheet_names: list[str]) -> None:
    """写一个仅含 workbook.xml / 空 sheet 的最小 xlsx，供表名扫描冒烟。"""
    sheets_xml = []
    overrides = []
    for i, name in enumerate(sheet_names, start=1):
        sheets_xml.append(f'<sheet name="{name}" sheetId="{i}" r:id="rId{i}"/>')
        overrides.append(
            f'<Override PartName="/xl/worksheets/sheet{i}.xml" '
            f'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        )
    workbook = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        f'<sheets>{"".join(sheets_xml)}</sheets>'
        "</workbook>"
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + "".join(
            f'<Relationship Id="rId{i}" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
            f'Target="worksheets/sheet{i}.xml"/>'
            for i in range(1, len(sheet_names) + 1)
        )
        + "</Relationships>"
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + "".join(overrides)
        + "</Types>"
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    empty_sheet = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        "<sheetData/>"
        "</worksheet>"
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("xl/workbook.xml", workbook)
        zf.writestr("xl/_rels/workbook.xml.rels", rels)
        for i in range(1, len(sheet_names) + 1):
            zf.writestr(f"xl/worksheets/sheet{i}.xml", empty_sheet)


def main() -> None:
    tmp = Path(__file__).resolve().parents[1] / "data" / "_tmp_sheet_coverage_smoke"
    xlsx = tmp / "sample_coverage.xlsx"
    names = ["发票基础信息", "信息汇总表", "自定义杂项表", "货物清单明细"]
    _write_minimal_xlsx(xlsx, names)

    listed, err = list_workbook_sheet_names(xlsx)
    assert err is None, err
    assert listed == names, listed

    keys = ["发票基础信息", "信息汇总表", "货物清单", "不存在的类型"]
    hits, unmatched = classify_sheets(listed, keys)
    assert hits["发票基础信息"] == ["发票基础信息"]
    assert hits["信息汇总表"] == ["信息汇总表"]
    assert hits["货物清单"] == ["货物清单明细"]
    assert hits["不存在的类型"] == []
    assert unmatched == ["自定义杂项表"], unmatched

    one = scan_excel_path_sheet_coverage(xlsx, keys)
    assert one["ok"] is True
    assert one["unmatched_in_file"] == ["自定义杂项表"]

    missing = scan_excel_path_sheet_coverage(tmp / "no_such.xlsx", keys)
    assert missing["ok"] is False
    assert missing["error"]

    agg = scan_excel_paths_sheet_coverage([str(xlsx)], keys)
    assert agg["ok"] is True
    assert agg["global_hits_by_key"]["货物清单"] == ["货物清单明细"]
    assert agg["global_unmatched"] == [{"file": xlsx.name, "sheet": "自定义杂项表"}]

    print("OK: sheet coverage smoke passed")


if __name__ == "__main__":
    main()
