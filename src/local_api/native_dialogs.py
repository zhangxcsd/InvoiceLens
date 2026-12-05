# -*- coding: utf-8 -*-
"""本机系统对话框：选择文件夹、在资源管理器中打开路径、用默认程序打开文件。"""
from __future__ import annotations

import os
import platform
import subprocess
import time
from pathlib import Path
from typing import Any

_DEFAULT_OPEN_FILE_SUFFIXES = (".xlsx", ".xls", ".xlsm", ".xlsb")

# Windows：进程级 DPI 感知只应设置一次；已设置或过晚失败可忽略。
_DPI_AWARENESS_TRIED = False


def _ensure_windows_dpi_awareness() -> None:
    """
    声明本进程按显示器 DPI 绘制，避免 tkinter 系统对话框在 125%/150% 缩放下被位图放大发糊。
    须在创建任何窗口（含 Tk root）之前调用；非 Windows 或 API 不可用时静默跳过。
    """
    global _DPI_AWARENESS_TRIED
    if _DPI_AWARENESS_TRIED:
        return
    _DPI_AWARENESS_TRIED = True
    if platform.system() != "Windows":
        return
    try:
        import ctypes

        user32 = ctypes.windll.user32
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = HANDLE(-4)
        if hasattr(user32, "SetProcessDpiAwarenessContext"):
            ok = bool(user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)))
            if ok:
                return
        try:
            # PROCESS_PER_MONITOR_DPI_AWARE = 2
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
            return
        except Exception:
            pass
        if hasattr(user32, "SetProcessDPIAware"):
            user32.SetProcessDPIAware()
    except Exception:
        pass


def _force_window_foreground(hwnd: int) -> None:
    """尽量把已有窗口拉到前台（绕过 Windows 前台锁的常见做法）。"""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32

    SW_RESTORE = 9
    VK_MENU = 0x12  # Alt
    KEYEVENTF_KEYUP = 0x0002

    if not hwnd or not user32.IsWindow(hwnd):
        return

    fg = user32.GetForegroundWindow()
    if fg == hwnd:
        user32.ShowWindow(hwnd, SW_RESTORE)
        return

    cur_tid = kernel32.GetCurrentThreadId()
    fg_tid = 0
    if fg:
        pid = wintypes.DWORD(0)
        fg_tid = int(user32.GetWindowThreadProcessId(fg, ctypes.byref(pid)) or 0)
    attached = False
    try:
        if fg_tid and fg_tid != cur_tid:
            attached = bool(user32.AttachThreadInput(wintypes.DWORD(cur_tid), wintypes.DWORD(fg_tid), True))
        user32.ShowWindow(hwnd, SW_RESTORE)
        user32.BringWindowToTop(hwnd)
        # Alt 键脉冲：后台进程调用 SetForegroundWindow 时常被系统忽略
        user32.keybd_event(VK_MENU, 0, 0, 0)
        user32.SetForegroundWindow(hwnd)
        user32.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
        try:
            user32.SetActiveWindow(hwnd)
        except Exception:
            pass
    finally:
        if attached and fg_tid:
            user32.AttachThreadInput(wintypes.DWORD(cur_tid), wintypes.DWORD(fg_tid), False)


def _find_explorer_hwnd_for_dir(folder: Path) -> int | None:
    """查找标题匹配目标目录名的资源管理器窗口。"""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32
    folder_name = folder.name
    folder_s = str(folder)
    matches: list[int] = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def _enum(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(hwnd):
            return True
        cls = ctypes.create_unicode_buffer(64)
        user32.GetClassNameW(hwnd, cls, 64)
        if cls.value not in ("CabinetWClass", "ExploreWClass"):
            return True
        n = user32.GetWindowTextLengthW(hwnd)
        if n <= 0:
            return True
        buf = ctypes.create_unicode_buffer(n + 1)
        user32.GetWindowTextW(hwnd, buf, n + 1)
        title = buf.value or ""
        if (
            title == folder_name
            or title.lower() == folder_s.lower()
            or title.endswith(folder_name)
            or folder_name in title
        ):
            matches.append(int(hwnd))
        return True

    user32.EnumWindows(_enum, 0)
    return matches[-1] if matches else None


def _reveal_dir_windows(folder: Path) -> None:
    """
    Windows：用 ShellExecute「explore」打开目录，并尝试把窗口置于前台。
    os.startfile 常在浏览器之后打开，用户感觉「没跳到前面」。
    """
    import ctypes

    SW_SHOWNORMAL = 1
    folder_s = str(folder)
    # explore 动词比单纯 open 更贴近「资源管理器浏览」
    rc = int(ctypes.windll.shell32.ShellExecuteW(None, "explore", folder_s, None, None, SW_SHOWNORMAL))
    if rc <= 32:
        # 回退：explorer.exe（勿加 CREATE_NO_WINDOW，否则可能无界面）
        subprocess.Popen(["explorer", folder_s], close_fds=True)

    # 等窗口创建/复用后再抢前台；复用已有窗口时标题可能瞬间未更新
    hwnd = None
    for _ in range(8):
        time.sleep(0.12)
        hwnd = _find_explorer_hwnd_for_dir(folder)
        if hwnd:
            break
    if hwnd:
        _force_window_foreground(hwnd)


def reveal_in_file_manager(path: str) -> dict[str, Any]:
    """
    在本机文件管理器中打开已存在的目录（Windows 资源管理器 / macOS Finder / Linux xdg-open）。
    成功：{ok: true, path: "..."}；失败：{ok: false, error: {...}}。
    """
    raw = str(path or "").strip()
    if not raw:
        return {
            "ok": False,
            "error": {
                "message": "路径为空",
                "exception_type": "ValueError",
                "detail": "",
            },
        }
    try:
        target = Path(raw).expanduser().resolve(strict=True)
    except FileNotFoundError:
        return {
            "ok": False,
            "error": {
                "message": "路径不存在",
                "exception_type": "FileNotFoundError",
                "detail": raw,
            },
        }
    except Exception as exc:
        return {
            "ok": False,
            "error": {
                "message": "无法解析路径",
                "exception_type": type(exc).__name__,
                "detail": str(exc),
            },
        }
    if not target.is_dir():
        return {
            "ok": False,
            "error": {
                "message": "目标不是目录",
                "exception_type": "NotADirectoryError",
                "detail": str(target),
            },
        }
    try:
        system = platform.system()
        if system == "Windows":
            _reveal_dir_windows(target)
        elif system == "Darwin":
            subprocess.run(["open", str(target)], check=False)
        else:
            subprocess.run(["xdg-open", str(target)], check=False)
        return {"ok": True, "path": str(target)}
    except Exception as exc:
        return {
            "ok": False,
            "error": {
                "message": "打开文件管理器失败",
                "exception_type": type(exc).__name__,
                "detail": str(exc),
            },
        }


def open_path_with_default_app(
    path: str,
    *,
    allowed_suffixes: tuple[str, ...] | None = _DEFAULT_OPEN_FILE_SUFFIXES,
) -> dict[str, Any]:
    """
    用本机默认程序打开已存在的普通文件（如 Excel）。
    成功：{ok: true, path: "..."}；失败：{ok: false, error: {...}}。

    默认仅允许常见 Excel 后缀，避免本地 API 被用来启动任意可执行文件。
    """
    raw = str(path or "").strip()
    if not raw:
        return {
            "ok": False,
            "error": {
                "message": "路径为空",
                "exception_type": "ValueError",
                "detail": "",
            },
        }
    try:
        target = Path(raw).expanduser().resolve(strict=True)
    except FileNotFoundError:
        return {
            "ok": False,
            "error": {
                "message": "文件不存在",
                "exception_type": "FileNotFoundError",
                "detail": raw,
            },
        }
    except Exception as exc:
        return {
            "ok": False,
            "error": {
                "message": "无法解析路径",
                "exception_type": type(exc).__name__,
                "detail": str(exc),
            },
        }
    if not target.is_file():
        return {
            "ok": False,
            "error": {
                "message": "目标不是普通文件",
                "exception_type": "IsADirectoryError" if target.is_dir() else "ValueError",
                "detail": str(target),
            },
        }
    if allowed_suffixes is not None:
        lower_name = target.name.lower()
        if not any(lower_name.endswith(suf) for suf in allowed_suffixes):
            return {
                "ok": False,
                "error": {
                    "message": "仅支持打开 Excel 类文件（.xlsx / .xls / .xlsm / .xlsb）",
                    "exception_type": "ValueError",
                    "detail": target.suffix or "无扩展名",
                },
            }
    try:
        system = platform.system()
        if system == "Windows":
            os.startfile(str(target))  # type: ignore[attr-defined]
        elif system == "Darwin":
            subprocess.run(["open", str(target)], check=False)
        else:
            subprocess.run(["xdg-open", str(target)], check=False)
        return {"ok": True, "path": str(target)}
    except Exception as exc:
        return {
            "ok": False,
            "error": {
                "message": "用默认程序打开文件失败",
                "exception_type": type(exc).__name__,
                "detail": str(exc),
            },
        }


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
        # 先声明 DPI，再创建 Tk；否则高缩放下系统选文件夹窗会发糊
        _ensure_windows_dpi_awareness()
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
