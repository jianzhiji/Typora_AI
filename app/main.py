# -*- coding: utf-8 -*-
"""TyporaLite 启动入口：本地 HTTP 服务 + 原生 WebView 窗口。"""
from __future__ import annotations

import os
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

import webview  # noqa: E402

from backend import bridge, core, server  # noqa: E402


def _resolve_icon() -> str | None:
    for name in ("icon.ico",):
        p = core.resource_dir() / "assets" / name
        if p.is_file():
            return str(p)
    return None


def main() -> None:
    debug = "--debug" in sys.argv or os.environ.get("TYPORALITE_DEBUG") == "1"

    ctx = server.AppContext()
    srv = server.LocalServer(ctx)
    srv.start()

    settings = ctx.settings.get()
    win_cfg = settings.get("window") or {}
    width = int(win_cfg.get("width") or 1320)
    height = int(win_cfg.get("height") or 860)
    maximized = bool(win_cfg.get("maximized"))
    width = max(960, min(width, 5000))
    height = max(620, min(height, 4000))

    api = bridge.Bridge(ctx)
    url = f"{srv.url}?token={ctx.token}"

    window = webview.create_window(
        "TyporaLite",
        url=url,
        js_api=api,
        width=width,
        height=height,
        min_size=(960, 620),
        maximized=maximized,
        background_color="#17181a" if settings.get("theme") == "dark" else "#f6f6f7",
        text_select=True,
        zoomable=True,
        confirm_close=False,
    )
    api._window = window

    def on_maximized() -> None:
        api._maximized = True

    def on_restored() -> None:
        api._maximized = False

    def on_closing() -> bool:
        # 记录窗口尺寸
        try:
            if not api._maximized:
                patch = {"window": {"width": int(window.width), "height": int(window.height), "maximized": False}}
            else:
                patch = {"window": {"maximized": True}}
            ctx.settings.update(patch)
        except Exception:
            pass
        if api._force_close:
            return True
        # 让前端写完阅读位置和最后一次会话，再由 force_close 关闭窗口。
        # 不在 UI 线程等待 JS 回调。
        import threading

        def _notify():
            try:
                handled = window.evaluate_js("typeof window.__promptClose === 'function' && (window.__promptClose(),true)")
            except Exception:
                handled = False
            if not handled and not api._dirty:
                api.force_close()

        threading.Thread(target=_notify, daemon=True).start()
        return False

    def on_shown() -> None:
        if settings["theme"] != "system":
            api.set_title_theme(settings["theme"] == "dark")

    try:
        window.events.shown += on_shown
        window.events.maximized += on_maximized
        window.events.restored += on_restored
        window.events.closing += on_closing
    except Exception:
        pass

    try:
        webview.start(
            gui="edgechromium",
            debug=debug,
            icon=_resolve_icon(),
            private_mode=False,
            storage_path=str(core.data_dir() / "WebView2"),
        )
    finally:
        srv.stop()


if __name__ == "__main__":
    main()
