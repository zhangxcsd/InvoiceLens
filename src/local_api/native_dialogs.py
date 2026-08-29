# -*- coding: utf-8 -*-
"""本机系统对话框：选择文件夹（供本地 API 路径直读导入/格式检测）。"""
from __future__ import annotations

from typing import Any


def pick_folder_dialog(*, title: str = "选择发票 Excel 所在文件夹") -> dict[str, Any]:
    """
    弹出系统文件夹选择框。成功返回 {ok: true, path: "..."}；
    用户取消返回 {ok: false, cancelled: true}；环境不支持时返回错误信息。
    """
    try:
        import tkinter as tk
        from tkinter import filedialog
    except Exception as exc:
        return {
            "ok": False,
            "error": {
                "message": "当前环境无法打开系统文件夹对话框（缺少 tkinter）",
                "exception_type": type(exc).__name__,
                "detail": str(exc),
            },
        }

    root = None
    try:
        root = tk.Tk()
        root.withdraw()
        try:
            root.attributes("-topmost", True)
        except Exception:
            pass
        path = filedialog.askdirectory(title=title, mustexist=True)
        if not path:
            return {"ok": False, "cancelled": True}
        return {"ok": True, "path": str(path)}
    except Exception as exc:
        return {
            "ok": False,
            "error": {
                "message": "打开文件夹对话框失败",
                "exception_type": type(exc).__name__,
                "detail": str(exc),
            },
        }
    finally:
        if root is not None:
            try:
                root.destroy()
            except Exception:
                pass
