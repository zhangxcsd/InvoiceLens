# -*- coding: utf-8 -*-
"""
按本地绝对路径做发票 Excel 格式预检（不上传、不落临时副本）。

对齐前端 formatPrecheckInvoice / validateImportQueueFormat：
- 文件存在性 / 扩展名 / 大小 / 可读性（文件级阻断）
- 核心工作表规则：「发票基础信息」必有；「信息汇总表」「货物清单」至少其一
- 目标 Sheet 表头标准字段与「序号」列
- YAML 未覆盖表头（复用 header_coverage.analyze_excel_path / analyze_sheet_headers）
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from config.field_mapping import get_field_mapping_config_info
from src.ingestion.excel_to_ods import _infer_field_columns, _infer_seq_column
from src.services.header_coverage import (
    analyze_sheet_headers,
    load_sheet_header_slugs_norm_to_slug,
    sheet_name_matches_target,
)


def evaluate_core_invoice_sheet_rule(sheet_names: list[str]) -> str | None:
    """返回 None 表示通过；否则为人可读原因。"""
    hit = lambda key: any(sheet_name_matches_target(sn, key) for sn in sheet_names)
    if not hit("发票基础信息"):
        return "缺少必要工作表「发票基础信息」"
    if not hit("信息汇总表") and not hit("货物清单"):
        return "「信息汇总表」与「货物清单」需至少存在其一（近年多为「信息汇总表」）"
    return None


def _sheets_matching_targets(sheet_names: list[str], target_keys: list[str]) -> list[str]:
    return [sn for sn in sheet_names if any(sheet_name_matches_target(sn, tk) for tk in target_keys)]


def _field_label_zh(sheet_name: str, field: str) -> str:
    """展示用业务名：优先 YAML label_zh，否则首个别名，再退回字段英文名。"""
    cfg, _ = get_field_mapping_config_info()
    default_fields = cfg.get("default_fields") or {}
    sheets = cfg.get("sheets") or {}
    def_ent = default_fields.get(field) if isinstance(default_fields, dict) else None
    label = ""
    aliases: list[str] = []
    if isinstance(def_ent, dict):
        label = str(def_ent.get("label_zh") or "").strip()
        aliases = [str(a).strip() for a in (def_ent.get("aliases") or []) if str(a).strip()]
    if isinstance(sheets, dict):
        for sk, fmap in sheets.items():
            if not sheet_name_matches_target(sheet_name, str(sk)):
                continue
            if not isinstance(fmap, dict):
                continue
            ent = fmap.get(field)
            if not isinstance(ent, dict):
                continue
            lz = str(ent.get("label_zh") or "").strip()
            al = [str(a).strip() for a in (ent.get("aliases") or []) if str(a).strip()]
            if lz:
                label = lz
            elif al:
                label = al[0]
            break
    if label:
        return label
    if aliases:
        return aliases[0]
    return field


def _read_workbook_headers(
    path: Path,
    target_keys: list[str],
) -> tuple[list[str], dict[str, list[Any]], list[str], str | None]:
    """
    返回 (sheet_names, headers_by_sheet, unreadable_sheets, error_message)。
    仅读取命中目标的 sheet 表头；异常不抛出。
    """
    suf = path.suffix.lower()
    if suf == ".xlsx":
        return _read_xlsx_headers(path, target_keys)
    if suf == ".xls":
        return _read_xls_headers(path, target_keys)
    return [], {}, [], f"仅支持 .xlsx / .xls（当前 {suf or '无扩展名'}）"


def _read_xlsx_headers(
    path: Path,
    target_keys: list[str],
) -> tuple[list[str], dict[str, list[Any]], list[str], str | None]:
    try:
        from openpyxl import load_workbook
    except Exception as exc:
        return [], {}, [], f"无法加载 openpyxl：{type(exc).__name__}"

    try:
        wb = load_workbook(path, read_only=True, data_only=True)
    except Exception as exc:
        return [], {}, [], f"无法打开 Excel（{type(exc).__name__}: {exc}）"

    sheet_names: list[str] = []
    headers_by_sheet: dict[str, list[Any]] = {}
    unreadable: list[str] = []
    try:
        sheet_names = list(wb.sheetnames)
        from src.services.header_coverage import _detect_header_row

        for sn in sheet_names:
            if not any(sheet_name_matches_target(sn, tk) for tk in target_keys):
                continue
            try:
                ws = wb[sn]
                hdr = _detect_header_row(ws)
                if hdr:
                    headers_by_sheet[sn] = hdr
                else:
                    unreadable.append(sn)
            except Exception:
                unreadable.append(sn)
    finally:
        try:
            wb.close()
        except Exception:
            pass
    return sheet_names, headers_by_sheet, unreadable, None


def _read_xls_headers(
    path: Path,
    target_keys: list[str],
) -> tuple[list[str], dict[str, list[Any]], list[str], str | None]:
    try:
        import xlrd
    except Exception as exc:
        return [], {}, [], f"无法加载 xlrd：{type(exc).__name__}"

    try:
        book = xlrd.open_workbook(str(path), on_demand=True)
    except Exception as exc:
        return [], {}, [], f"无法打开 Excel（{type(exc).__name__}: {exc}）"

    sheet_names: list[str] = []
    headers_by_sheet: dict[str, list[Any]] = {}
    unreadable: list[str] = []
    try:
        sheet_names = list(book.sheet_names())
        for sn in sheet_names:
            if not any(sheet_name_matches_target(sn, tk) for tk in target_keys):
                continue
            try:
                sh = book.sheet_by_name(sn)
                best: list[Any] | None = None
                best_score = 0
                max_r = min(12, int(sh.nrows or 0))
                for r in range(max_r):
                    texts: list[str] = []
                    nonempty = 0
                    for c in range(int(sh.ncols or 0)):
                        v = sh.cell_value(r, c)
                        t = "" if v is None else str(v).strip()
                        texts.append(t)
                        if t:
                            nonempty += 1
                    while texts and not texts[-1]:
                        texts.pop()
                    if nonempty >= 5 and nonempty >= best_score:
                        best_score = nonempty
                        best = texts
                if best:
                    headers_by_sheet[sn] = best
                else:
                    unreadable.append(sn)
            except Exception:
                unreadable.append(sn)
    finally:
        try:
            book.release_resources()
        except Exception:
            pass
    return sheet_names, headers_by_sheet, unreadable, None


def _peek_office_kind(path: Path) -> str:
    """返回 xlsx / xls / unknown。"""
    try:
        with path.open("rb") as f:
            head = f.read(8)
    except Exception:
        return "unknown"
    if len(head) >= 2 and head[0] == 0x50 and head[1] == 0x4B:
        return "xlsx"
    if len(head) >= 4 and head[0] == 0xD0 and head[1] == 0xCF and head[2] == 0x11 and head[3] == 0xE0:
        return "xls"
    return "unknown"


def precheck_excel_path(
    path: Path | str,
    target_keys: list[str],
    *,
    max_bytes: int | None = None,
) -> dict[str, Any]:
    """
    单文件格式预检。任何异常不得向外抛出。

    返回字段：
    - path / file_name / size_bytes
    - structure_issues / yaml_issues（文案前缀为文件名，便于前端按文件聚合）
    - file_blocking：文件级阻断（无法继续结构分析）
    """
    p = Path(path)
    file_name = p.name
    structure_issues: list[str] = []
    yaml_issues: list[str] = []

    keys = [str(k).strip() for k in target_keys if str(k).strip()]
    if not keys:
        return {
            "path": str(p),
            "file_name": file_name,
            "size_bytes": 0,
            "structure_issues": ["请至少勾选一个目标 Sheet"],
            "yaml_issues": [],
            "file_blocking": True,
        }

    try:
        if not p.is_file():
            return {
                "path": str(p),
                "file_name": file_name,
                "size_bytes": 0,
                "structure_issues": [f"{file_name}：文件不存在或不是普通文件"],
                "yaml_issues": [],
                "file_blocking": True,
            }
        size = int(p.stat().st_size)
    except Exception as exc:
        return {
            "path": str(p),
            "file_name": file_name,
            "size_bytes": 0,
            "structure_issues": [f"{file_name}：无法读取文件信息（{type(exc).__name__}）"],
            "yaml_issues": [],
            "file_blocking": True,
        }

    lower = file_name.lower()
    if not (lower.endswith(".xlsx") or lower.endswith(".xls")):
        structure_issues.append(f"{file_name}：仅支持 .xlsx / .xls")
        return {
            "path": str(p),
            "file_name": file_name,
            "size_bytes": size,
            "structure_issues": structure_issues,
            "yaml_issues": yaml_issues,
            "file_blocking": True,
        }
    if size <= 0:
        structure_issues.append(f"{file_name}：文件为空")
        return {
            "path": str(p),
            "file_name": file_name,
            "size_bytes": size,
            "structure_issues": structure_issues,
            "yaml_issues": yaml_issues,
            "file_blocking": True,
        }
    if max_bytes is not None and size > int(max_bytes):
        mb = max(1, int(max_bytes) // (1024 * 1024))
        structure_issues.append(f"{file_name}：单文件超过 {mb}MB")
        return {
            "path": str(p),
            "file_name": file_name,
            "size_bytes": size,
            "structure_issues": structure_issues,
            "yaml_issues": yaml_issues,
            "file_blocking": True,
        }

    kind = _peek_office_kind(p)
    if lower.endswith(".xlsx") and kind != "xlsx":
        structure_issues.append(f"{file_name}：文件头与 .xlsx 不符")
        return {
            "path": str(p),
            "file_name": file_name,
            "size_bytes": size,
            "structure_issues": structure_issues,
            "yaml_issues": yaml_issues,
            "file_blocking": True,
        }
    if lower.endswith(".xls") and kind != "xls":
        structure_issues.append(f"{file_name}：文件头与 .xls 不符")
        return {
            "path": str(p),
            "file_name": file_name,
            "size_bytes": size,
            "structure_issues": structure_issues,
            "yaml_issues": yaml_issues,
            "file_blocking": True,
        }

    sheet_names, headers_by_sheet, unreadable, open_err = _read_workbook_headers(p, keys)
    if open_err:
        structure_issues.append(f"{file_name}：{open_err}")
        return {
            "path": str(p),
            "file_name": file_name,
            "size_bytes": size,
            "structure_issues": structure_issues,
            "yaml_issues": yaml_issues,
            "file_blocking": True,
        }

    core_msg = evaluate_core_invoice_sheet_rule(sheet_names)
    if core_msg:
        structure_issues.append(f"{file_name}：{core_msg}")

    slug_map = load_sheet_header_slugs_norm_to_slug()
    for sheet in _sheets_matching_targets(sheet_names, keys):
        if sheet in unreadable or sheet not in headers_by_sheet:
            structure_issues.append(
                f"{file_name}：工作簿含表「{sheet}」但无法读取表头行（请确认文件未损坏且该表可在 Excel 中正常打开）"
            )
            continue
        header_row = headers_by_sheet.get(sheet) or []
        field_cols = _infer_field_columns(header_row, sheet)
        missing_zh = [_field_label_zh(sheet, k) for k, v in field_cols.items() if v is None]
        parts: list[str] = []
        if missing_zh:
            parts.append(
                f"表头未识别字段：{'、'.join(missing_zh)}（对照 config/field_mapping.yaml 的 Sheet 覆盖别名）"
            )
        if _infer_seq_column(header_row) is None:
            parts.append("未识别「序号」列（导入仍可进行，拒收行不易按 Excel 定位）")
        if parts:
            structure_issues.append(f"{file_name} · 「{sheet}」：{'；'.join(parts)}")

        # YAML 未覆盖表头（与 /api/header-coverage 同口径）
        try:
            part = analyze_sheet_headers(sheet, header_row, slug_norm_to_slug=slug_map)
            um = part.get("unmapped_headers") or []
            if um:
                sug = part.get("suggested_slugs") or {}
                pairs = "，".join(f"{h}→{sug.get(h) or '?'}" for h in um)
                yaml_issues.append(
                    f"{file_name} · 「{sheet}」：YAML 未覆盖表头：{'、'.join(str(x) for x in um)}"
                    f"（建议英文 key：{pairs}；可写入 config/field_mapping.yaml 的 sheet_header_slugs）"
                )
        except Exception as exc:
            yaml_issues.append(
                f"{file_name} · 「{sheet}」：表头覆盖检查失败（{type(exc).__name__}）"
            )

    return {
        "path": str(p),
        "file_name": file_name,
        "size_bytes": size,
        "structure_issues": structure_issues,
        "yaml_issues": yaml_issues,
        "file_blocking": False,
        "sheet_names": sheet_names,
    }


def precheck_excel_paths(
    paths: list[str],
    target_keys: list[str],
    *,
    max_bytes: int | None = None,
) -> dict[str, Any]:
    """多文件预检：逐文件 try/except，单文件失败不中断整批。"""
    results: list[dict[str, Any]] = []
    structure_all: list[str] = []
    yaml_all: list[str] = []
    for raw in paths:
        try:
            one = precheck_excel_path(raw, target_keys, max_bytes=max_bytes)
        except Exception as exc:
            name = Path(str(raw)).name
            one = {
                "path": str(raw),
                "file_name": name,
                "size_bytes": 0,
                "structure_issues": [f"{name}：预检异常（{type(exc).__name__}: {exc}）"],
                "yaml_issues": [],
                "file_blocking": True,
            }
        results.append(one)
        structure_all.extend(one.get("structure_issues") or [])
        yaml_all.extend(one.get("yaml_issues") or [])
    return {
        "ok": True,
        "results": results,
        "structure_issues": structure_all,
        "yaml_issues": yaml_all,
        "passed": len(structure_all) == 0 and len(yaml_all) == 0,
    }
