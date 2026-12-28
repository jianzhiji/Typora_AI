# -*- coding: utf-8 -*-
"""TyporaLite 核心逻辑：设置、文件系统、导出（与 UI 框架解耦）。"""
from __future__ import annotations

import base64
import json
import mimetypes
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import quote, unquote

APP_NAME = "TyporaLite"
APP_VERSION = "1.3.2"

MD_EXTS = {".md", ".markdown", ".mdown", ".mkd", ".mdx", ".txt"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".ico", ".avif"}
HIDDEN_NAMES = {"node_modules", "__pycache__", ".git", ".svn", ".hg", ".idea", ".vscode", "$RECYCLE.BIN", "System Volume Information"}

DEFAULT_SETTINGS = {
    "theme": "system",            # system | light | dark
    "codeThemeLight": "github",
    "codeThemeDark": "github-dark",
    "fontSize": 16,
    "lineHeight": 1.72,
    "editorWidth": 860,
    "autoSave": True,
    "autoSaveDelay": 1500,
    "sidebarVisible": True,
    "sidebarTab": "files",        # files | outline
    "sidebarWidth": 264,
    "typewriter": False,
    "spellcheck": False,
    "showLineNumber": False,
    "imageFolder": "",            # 留空时使用「文档名.assets」
    "imageFolderVersion": 2,
    "recentFiles": [],
    "pinnedFiles": [],
    "customTemplates": [],
    "sessionTabs": [],
    "sessionActive": 0,
    "lastFolder": "",
    "window": {"width": 1320, "height": 860, "maximized": False},
}


def resource_dir() -> Path:
    """打包后指向解包目录，开发时指向 app/ 目录。"""
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent.parent


def web_dir() -> Path:
    return resource_dir() / "web"


def data_dir() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home())
    d = Path(base) / APP_NAME
    d.mkdir(parents=True, exist_ok=True)
    return d


def settings_file() -> Path:
    return data_dir() / "settings.json"


class Settings:
    """线程安全的设置读写。"""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._data = dict(DEFAULT_SETTINGS)
        self._load()

    def _load(self) -> None:
        try:
            raw = json.loads(settings_file().read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                merged = dict(DEFAULT_SETTINGS)
                merged.update({k: v for k, v in raw.items() if k in DEFAULT_SETTINGS})
                # 仅迁移旧版默认值，升级后仍可手动指定固定的 assets 文件夹。
                if "imageFolderVersion" not in raw and merged["imageFolder"] == "assets":
                    merged["imageFolder"] = ""
                if isinstance(merged.get("window"), dict):
                    w = dict(DEFAULT_SETTINGS["window"])
                    w.update(merged["window"])
                    merged["window"] = w
                self._data = merged
        except Exception:
            pass

    def save(self) -> None:
        with self._lock:
            try:
                tmp = settings_file().with_suffix(".tmp")
                tmp.write_text(json.dumps(self._data, ensure_ascii=False, indent=2), encoding="utf-8")
                os.replace(tmp, settings_file())
            except Exception:
                pass

    def get(self) -> dict:
        with self._lock:
            return json.loads(json.dumps(self._data))

    def update(self, patch: dict) -> dict:
        with self._lock:
            for k, v in (patch or {}).items():
                if k in DEFAULT_SETTINGS:
                    if k == "window" and isinstance(v, dict):
                        w = dict(self._data.get("window") or {})
                        w.update(v)
                        self._data["window"] = w
                    else:
                        self._data[k] = v
            self.save()
            return self.get()

    def add_recent(self, path: str) -> list:
        with self._lock:
            p = str(path)
            recent = [x for x in self._data.get("recentFiles", []) if x != p]
            recent.insert(0, p)
            self._data["recentFiles"] = recent[:24]
            self.save()
            return list(self._data["recentFiles"])

    def remove_recent(self, path: str) -> list:
        with self._lock:
            recent = [x for x in self._data.get("recentFiles", []) if x != path]
            self._data["recentFiles"] = recent
            self.save()
            return list(recent)


# --------------------------------------------------------------------------- #
# 文件读写
# --------------------------------------------------------------------------- #

def _norm(path: str) -> str:
    return os.path.abspath(os.path.expanduser(path))


def _decode_text(raw: bytes) -> str:
    for enc in (("utf-16",) if raw.startswith((b'\xff\xfe',b'\xfe\xff')) else ("utf-8-sig", "gb18030")):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def read_text_file(path: str, encoding=None) -> dict:
    from .documents import read
    return read(path, encoding)


def write_text_file(path: str, content: str) -> dict:
    from .documents import save
    return save(dict(path=path, content=content))


def list_tree(dir_path: str) -> dict:
    d = Path(_norm(dir_path))
    if not d.exists() or not d.is_dir():
        raise FileNotFoundError(str(d))
    dirs, files = [], []
    # 在 Windows 上复用目录枚举带回的文件属性，避免逐项重新查询磁盘。
    try:
        with os.scandir(d) as entries:
            for entry in entries:
                name = entry.name
                if name.startswith(".") or name in HIDDEN_NAMES:
                    continue
                try:
                    is_dir = entry.is_dir()
                except OSError:
                    continue
                if is_dir:
                    dirs.append({"name": name, "path": entry.path, "isDir": True})
                else:
                    ext = os.path.splitext(name)[1].lower()
                    if ext in MD_EXTS:
                        files.append({"name": name, "path": entry.path, "isDir": False, "ext": ext})
    except PermissionError:
        pass
    dirs.sort(key=lambda x: x["name"].lower())
    files.sort(key=lambda x: x["name"].lower())
    return {"path": str(d), "name": d.name, "children": dirs + files}


def list_markdown_files(root: str, limit: int = 5000) -> dict:
    """递归收集文件夹下的 Markdown 文件，用于快速打开。"""
    r = Path(_norm(root))
    if not r.exists() or not r.is_dir():
        raise FileNotFoundError(str(r))
    files = []
    truncated = False
    pending = [(str(r), "")]
    is_junction = getattr(os.path, "isjunction", None)
    while pending and not truncated:
        folder, prefix = pending.pop()
        try:
            with os.scandir(folder) as entries:
                for e in entries:
                    if e.name.startswith('.') or e.name in HIDDEN_NAMES or e.is_symlink():
                        continue
                    if e.is_dir(follow_symlinks=False):
                        if not is_junction or not is_junction(e.path):
                            pending.append((e.path, prefix + e.name + "/"))
                        continue
                    if os.path.splitext(e.name)[1].lower() not in MD_EXTS:
                        continue
                    st = e.stat()
                    files.append(dict(path=e.path, name=e.name, rel=prefix + e.name,
                                      mtime=st.st_mtime, stamp=st.st_mtime_ns, size=st.st_size))
                    if len(files) >= limit:
                        truncated = True
                        break
        except OSError:
            continue
    files.sort(key=lambda x: x["rel"].lower())
    return {"path": str(r), "files": files, "truncated": truncated}


def search_files(root: str, query: str, case_sensitive: bool = False, use_regex: bool = False,
                 limit: int = 300, max_files: int = 6000, max_file_size: int = 4 * 1024 * 1024) -> dict:
    """在文件夹内对所有 Markdown 文件做逐行搜索。"""
    q = (query or "").strip()
    r = Path(_norm(root))
    if not q:
        return {"path": str(r), "results": [], "files": 0, "truncated": False}
    if not r.exists() or not r.is_dir():
        raise FileNotFoundError(str(r))
    try:
        pattern = re.compile(q if use_regex else re.escape(q), 0 if case_sensitive else re.IGNORECASE)
    except re.error as e:
        raise ValueError(f"正则表达式无效：{e}") from e

    from .documents import indexed_text
    # 普通搜索先在全文上排除无匹配文件。正则必须保留逐行的 ^、$ 等边界语义。
    exact = case_sensitive or q.lower() == q.upper()
    lower_query = q.lower()
    listing = list_markdown_files(str(r), limit=max_files)
    results = []
    scanned = 0
    truncated = bool(listing["truncated"])
    for info in listing["files"]:
        if info["size"] > max_file_size:
            continue
        try:
            text = indexed_text(info)
        except OSError:
            continue
        scanned += 1
        if not use_regex:
            if exact:
                if q not in text:
                    continue
            elif text.isascii() and q.isascii():
                if lower_query not in text.lower():
                    continue
            elif not pattern.search(text):
                continue
        for lineno, line in enumerate(text.splitlines(), 1):
            m = pattern.search(line)
            if not m:
                continue
            results.append({
                "path": info["path"],
                "name": info["name"],
                "rel": info["rel"],
                "line": lineno,
                "column": m.start() + 1,
                "text": line[max(0, m.start()-90):m.start()+210],
                "match": (m.group(0) or "")[:120],
            })
            if len(results) >= limit:
                truncated = True
                break
        if len(results) >= limit:
            break
    return {
        "path": str(r),
        "results": results,
        "files": scanned,
        "totalFiles": len(listing["files"]),
        "truncated": truncated,
    }


_BAD_NAME = re.compile(r'[\\/:*?"<>|]')


def create_entry(dir_path: str, name: str, is_dir: bool = False) -> dict:
    name = (name or "").strip()
    if not name or _BAD_NAME.search(name) or name in (".", ".."):
        raise ValueError("名称不合法")
    d = Path(_norm(dir_path))
    if not d.is_dir():
        raise FileNotFoundError(str(d))
    target = d / name
    if target.exists():
        raise FileExistsError(str(target))
    if is_dir:
        target.mkdir(parents=False)
    else:
        if not Path(name).suffix:
            target = target.with_suffix(".md")
        if target.exists():
            raise FileExistsError(str(target))
        target.write_text("", encoding="utf-8")
    return {"path": str(target), "name": target.name, "isDir": is_dir}


def rename_entry(path: str, new_name: str) -> dict:
    new_name = (new_name or "").strip()
    if not new_name or _BAD_NAME.search(new_name) or new_name in (".", ".."):
        raise ValueError("名称不合法")
    src = Path(_norm(path))
    if not src.exists():
        raise FileNotFoundError(str(src))
    dst = src.with_name(new_name)
    if dst.exists():
        raise FileExistsError(str(dst))
    src.rename(dst)
    return {"path": str(dst), "name": dst.name, "isDir": dst.is_dir()}


def delete_entry(path: str) -> dict:
    import shutil

    p = Path(_norm(path))
    if not p.exists():
        raise FileNotFoundError(str(p))
    if p.is_dir():
        shutil.rmtree(p)
    else:
        p.unlink()
    return {"ok": True}


def save_upload(doc_path: str, filename: str, data: bytes, folder: str = "") -> dict:
    """将图片保存到当前文档的同名 .assets 文件夹，或用户指定的子目录。"""
    doc = Path(doc_path)
    if not doc.is_absolute() or not doc.name or not doc.parent.is_dir():
        raise FileNotFoundError("文档目录不存在")
    folder = folder.strip() or f"{doc.stem}.assets"
    if Path(folder).anchor or ".." in Path(folder).parts:
        raise ValueError("请使用文档目录下的相对文件夹名称")
    safe = re.sub(r'[\\/:*?"<>|]+', "_", os.path.basename(filename or "image.png")).strip() or "image.png"
    target_dir = doc.parent / folder
    target_dir.mkdir(parents=True, exist_ok=True)
    stem, suffix = os.path.splitext(safe)
    if not suffix:
        suffix = ".png"
    candidate = target_dir / f"{stem}{suffix}"
    idx = 1
    while candidate.exists():
        candidate = target_dir / f"{stem}-{idx}{suffix}"
        idx += 1
    candidate.write_bytes(data)
    rel = candidate.relative_to(doc.parent).as_posix()
    return {"path": rel, "abs": str(candidate), "name": candidate.name}


# --------------------------------------------------------------------------- #
# 导出
# --------------------------------------------------------------------------- #

def _read_css(name: str) -> str:
    try:
        return (web_dir() / name).read_text(encoding="utf-8", errors="replace")
    except Exception:
        return ""


def _katex_css_inline() -> str:
    css_path = web_dir() / "vendor/vditor/dist/js/katex/katex.min.css"
    if not css_path.exists():
        return ""
    css = css_path.read_text(encoding="utf-8", errors="replace")
    fonts_dir = css_path.parent / "fonts"

    def repl(m: "re.Match[str]") -> str:
        raw = m.group(1).strip().strip("'\"")
        fname = os.path.basename(raw)
        f = fonts_dir / fname
        if not f.exists():
            return m.group(0)
        ext = f.suffix.lower()
        mime = {".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf"}.get(ext, "application/octet-stream")
        b64 = base64.b64encode(f.read_bytes()).decode("ascii")
        return f"url(data:{mime};base64,{b64})"

    return re.sub(r"url\(([^)]+)\)", repl, css)


def _fix_export_images(html: str, doc_dir: str) -> str:
    """把本地图片/链接地址转为 file:/// 绝对地址，保证导出文件独立可用。"""
    if not doc_dir:
        return html

    def repl(m: "re.Match[str]") -> str:
        attr, src = m.group(1), m.group(2)
        if re.match(r"^(https?:|data:|file:|blob:|mailto:|#|javascript:)", src, re.I):
            return m.group(0)
        raw = unquote(src.split("#")[0].split("?")[0])
        if not raw:
            return m.group(0)
        if raw.startswith("/fs/"):
            # 前端把 Windows 绝对路径图片改写为 /fs/C:/... 用于显示
            candidate = Path(raw[4:])
        elif raw.startswith("/"):
            candidate = Path(raw[1:])
            if not candidate.is_absolute():
                candidate = Path(doc_dir) / raw[1:]
        else:
            candidate = Path(doc_dir) / raw
        try:
            if candidate.is_file():
                return f'{attr}="{candidate.as_uri()}"'
        except OSError:
            pass
        return m.group(0)

    return re.sub(r'(src|href)="([^"]+)"', repl, html)


def build_export_html(html: str, title: str, theme: str = "light", code_theme: str = "github", doc_dir: str = "", for_print: bool = False) -> str:
    content_theme = _read_css(f"themes/typora-{theme}.css")
    hljs = _read_css(f"vendor/vditor/dist/js/highlight.js/styles/{code_theme}.min.css")
    katex = _katex_css_inline()
    from .documents import embed_images
    body = _fix_export_images(embed_images(html or "", doc_dir), doc_dir)
    extra = """
html, body { margin: 0; padding: 0; background: #ffffff; }
.typora-export { display: block; }
.typora-export-content { max-width: 860px; margin: 0 auto; padding: 48px 44px 96px; }
.typora-export-content.vditor-reset { max-width: 860px; }
@media print {
  html, body { background: #ffffff !important; }
  .typora-export-content { max-width: none !important; padding: 0 !important; }
  .typora-export-content.vditor-reset { max-width: none !important; }
}
@page { size: A4; margin: 18mm 16mm 20mm 16mm; }
"""
    safe_title = (title or "Untitled").replace("<", "&lt;").replace(">", "&gt;")
    return (
        "<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\">\n"
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
        f"<title>{safe_title}</title>\n"
        f"<style>{extra}</style>\n"
        f"<style>{content_theme}</style>\n"
        f"<style>{hljs}</style>\n"
        f"<style>{katex}</style>\n"
        "</head>\n<body class=\"typora-export\">\n"
        f"<article class=\"vditor-reset typora-export-content\">\n{body}\n</article>\n"
        "</body>\n</html>\n"
    )


def export_html(path: str, html: str, title: str, theme: str, code_theme: str, doc_dir: str) -> dict:
    doc = build_export_html(html, title, theme, code_theme, doc_dir)
    p = Path(_norm(path))
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(doc, encoding="utf-8")
    return {"path": str(p)}


def find_browser() -> str:
    env = os.environ
    candidates = [
        os.path.join(env.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"), r"Microsoft\Edge\Application\msedge.exe"),
        os.path.join(env.get("PROGRAMFILES", r"C:\Program Files"), r"Microsoft\Edge\Application\msedge.exe"),
        os.path.join(env.get("LOCALAPPDATA", ""), r"Microsoft\Edge\Application\msedge.exe"),
        os.path.join(env.get("PROGRAMFILES", r"C:\Program Files"), r"Google\Chrome\Application\chrome.exe"),
        os.path.join(env.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"), r"Google\Chrome\Application\chrome.exe"),
        os.path.join(env.get("LOCALAPPDATA", ""), r"Google\Chrome\Application\chrome.exe"),
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return ""


def export_pdf(path: str, html: str, title: str, theme: str, code_theme: str, doc_dir: str) -> dict:
    browser = find_browser()
    if not browser:
        raise RuntimeError("未找到 Microsoft Edge 或 Chrome，无法导出 PDF")
    doc = build_export_html(html, title, theme, code_theme, doc_dir, for_print=True)
    tmp_html = Path(tempfile.gettempdir()) / f"typoralite-export-{os.getpid()}-{int(time.time() * 1000)}.html"
    tmp_html.write_text(doc, encoding="utf-8")
    out = Path(_norm(path))
    out.parent.mkdir(parents=True, exist_ok=True)
    url = "file:///" + quote(str(tmp_html).replace("\\", "/"))
    args = [
        browser,
        "--headless=new",
        "--disable-gpu",
        "--no-pdf-header-footer",
        "--run-all-compositor-stages-before-draw",
        "--virtual-time-budget=4000",
        f"--print-to-pdf={str(out)}",
        url,
    ]
    flags = 0
    if os.name == "nt":
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.run(args, capture_output=True, timeout=90, creationflags=flags)
    except subprocess.TimeoutExpired:
        raise RuntimeError("导出 PDF 超时")
    finally:
        try:
            tmp_html.unlink(missing_ok=True)
        except Exception:
            pass
    if not out.exists() or out.stat().st_size == 0:
        err = (proc.stderr or b"").decode("utf-8", errors="replace")[-400:]
        raise RuntimeError("PDF 生成失败：" + err)
    return {"path": str(out), "size": out.stat().st_size}


def guess_mime(path: str) -> str:
    ext = Path(path).suffix.lower()
    if ext in (".js", ".mjs"):
        return "text/javascript; charset=utf-8"
    if ext == ".css":
        return "text/css; charset=utf-8"
    if ext == ".html":
        return "text/html; charset=utf-8"
    if ext == ".json":
        return "application/json; charset=utf-8"
    if ext == ".svg":
        return "image/svg+xml"
    if ext == ".woff2":
        return "font/woff2"
    if ext == ".woff":
        return "font/woff"
    if ext == ".ttf":
        return "font/ttf"
    if ext == ".wasm":
        return "application/wasm"
    if ext == ".md":
        return "text/plain; charset=utf-8"
    mt, _ = mimetypes.guess_type(path)
    return mt or "application/octet-stream"
