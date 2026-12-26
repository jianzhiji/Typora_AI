"""文档版本、原子写入与本地资源。"""
import base64
import difflib
import hashlib
import html
import json
import mimetypes
import os
from pathlib import Path
import re
import tempfile
import threading
import time
from urllib.parse import quote, unquote
from collections import OrderedDict
from . import core

_lock = threading.RLock()
ENCODINGS = ('utf-8', 'utf-8-sig', 'gbk', 'gb18030', 'utf-16')


def atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False, prefix='.tl-')
    try:
        with f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(f.name, path)
    finally:
        Path(f.name).unlink(missing_ok=True)


def decode(raw, encoding=None):
    if encoding:
        if encoding not in ENCODINGS:
            raise ValueError('不支持该编码')
        return raw.decode(encoding), encoding
    if raw.startswith((b'\xff\xfe', b'\xfe\xff')):
        return raw.decode('utf-16'), 'utf-16'
    if raw.startswith(b'\xef\xbb\xbf'):
        return raw.decode('utf-8-sig'), 'utf-8-sig'
    for enc in ('utf-8', 'gbk', 'gb18030'):
        try:
            return raw.decode(enc), enc
        except UnicodeDecodeError:
            pass
    raise ValueError('无法识别文本编码，已停止打开以避免乱码覆盖原文件')


def revision(raw):
    return hashlib.sha256(raw).hexdigest() if raw is not None else None


def read(path, encoding=None):
    p = Path(core._norm(path))
    raw = p.read_bytes()
    text, enc = decode(raw, encoding)
    return dict(path=str(p), name=p.name, dir=str(p.parent), content=text, encoding=enc,
                rev=revision(raw), mtime=p.stat().st_mtime, size=len(raw))


def version_dir(p):
    key = hashlib.sha256(os.path.normcase(str(p.absolute())).encode()).hexdigest()
    return core.data_dir() / 'history' / key


def versions(p, key='', current=''):
    root = version_dir(p)
    if not key:
        return {'items': [dict(id=f.stem, time=int(f.stem)//1000000, size=f.stat().st_size)
                          for f in sorted(root.glob('*.bak'), reverse=True) if f.stem.isdigit()]}
    if not re.fullmatch(r'\d+', key):
        raise ValueError('版本号无效')
    text, enc = decode((root / (key + '.bak')).read_bytes())
    diff = '\n'.join(difflib.unified_diff(text.splitlines(), current.splitlines(),
                       fromfile='历史版本', tofile='当前编辑', lineterm=''))
    return dict(content=text, encoding=enc, diff=diff or '文字内容一致')


def save(data):
    p = Path(core._norm(data['path']))
    content = data['content']
    enc = data.get('encoding') or 'utf-8'
    if enc not in ENCODINGS or not isinstance(content, str):
        raise ValueError('无效的文档或编码')
    with _lock:
        raw = p.read_bytes() if p.exists() else None
        rev = revision(raw)
        if 'rev' in data and data['rev'] != rev:
            return dict(conflict=True, rev=rev)
        if data.get('source') and Path(data['source']) != p:
            content = images(Path(data['source']), content, data.get('folder'), p)['content']
        out = content.replace('\r\n', '\n')
        if raw and (raw.count(b'\r\n') > raw.count(b'\n') / 2 or b'\r\0\n\0' in raw):
            out = out.replace('\n', '\r\n')
        try:
            encoded = out.encode(enc)
        except UnicodeEncodeError:
            raise ValueError('当前编码无法保存部分字符，请在状态栏切换到 UTF-8')
        if raw != encoded:
            if raw is not None:
                root = version_dir(p)
                atomic(root / f'{time.time_ns()}.bak', raw)
                for old in sorted(root.glob('*.bak'), reverse=True)[30:]:
                    old.unlink(missing_ok=True)
            if revision(p.read_bytes() if p.exists() else None) != rev:
                return dict(conflict=True)
            atomic(p, encoded)
        result = dict(path=str(p), rev=revision(encoded), encoding=enc, size=len(encoded), mtime=p.stat().st_mtime)
        if content != data['content']:
            result['content'] = content
        return result


def session(data=None):
    target = core.data_dir() / 'session.json'
    with _lock:
        if data is not None:
            atomic(target, json.dumps(data, ensure_ascii=False).encode('utf8'))
            return {}
        return json.loads(target.read_text(encoding='utf8')) if target.exists() else {}


# 跳过围栏代码和行内示例，识别 Markdown 和 HTML 图片。
IMAGE = re.compile(r'(?P<skip>^[ \t]{0,3}(?P<mark>\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]{0,3}(?P=mark)[ \t]*$|\x60[^\x60\n]+\x60)|'
                   r'!\[[^\]\n]*\]\(\s*(?:<(?P<angle>[^>\n]+)>|(?P<md>[^\s)]+))|'
                   r"""<img\b[^>]*?\bsrc=["'](?P<tag>[^"']+)["']""", re.I | re.M)


def images(doc, content, folder=None, dest=None):
    root = doc.parent / (folder or doc.stem + '.assets')
    missing, used, mapping = set(), set(), {}

    def replace(m):
        if m['skip']:
            return m[0]
        k = 'tag' if m['tag'] else 'angle' if m['angle'] else 'md'
        src = html.unescape(m[k])
        if re.match(r'^(?:[a-z]+:|//|#)', src, re.I):
            return m[0]
        rel = unquote(src.split('#')[0].split('?')[0])
        if Path(rel).anchor:
            return m[0]
        p = (doc.parent / rel).resolve()
        if not p.is_file():
            missing.add(src)
            return m[0]
        used.add(p)
        if not dest or p.suffix.lower() not in core.IMAGE_EXTS:
            return m[0]
        if dest != doc and dest.parent == doc.parent and not p.is_relative_to(root.resolve()):
            return m[0]
        if p not in mapping:
            target = dest.parent / (folder or dest.stem + '.assets')
            if not target.resolve().is_relative_to(dest.parent.resolve()):
                raise ValueError('图片保存路径超出文档目录')
            file = target / p.name
            if file.resolve() == p:
                mapping[p] = src
            elif file.exists() and file.read_bytes() == p.read_bytes():
                mapping[p] = quote(file.relative_to(dest.parent).as_posix())
            else:
                info = core.save_upload(str(dest), p.name, p.read_bytes(), folder or '')
                mapping[p] = quote(info['path'])
        return m[0][:m.start(k)-m.start()] + mapping[p] + m[0][m.end(k)-m.start():]

    text = IMAGE.sub(replace, content)
    unused = []
    if dest is None and root.is_dir() and root.resolve().is_relative_to(doc.parent.resolve()):
        unused = [str(p.relative_to(doc.parent)) for p in root.rglob('*')
                  if p.suffix.lower() in core.IMAGE_EXTS and p.resolve() not in used]
    return dict(content=text, missing=sorted(missing), unused=unused, count=len(used))


def rename(path, name):
    old = Path(core._norm(path))
    with _lock:
        result = core.rename_entry(path, name)
        new = Path(result['path'])
        if result['isDir'] or old.suffix.lower() not in core.MD_EXTS:
            return result
        try:
            info = read(new)
            text = images(old, info['content'], '', new)['content']
            if text != info['content']:
                if save({**info, 'content': text}).get('conflict'):
                    raise ValueError('文件已被外部修改')
        except Exception:
            new.rename(old)
            raise
        return result


def embed_images(markup, folder):
    def embed(m):
        src = html.unescape(m[2])
        if src.startswith(('data:', 'http:', 'https:', '//', 'blob:')):
            return m[0]
        raw = unquote(src.split('?')[0].split('#')[0])
        if raw.startswith('/fs/'):
            raw = raw[4:]
        if raw.startswith('file:///'):
            raw = raw[8:]
        p = Path(folder or '.') / raw
        if p.suffix.lower() not in core.IMAGE_EXTS or not p.is_file():
            return m[0]
        mime = mimetypes.guess_type(p.name)[0] or 'image/png'
        return m[1] + 'data:' + mime + ';base64,' + base64.b64encode(p.read_bytes()).decode() + '"'
    return re.sub(r'(<img\b[^>]*?\bsrc=")([^"]+)"', embed, markup, flags=re.I)


_cache = OrderedDict()
_cache_bytes = 0
_cache_lock = threading.Lock()


def indexed_text(info):
    global _cache_bytes
    path = info['path']
    key = (info['stamp'], info['size'])
    with _cache_lock:
        entry = _cache.get(path)
        if entry and entry[0] == key:
            _cache.move_to_end(path)
            return entry[1]
    text = core._decode_text(Path(path).read_bytes())
    cost = len(text)*4 + 256
    with _cache_lock:
        prev = _cache.pop(path, None)
        _cache_bytes += cost - (prev[2] if prev else 0)
        _cache[path] = key, text, cost
        while _cache_bytes > 48*1024*1024:
            _cache_bytes -= _cache.popitem(last=False)[1][2]
    return text
