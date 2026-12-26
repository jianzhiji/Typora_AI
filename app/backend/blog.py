"""博客园 MetaWeblog 上传。配置沿用 pycnblog，凭据只在本地后端读取。"""
from __future__ import annotations

import html
import mimetypes
import re
import secrets
import ssl
import sys
import threading
import time
from pathlib import Path
from urllib.parse import unquote, urlsplit
from xmlrpc import client

import yaml

from . import core


class BlogError(ValueError):
    pass


def config_path():
    base = Path(sys.executable).resolve().parent if getattr(sys, 'frozen', False) else core.resource_dir()
    for parent in (base, base.parent, base.parent.parent, core.data_dir()):
        candidate = parent / 'pycnblog-master' / 'config.yaml'
        if candidate.is_file():
            return candidate
    raise BlogError('未找到博客配置。请把 pycnblog-master 文件夹放在程序旁，或放在 Typora_AI 项目旁。')


def load_config():
    try:
        cfg = yaml.safe_load(config_path().read_text(encoding='utf-8-sig'))
    except (OSError, UnicodeError, yaml.YAMLError):
        raise BlogError('无法读取 pycnblog-master/config.yaml，请检查文件权限和 YAML 格式。') from None
    if not isinstance(cfg, dict) or not all(cfg.get(k) for k in ('blog_url','blog_id','username','password')):
        raise BlogError('请在 config.yaml 填写博客地址、博客 ID、用户名和访问令牌。')
    cfg['blog_url'] = str(cfg['blog_url']).strip()
    url = urlsplit(cfg['blog_url'])
    if url.scheme != 'https' or url.hostname != 'rpc.cnblogs.com' or not url.path.startswith('/metaweblog/'):
        raise BlogError('请使用博客园提供的 HTTPS MetaWeblog 地址。')
    categories = cfg.get('categories') or []
    if isinstance(categories, str):
        categories = categories.split(',')
    cfg['categories'] = [str(s).strip() for s in categories if str(s).strip() and s != '[Markdown]']
    cfg['publish'] = cfg.get('publish') is True
    return cfg


class Transport(client.SafeTransport):
    def make_connection(self, host):
        conn = super().make_connection(host)
        conn.timeout = 30
        return conn

    def request(self, host, handler, request_body, verbose=False):
        # 写请求断线时不能自动重发，避免重复创建文章。
        return self.single_request(host, handler, request_body, verbose)


def connect(cfg):
    return client.ServerProxy(cfg['blog_url'], transport=Transport(), allow_none=True)


# 保留代码示例与网络图片，仅改写图片标签里的路径。
IMAGE = re.compile(
    r'(?P<skip>^ {0,3}(?P<fence>\x60{3,}|~{3,})[^\n]*\n.*?(?:^ {0,3}(?P=fence)[ \t]*\r?$|\Z)'
    r'|(?P<ticks>\x60+)[^\n]*?(?P=ticks)|<!--.*?-->)|'
    r'!\[(?:\\.|[^\]\n])*\]\(\s*(?:<(?P<angle>[^>\n]+)>|(?P<md>(?:[^()\n]|\([^()\n]*\))+?))'
    r"""(?:[ \t]+["'][^"'\n]*["'])?[ \t]*\)|<img\b[^>]*?\ssrc\s*=\s*["'](?P<tag>[^"']+)["'][^>]*>""",
    re.I | re.M | re.S)


def local_images(doc, content):
    files = {}
    for m in IMAGE.finditer(content):
        if m['skip']:
            continue
        key = 'tag' if m['tag'] else 'angle' if m['angle'] else 'md'
        src = html.unescape(m[key].strip())
        if re.match(r'^(?:https?|ftp|data|blob):', src, re.I) or src.startswith('//'):
            continue
        raw = unquote(re.split('[?#]', src, maxsplit=1)[0])
        raw = re.sub(r'^file:///', '', raw, flags=re.I)
        if raw.startswith('/fs/'):
            raw = raw[4:]
        if raw.replace('\\','/').startswith('//'):
            raise BlogError('请先将共享目录中的图片复制到文档图片目录。')
        path = (doc.parent / raw).resolve()
        if path.suffix.lower() not in core.IMAGE_EXTS or not path.is_file():
            raise BlogError('找不到本地图片或格式不支持，请先检查图片资源：' + src[:150])
        files.setdefault(path, []).append((m, key))
    return files


def render_images(content, files, urls, fmt):
    edits = []
    for path, refs in files.items():
        for match, key in refs:
            src = urls[path]
            tag = match[0][:match.start(key)-match.start()] + src + match[0][match.end(key)-match.start():]
            if fmt == 'typora':
                zoom = re.search(r'zoom:\s*([\d.]+)%', tag)
                if zoom:
                    tag = f'<center><img src="{src}" style="width:{zoom[1]}%;" /></center>'
            elif fmt:
                tag = fmt.format(src)
            edits.append((match.start(), match.end(), tag))
    out, pos = [], 0
    for start, end, tag in sorted(edits):
        out.extend([content[pos:start], tag])
        pos = end
    return ''.join(out) + content[pos:]


class BlogUploader:
    """一次预览对应一份文档快照。确认时不再依赖当前标签或重新读取配置。"""
    def __init__(self):
        self.lock = threading.Lock()
        self.pending = None

    def run(self, action, data):
        if not self.lock.acquire(blocking=False):
            raise BlogError('博客上传正在进行，请稍候。')
        try:
            if action == 'prepare':
                self.pending = None
                return self.prepare(data)
            if not self.pending or not secrets.compare_digest(self.pending['ticket'], str(data.get('ticket',''))):
                raise BlogError('上传预览已失效，请重新点击上传博客。')
            plan, self.pending = self.pending, None
            if action == 'cancel':
                return {}
            if action != 'send' or time.monotonic() > plan['expires']:
                raise BlogError('上传预览已过期，请重新确认。')
            return self.send(plan, data.get('publish') is True)
        except BlogError:
            raise
        except client.Fault as e:
            if 'published post can not be saved as draft' in e.faultString.lower():
                raise BlogError('同名文章已经公开，无法存为草稿。如需修改，请重新上传并选择公开更新。') from None
            raise BlogError('博客园拒绝了请求，请检查访问令牌、MetaWeblog 权限和文章内容。') from None
        except ssl.SSLError:
            raise BlogError('无法验证博客园的安全连接，请检查网络和系统时间。') from None
        except (OSError, client.Error):
            raise BlogError('博客园连接失败或超时。若正在上传，请先到后台核对结果再重试。') from None
        except Exception:
            raise BlogError('博客处理失败，请检查配置、图片格式和博客园后台。') from None
        finally:
            self.lock.release()

    def prepare(self, data):
        doc = Path(data['path'])
        content = data['content']
        if not doc.is_absolute() or not doc.is_file() or not content.strip():
            raise BlogError('请先保存有内容的文档。')
        cfg = load_config()
        files = local_images(doc, content)
        auth = (str(cfg['username']), str(cfg['password']))
        with connect(cfg) as server:
            api = server.metaWeblog
            recent = api.getRecentPosts(str(cfg['blog_id']), *auth, 99)
            matches = [p for p in recent if html.unescape(p['title']) == doc.stem]
            if len(matches) > 1:
                raise BlogError('最近 99 篇中有多篇同名文章，请先在博客园区分标题。')
            old = matches[0] if matches else None
            if old:
                detail = api.getPost(old['postid'], *auth)
                for k in ('mt_keywords', 'mt_excerpt', 'categories', 'post_status'):
                    if k in detail:
                        old[k] = detail[k]
        ticket = secrets.token_hex(24)
        self.pending = dict(ticket=ticket, expires=time.monotonic()+600,
                            doc=doc, content=content, cfg=cfg, files=files, old=old, auth=auth)
        return dict(ticket=ticket, title=doc.stem, blog=str(cfg['blog_id']), publish=cfg['publish'],
                    images=[str(p) for p in files], update=bool(old),
                    published=bool(old and old.get('post_status') in ('publish', 'published')),
                    categories=(old or {}).get('categories',cfg['categories']))

    def send(self, plan, publish):
        cfg, files, old = plan['cfg'], plan['files'], plan['old']
        doc, auth = plan['doc'], plan['auth']
        if old and old.get('post_status') in ('publish','published') and not publish:
            raise BlogError('已公开的文章无法保存为草稿。')
        urls = {}
        with connect(cfg) as server:
            api = server.metaWeblog
            for path in files:
                media = dict(bits=client.Binary(path.read_bytes()), name=path.name,
                             type=mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
                url = api.newMediaObject(str(cfg['blog_id']), *auth, media)['url']
                if not url.startswith(('https://','http://')):
                    raise BlogError('博客园没有返回有效图片地址，文章未提交。')
                urls[path] = url
            body = render_images(plan['content'], files, urls, cfg.get('img_format'))
            if old:
                post = dict(old, description=body)
                if not api.editPost(old['postid'], *auth, post, publish):
                    raise BlogError('博客园未确认更新，请到后台检查。')
            else:
                post = dict(title=doc.stem, description=body, categories=['[Markdown]', *cfg['categories']])
                if not api.newPost(str(cfg['blog_id']), *auth, post, publish):
                    raise BlogError('博客园未确认新建，请到后台检查。')
        warning = ''
        if files and cfg.get('gen_network_file') is True:
            try:
                with doc.with_name(doc.stem+'_network'+doc.suffix).open('x',encoding='utf-8') as f:
                    f.write(body)
            except OSError:
                warning = '网络副本已存在或不可写，未覆盖本地文件。'
        return dict(published=publish, updated=bool(old), warning=warning)
