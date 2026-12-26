# -*- coding: utf-8 -*-
"""TyporaLite 本地 HTTP 服务：静态资源 + JSON API。"""
from __future__ import annotations

import json
import os
import secrets
import shutil
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from . import blog, core, documents


class AppContext:
    def __init__(self) -> None:
        self.settings = core.Settings()
        self.blog = blog.BlogUploader()
        self.token = secrets.token_urlsafe(24)
        self.doc_dir = ""  # 当前打开文档所在目录，用于解析 markdown 中的相对资源
        self._lock = threading.Lock()

    def set_doc_dir(self, path: str) -> None:
        with self._lock:
            self.doc_dir = path or ""

    def get_doc_dir(self) -> str:
        with self._lock:
            return self.doc_dir


def _safe_join(root: Path, rel: str) -> Path | None:
    try:
        candidate = (root / rel).resolve()
        root_r = root.resolve()
        if os.path.commonpath([str(candidate), str(root_r)]) != str(root_r):
            return None
        return candidate
    except Exception:
        return None


def make_handler(ctx: AppContext):
    class Handler(BaseHTTPRequestHandler):
        server_version = "TyporaLite/" + core.APP_VERSION
        protocol_version = "HTTP/1.1"

        # ---------------- 基础工具 ---------------- #
        def log_message(self, fmt, *args):  # noqa: A003
            pass

        def _send(self, code: int, body: bytes, ctype: str, extra: dict | None = None) -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            if extra:
                for k, v in extra.items():
                    self.send_header(k, v)
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

        def _json(self, code: int, obj) -> None:
            self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        def _error(self, code: int, message: str) -> None:
            self._json(code, {"ok": False, "error": message})

        def _read_body(self, limit: int = 128 * 1024 * 1024) -> bytes:
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0:
                return b""
            if length > limit:
                raise ValueError("请求体过大")
            chunks = []
            remaining = length
            while remaining > 0:
                chunk = self.rfile.read(min(remaining, 1024 * 1024))
                if not chunk:
                    break
                chunks.append(chunk)
                remaining -= len(chunk)
            return b"".join(chunks)

        def _read_json(self) -> dict:
            raw = self._read_body()
            if not raw:
                return {}
            data = json.loads(raw.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("JSON 格式错误")
            return data

        def _check_token(self, query: dict) -> bool:
            token = self.headers.get("X-App-Token") or (query.get("token") or [""])[0]
            return secrets.compare_digest(token or "", ctx.token)

        # ---------------- GET ---------------- #
        def do_GET(self):  # noqa: N802
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            query = parse_qs(parsed.query)
            if path.startswith("/api/"):
                if not self._check_token(query):
                    return self._error(403, "forbidden")
                return self._api_get(path, query)
            return self._serve_static(path)

        def _api_get(self, path: str, query: dict) -> None:
            try:
                if path == "/api/ping":
                    return self._json(200, {"ok": True, "version": core.APP_VERSION, "token": ctx.token})
                if path == "/api/session":
                    return self._json(200, {"ok": True, **documents.session()})
                if path == "/api/settings":
                    return self._json(200, {"ok": True, "settings": ctx.settings.get()})
                if path == "/api/tree":
                    root = (query.get("path") or [""])[0]
                    if not root:
                        return self._error(400, "缺少 path")
                    return self._json(200, {"ok": True, **core.list_tree(root)})
                if path == "/api/files":
                    root = (query.get("path") or [""])[0]
                    if not root:
                        return self._error(400, "缺少 path")
                    try:
                        limit = int((query.get("limit") or ["5000"])[0])
                    except ValueError:
                        limit = 5000
                    return self._json(200, {"ok": True, **core.list_markdown_files(root, max(1, min(limit, 20000)))})
                if path == "/api/search":
                    root = (query.get("path") or [""])[0]
                    q = (query.get("q") or [""])[0]
                    if not root:
                        return self._error(400, "缺少 path")
                    try:
                        limit = int((query.get("limit") or ["300"])[0])
                    except ValueError:
                        limit = 300
                    return self._json(200, {"ok": True, **core.search_files(
                        root,
                        q,
                        case_sensitive=(query.get("case") or ["0"])[0] in ("1", "true"),
                        use_regex=(query.get("regex") or ["0"])[0] in ("1", "true"),
                        limit=max(1, min(limit, 1000)),
                    )})
                if path == "/api/read":
                    target = (query.get("path") or [""])[0]
                    if not target:
                        return self._error(400, "缺少 path")
                    info = core.read_text_file(target, (query.get("encoding") or [None])[0])
                    if not query.get("passive"):
                        ctx.set_doc_dir(info["dir"])
                    return self._json(200, {"ok": True, **info})
                if path == "/api/recent":
                    return self._json(200, {"ok": True, "recent": ctx.settings.get().get("recentFiles", [])})
                if path == "/api/info":
                    return self._json(200, {
                        "ok": True,
                        "version": core.APP_VERSION,
                        "dataDir": str(core.data_dir()),
                        "docDir": ctx.get_doc_dir(),
                    })
                return self._error(404, "未知接口")
            except FileNotFoundError as e:
                return self._error(404, f"文件不存在：{e}")
            except ValueError as e:
                return self._error(400, str(e))
            except Exception as e:  # noqa: BLE001
                traceback.print_exc()
                return self._error(500, str(e))

        # ---------------- POST ---------------- #
        def do_POST(self):  # noqa: N802
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            query = parse_qs(parsed.query)
            if not self._check_token(query):
                return self._error(403, "forbidden")
            try:
                if path == "/api/upload":
                    return self._api_upload(query)
                data = self._read_json()
                return self._api_post(path, data)
            except FileNotFoundError as e:
                return self._error(404, f"文件不存在：{e}")
            except FileExistsError as e:
                return self._error(409, f"已存在同名文件：{e}")
            except ValueError as e:
                return self._error(400, str(e))
            except Exception as e:  # noqa: BLE001
                traceback.print_exc()
                return self._error(500, str(e))

        def _api_upload(self, query: dict):
            doc_path = (query.get("path") or [""])[0]
            name = (query.get("name") or ["image.png"])[0]
            folder = (query.get("folder") or [""])[0]
            data = self._read_body(limit=64 * 1024 * 1024)
            if not data:
                return self._error(400, "空文件")
            info = core.save_upload(doc_path, name, data, folder)
            return self._json(200, {"ok": True, **info})

        def _api_post(self, path: str, data: dict) -> None:
            if path in ('/api/blog/prepare', '/api/blog/send', '/api/blog/cancel'):
                return self._json(200, {'ok': True, **ctx.blog.run(path.rsplit('/', 1)[-1], data)})
            if path == "/api/settings":
                return self._json(200, {"ok": True, "settings": ctx.settings.update(data)})
            if path == "/api/docdir":
                ctx.set_doc_dir(data.get("dir") or "")
                return self._json(200, {"ok": True})
            if path == "/api/write":
                target = data.get("path") or ""
                if not target:
                    return self._error(400, "缺少 path")
                info = documents.save(data)
                return self._json(200, {"ok": True, **info})
            if path == "/api/session":
                documents.session(data)
                return self._json(200, {"ok": True})
            if path == "/api/history":
                return self._json(200, documents.versions(Path(data["path"]), data.get("id"), data.get("content", "")))
            if path == "/api/images":
                doc = Path(data["path"])
                return self._json(200, documents.images(doc, data["content"], data.get("folder"),
                                                       doc if data.get("collect") else None))
            if path == "/api/create":
                return self._json(200, {"ok": True, **core.create_entry(data.get("dir", ""), data.get("name", ""), bool(data.get("isDir")))})
            if path == "/api/rename":
                return self._json(200, {"ok": True, **documents.rename(data.get("path", ""), data.get("newName", ""))})
            if path == "/api/delete":
                return self._json(200, {"ok": True, **core.delete_entry(data.get("path", ""))})
            if path == "/api/recent/add":
                return self._json(200, {"ok": True, "recent": ctx.settings.add_recent(data.get("path", ""))})
            if path == "/api/recent/remove":
                return self._json(200, {"ok": True, "recent": ctx.settings.remove_recent(data.get("path", ""))})
            if path == "/api/export/html":
                theme = data.get("theme", "light")
                info = core.export_html(data.get("path", ""), data.get("html", ""), data.get("title", ""), theme, data.get("codeTheme", "github"), data.get("docDir", ""))
                return self._json(200, {"ok": True, **info})
            if path == "/api/export/pdf":
                theme = data.get("theme", "light")
                info = core.export_pdf(data.get("path", ""), data.get("html", ""), data.get("title", ""), theme, data.get("codeTheme", "github"), data.get("docDir", ""))
                return self._json(200, {"ok": True, **info})
            return self._error(404, "未知接口")

        # ---------------- 静态资源 ---------------- #
        def _serve_static(self, path: str) -> None:
            if path == "/":
                path = "/index.html"

            # 本地文件路由：/fs/<绝对路径 或 相对文档目录的路径>
            # 用于渲染 markdown 中的 Windows 绝对路径图片（如 C:\Users\...\a.png）
            if path.startswith("/fs/"):
                raw = path[4:]
                doc_dir = ctx.get_doc_dir()
                cand = None
                try:
                    p = Path(raw)
                    if p.is_absolute():
                        cand = p
                    elif doc_dir:
                        cand = _safe_join(Path(doc_dir), raw)
                except Exception:
                    cand = None
                if cand and cand.is_file():
                    return self._send_file(cand)
                return self._send(404, b"404 Not Found", "text/plain; charset=utf-8")

            rel = path.lstrip("/")
            target = _safe_join(core.web_dir(), rel)
            if target and target.is_file():
                return self._send_file(target, cache="/vendor/" in path)

            # 回退：按当前文档目录解析相对资源（markdown 中的图片等）
            doc_dir = ctx.get_doc_dir()
            if doc_dir:
                # 绝对路径形式：/C:/docs/a.png
                abs_candidate = Path(rel)
                if abs_candidate.is_absolute() and abs_candidate.is_file():
                    return self._send_file(abs_candidate)
                # 相对文档目录
                candidate = _safe_join(Path(doc_dir), rel)
                if candidate and candidate.is_file():
                    return self._send_file(candidate)

            if rel.startswith("api/"):
                return self._error(404, "未知接口")
            self._send(404, b"404 Not Found", "text/plain; charset=utf-8")

        def _send_file(self, target: Path, cache: bool = False) -> None:
            try:
                st = target.stat()
            except OSError:
                return self._send(404, b"404 Not Found", "text/plain; charset=utf-8")
            self.send_response(200)
            self.send_header("Content-Type", core.guess_mime(str(target)))
            self.send_header("Content-Length", str(st.st_size))
            self.send_header("Cache-Control", "public, max-age=86400" if cache else "no-cache")
            self.end_headers()
            try:
                with target.open("rb") as f:
                    shutil.copyfileobj(f, self.wfile, length=256 * 1024)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                pass

    return Handler


class LocalServer:
    def __init__(self, ctx: AppContext) -> None:
        self.ctx = ctx
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(ctx))
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        self._thread = threading.Thread(target=self.httpd.serve_forever, name="typoralite-http", daemon=True)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}/"

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        try:
            self.httpd.shutdown()
            self.httpd.server_close()
        except Exception:
            pass
