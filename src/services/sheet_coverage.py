# -*- coding: utf-8 -*-
"""
按本机绝对路径扫描工作簿「工作表标签」覆盖情况（不上传、不读表头）。

对齐前端 sheetCoverageScan：
- 类型 key → 命中的实际表名（表名去空格后「包含」key）
- 未命中任何已知类型的物理表
- 逐文件全部工作表名

任何异常不得向外抛出；单文件失败记入该文件结果，继续后续路径。
"""
from __future__ import annotations

import zipfile
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

from src.services.header_coverage import sheet_name_matches_target

_XLSX_NS = {
    "main": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
}


def _list_xlsx_sheet_names(path: Path) -> tuple[list[str], str | None]:
    """仅从 xlsx zip 读 workbook.xml 的表名，避免整本解析。"""
    try:
        with zipfile.ZipFile(path, "r") as zf:
            try:
                raw = zf.read("xl/workbook.xml")
            except KeyError:
                return [], "xlsx 缺少 xl/workbook.xml"
    except zipfile.BadZipFile:
        return [], "不是有效的 xlsx（zip）"
    except Exception as exc:
        return [], f"无法读取 xlsx（{type(exc).__name__}: {exc}）"

    try:
        root = ET.fromstring(raw)
    except Exception as exc:
        return [], f"无法解析 workbook.xml（{type(exc).__name__}）"

    names: list[str] = []
    for el in root.findall("main:sheets/main:sheet", _XLSX_NS):
        name = (el.attrib.get("name") or "").strip()
        if name:
            names.append(name)
    if not names:
        # 部分导出可能未带默认命名空间前缀写法
        for el in root.iter():
            if el.tag.endswith("}sheet") or el.tag == "sheet":
                name = (el.attrib.get("name") or "").strip()
                if name and name not in names:
                    names.append(name)
    return names, None


def _list_xls_sheet_names(path: Path) -> tuple[list[str], str | None]:
    try:
        import xlrd
    except Exception as exc:
        return [], f"无法加载 xlrd：{type(exc).__name__}"
    try:
        book = xlrd.open_workbook(str(path), on_demand=True)
    except Exception as exc:
        return [], f"无法打开 Excel（{type(exc).__name__}: {exc}）"
    try:
        return list(book.sheet_names()), None
    except Exception as exc:
        return [], f"无法列出工作表（{type(exc).__name__}: {exc}）"
    finally:
        try:
            book.release_resources()
        except Exception:
            pass


def list_workbook_sheet_names(path: Path | str) -> tuple[list[str], str | None]:
    """返回 (sheet_names, error_message)。"""
    p = Path(path)
    lower = p.name.lower()
    if lower.endswith(".xlsx"):
        return _list_xlsx_sheet_names(p)
    if lower.endswith(".xls"):
        return _list_xls_sheet_names(p)
    return [], f"仅支持 .xlsx / .xls（当前 {p.suffix or '无扩展名'}）"


def classify_sheets(
    sheet_names: list[str],
    known_keys: list[str],
) -> tuple[dict[str, list[str]], list[str]]:
    """
    返回 (hits_by_key, unmatched)。
    同一物理表可命中多个 key（与导入「包含」规则一致）。
    """
    keys = [str(k).strip() for k in known_keys if str(k).strip()]
    hits: dict[str, list[str]] = {k: [] for k in keys}
    unmatched: list[str] = []
    for sn in sheet_names:
        matched = [k for k in keys if sheet_name_matches_target(sn, k)]
        if not matched:
            unmatched.append(sn)
            continue
        for k in matched:
            arr = hits.setdefault(k, [])
            if sn not in arr:
                arr.append(sn)
    for k in keys:
        hits[k] = sorted(hits.get(k) or [], key=lambda s: s)
    unmatched = sorted(unmatched, key=lambda s: s)
    return hits, unmatched


def scan_excel_path_sheet_coverage(
    path: Path | str,
    known_keys: list[str],
    *,
    display_name: str | None = None,
) -> dict[str, Any]:
    """
    单文件覆盖扫描。异常不抛出。

    返回字段对齐前端 FileSheetCoverageDetail：
    file_name / ok / error / all_sheet_names / hits_by_key / unmatched_in_file / path
    """
    p = Path(path)
    file_name = (display_name or p.name).strip() or p.name
    keys = [str(k).strip() for k in known_keys if str(k).strip()]
    empty_hits = {k: [] for k in keys}

    try:
        if not p.is_file():
            return {
                "path": str(p),
                "file_name": file_name,
                "ok": False,
                "error": "文件不存在或不是普通文件",
                "all_sheet_names": [],
                "hits_by_key": empty_hits,
                "unmatched_in_file": [],
            }
    except Exception as exc:
        return {
            "path": str(p),
            "file_name": file_name,
            "ok": False,
            "error": f"无法读取文件信息（{type(exc).__name__}）",
            "all_sheet_names": [],
            "hits_by_key": empty_hits,
            "unmatched_in_file": [],
        }

    lower = p.name.lower()
    if not (lower.endswith(".xlsx") or lower.endswith(".xls")):
        return {
            "path": str(p),
            "file_name": file_name,
            "ok": False,
            "error": "非 .xlsx / .xls，跳过工作表扫描",
            "all_sheet_names": [],
            "hits_by_key": empty_hits,
            "unmatched_in_file": [],
        }

    if not keys:
        return {
            "path": str(p),
            "file_name": file_name,
            "ok": False,
            "error": "known_sheet_keys 不能为空",
            "all_sheet_names": [],
            "hits_by_key": {},
            "unmatched_in_file": [],
        }

    sheet_names, err = list_workbook_sheet_names(p)
    if err:
        return {
            "path": str(p),
            "file_name": file_name,
            "ok": False,
            "error": err,
            "all_sheet_names": [],
            "hits_by_key": empty_hits,
            "unmatched_in_file": [],
        }

    hits, unmatched = classify_sheets(sheet_names, keys)
    return {
        "path": str(p),
        "file_name": file_name,
        "ok": True,
        "all_sheet_names": list(sheet_names),
        "hits_by_key": hits,
        "unmatched_in_file": unmatched,
    }


def scan_excel_paths_sheet_coverage(
    paths: list[str],
    known_keys: list[str],
    *,
    path_labels: list[str] | None = None,
) -> dict[str, Any]:
    """
    多路径覆盖扫描并汇总。返回：
    ok / per_file / global_hits_by_key / global_unmatched
    """
    keys = [str(k).strip() for k in known_keys if str(k).strip()]
    labels = list(path_labels or [])
    per_file: list[dict[str, Any]] = []

    for i, raw in enumerate(paths):
        label = labels[i].strip() if i < len(labels) and str(labels[i]).strip() else None
        # path_labels 常为相对路径；展示优先用文件名，与浏览器侧 queueExcelName 接近
        display = Path(label).name if label else None
        per_file.append(scan_excel_path_sheet_coverage(raw, keys, display_name=display))

    global_sets: dict[str, set[str]] = {k: set() for k in keys}
    global_unmatched: list[dict[str, str]] = []

    for d in per_file:
        if not d.get("ok"):
            continue
        hits = d.get("hits_by_key") or {}
        if isinstance(hits, dict):
            for k, names in hits.items():
                s = global_sets.get(str(k))
                if s is None:
                    continue
                for n in names or []:
                    s.add(str(n))
        for sn in d.get("unmatched_in_file") or []:
            global_unmatched.append({"file": str(d.get("file_name") or ""), "sheet": str(sn)})

    global_unmatched.sort(key=lambda r: (r.get("file") or "", r.get("sheet") or ""))
    global_hits_by_key = {k: sorted(global_sets[k], key=lambda s: s) for k in keys}

    return {
        "ok": True,
        "per_file": per_file,
        "global_hits_by_key": global_hits_by_key,
        "global_unmatched": global_unmatched,
    }
