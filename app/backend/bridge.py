# -*- coding: utf-8 -*-
"""pywebview JS API 桥：原生对话框、窗口控制、系统集成。

注意：pywebview 会递归内省 js_api 对象的所有非下划线属性并暴露给 JS，
因此所有内部引用（window / ctx 等）必须以 `_` 开头，否则会陷入无限递归。
"""
from __future__ import annotations

import os
import subprocess
import sys
import webbrowser
from pathlib import Path

import webview

from . import core

MD_FILTERS = ("Markdown 文件 (*.md;*.markdown;*.mdown;*.mkd;*.mdx;*.txt)", "所有文件 (*.*)")
SAVE_FILTERS = ("Markdown 文件 (*.md)", "所有文件 (*.*)")


class Bridge:
    def __init__(self, ctx) -> None:
        self._ctx = ctx
        self._window = None
        self._force_close = False
        self._maximized = False
        self._fullscreen = False
        self._dirty = False
        self._startup_files = [a for a in sys.argv[1:] if not a.startswith("-") and os.path.isfile(a)]

    # ---------------- 原生对话框 ---------------- #
    def choose_open_file(self) -> str | None:
        try:
            res = self._window.create_file_dialog(
                webview.FileDialog.OPEN,
                allow_multiple=False,
                file_types=MD_FILTERS,
            )
        except Exception:
            return None
        return self._first(res)

    def choose_save_file(self, default_name: str = "未命名.md", directory: str = "") -> str | None:
        try:
            kwargs = {"save_filename": default_name or "未命名.md", "file_types": SAVE_FILTERS}
            if directory and os.path.isdir(directory):
                kwargs["directory"] = directory
            res = self._window.create_file_dialog(webview.FileDialog.SAVE, **kwargs)
        except Exception:
            return None
        path = self._first(res)
        if path and not os.path.splitext(path)[1]:
            path += ".md"
        return path

    def choose_folder(self, directory: str = "") -> str | None:
        try:
            kwargs = {}
            if directory and os.path.isdir(directory):
                kwargs["directory"] = directory
            res = self._window.create_file_dialog(webview.FileDialog.FOLDER, **kwargs)
        except Exception:
            return None
        return self._first(res)

    def choose_image_file(self) -> str | None:
        try:
            res = self._window.create_file_dialog(
                webview.FileDialog.OPEN,
                allow_multiple=False,
                file_types=("图片文件 (*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.svg)", "所有文件 (*.*)"),
            )
        except Exception:
            return None
        return self._first(res)

    @staticmethod
    def _first(res) -> str | None:
        if not res:
            return None
        if isinstance(res, (list, tuple)):
            return str(res[0]) if res else None
        return str(res)

    # ---------------- 窗口控制 ---------------- #
    def set_title_theme(self, dark: bool) -> str:
        """同步系统标题栏，保留原生缩放、贴靠和窗口按钮。"""
        if sys.platform != "win32" or not self._window:
            return ''
        import ctypes
        from ctypes import wintypes
        try:
            hwnd = wintypes.HWND(self._window.native.Handle.ToInt64())
            dwm = ctypes.windll.dwmapi

            def set_attr(key, value):
                color = wintypes.DWORD(value)
                return dwm.DwmSetWindowAttribute(hwnd, key, ctypes.byref(color), ctypes.sizeof(color))

            if set_attr(20, int(dark)) != 0:
                set_attr(19, int(dark))
            # COLORREF 按 BGR 排列。支持自定义标题栏颜色的系统使用菜单栏同款颜色。
            custom = set_attr(35, 0x1A1817 if dark else 0xF7F6F6) == 0
            if custom:
                set_attr(36, 0xE6E3E3 if dark else 0x28231F)
            user = ctypes.windll.user32
            if not custom:
                # Windows 10 只有深浅两色，切换非客户区的绘制状态使新颜色立即生效。
                active = int(user.GetForegroundWindow() == hwnd.value)
                user.SendMessageW(hwnd, 0x86, 1-active, 0)  # WM_NCACTIVATE
                user.SendMessageW(hwnd, 0x86, active, 0)
            user.RedrawWindow(hwnd, None, None, 0x401)  # RDW_FRAME | RDW_INVALIDATE
            return 'custom' if custom else ('classic' if active else 'classic-inactive')
        except (AttributeError, OSError):
            return ''

    def win_minimize(self) -> bool:
        try:
            self._window.minimize()
            return True
        except Exception:
            return False

    def win_toggle_maximize(self) -> bool:
        try:
            if self._maximized:
                self._window.restore()
                self._maximized = False
            else:
                self._window.maximize()
                self._maximized = True
            return self._maximized
        except Exception:
            return False

    def win_close(self) -> bool:
        try:
            self._window.destroy()
            return True
        except Exception:
            return False

    def win_toggle_fullscreen(self) -> bool:
        try:
            self._window.toggle_fullscreen()
            self._fullscreen = not self._fullscreen
            return self._fullscreen
        except Exception:
            return False

    def set_title(self, title: str) -> bool:
        try:
            self._window.set_title(str(title or "TyporaLite"))
            return True
        except Exception:
            return False

    def set_dirty(self, dirty: bool) -> bool:
        """前端同步「是否存在未保存内容」标志，供窗口关闭时判断。"""
        self._dirty = bool(dirty)
        return True

    def force_close(self) -> bool:
        self._force_close = True
        try:
            self._window.destroy()
        except Exception:
            pass
        return True

    def win_set_size(self, width: int, height: int) -> bool:
        try:
            self._window.resize(int(width), int(height))
            return True
        except Exception:
            return False

    # ---------------- 系统集成 ---------------- #
    def open_external(self, url: str) -> bool:
        try:
            if url and not url.lower().startswith(("http://", "https://", "mailto:")):
                url = "https://" + url
            webbrowser.open(url)
            return True
        except Exception:
            return False

    def reveal_in_explorer(self, path: str) -> bool:
        try:
            if not path:
                return False
            p = Path(path)
            if p.is_dir():
                os.startfile(str(p))  # type: ignore[attr-defined]
            elif p.exists():
                subprocess.Popen(["explorer", "/select,", str(p)])
            else:
                parent = p.parent
                if parent.is_dir():
                    os.startfile(str(parent))  # type: ignore[attr-defined]
            return True
        except Exception:
            return False

    def get_startup_files(self) -> list:
        return list(self._startup_files)

    def get_info(self) -> dict:
        return {
            "version": core.APP_VERSION,
            "platform": sys.platform,
            "dataDir": str(core.data_dir()),
            "startupFiles": list(self._startup_files),
            "argv": sys.argv[1:],
        }
