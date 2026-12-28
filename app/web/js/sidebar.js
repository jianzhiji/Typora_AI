// 侧边栏：文件树 + 大纲
import { apiGet, apiPost } from './api.js';
import { icon, toast, confirmDialog, promptDialog, showContextMenu } from './ui.js';

export class FileTree {
  constructor(container, handlers = {}) {
    this.el = container;
    this.h = handlers;
    this.root = '';
    this.expanded = new Set();
    this.cache = new Map();
    this.loading = new Map();
    this.activePath = '';
    this.pinned = [];
  }

  setPinned(list) {
    this.pinned = Array.isArray(list) ? list.filter(Boolean).slice() : [];
    if (this.root) this.render();
  }

  togglePin(path) {
    if (!path) return;
    const list = this.pinned.slice();
    const i = list.indexOf(path);
    if (i >= 0) {
      list.splice(i, 1);
      toast('已取消置顶', 1200);
    } else {
      if (list.length >= 20) {
        toast('置顶数量已达上限（20 个）');
        return;
      }
      list.unshift(path);
      toast('已置顶：' + (path.split(/[\\/]/).filter(Boolean).pop() || path), 1200);
    }
    this.pinned = list;
    this.h.onPinnedChange && this.h.onPinnedChange(list);
    this.render();
  }

  setRoot(root) {
    this.root = root || '';
    this.expanded.clear();
    this.cache.clear();
    this.loading.clear();
    if (this.root) {
      this.expanded.add(this.root);
      this.loadDir(this.root);
    } else this.render();
  }

  setActive(path) {
    if (this.activePath === (path || '')) return;
    this.el.querySelectorAll('.tree-row.active').forEach((row) => row.classList.remove('active'));
    this.activePath = path || '';
    if (!this.activePath) return;
    const selector = `.tree-row[data-path="${CSS.escape(this.activePath)}"]`;
    this.el.querySelectorAll(selector).forEach((row) => row.classList.add('active'));
  }

  refresh() {
    if (!this.root) return;
    for (const path of this.expanded) this.refreshDir(path);
  }

  refreshDir(dir) {
    this.loading.delete(dir);
    return this.loadDir(dir,true);
  }

  async expandTo(filePath) {
    if (!this.root || !filePath) return;
    const norm = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    const rootN = norm(this.root);
    const fileN = norm(filePath);
    if (!fileN.startsWith(rootN + '/')) return;
    const rest = String(filePath).replace(/\\/g, '/').slice(rootN.length + 1);
    const parts = rest.split('/');
    let cur = this.root;
    let needsRender = false;
    this.setActive(filePath);
    const sep = this.root.includes('\\') ? '\\' : '/';
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur.replace(/[\\/]+$/, '') + sep + parts[i];
      if (!this.expanded.has(cur)) {
        this.expanded.add(cur);
        needsRender = true;
      }
      if (!this.cache.has(cur)) {
        await this.loadDir(cur);
        needsRender = false;
      }
    }
    if (needsRender) this.render();
  }

  scheduleRender() {
    if (this.renderFrame) return;
    this.renderFrame = requestAnimationFrame(()=>{
      this.renderFrame = null;
      this.render();
    });
  }

  async loadDir(path, refresh = false) {
    if ((!refresh && this.cache.has(path)) || this.loading.has(path)) return;
    const request = Symbol();
    this.loading.set(path,request);
    // 刷新期间保留旧节点，合并同一帧内多个目录的返回结果。
    if (!this.cache.has(path)) this.scheduleRender();
    try {
      const data = await apiGet('/api/tree', { path });
      if (this.loading.get(path)!==request) return;
      this.cache.set(path, data.children || []);
    } catch (e) {
      if (this.loading.get(path)===request) toast('读取目录失败：' + e.message);
    } finally {
      if (this.loading.get(path)===request) {
        this.loading.delete(path);
        this.scheduleRender();
      }
    }
  }

  render() {
    const scrollTop = this.el.scrollTop;
    if (!this.root) {
      this.el.innerHTML = `<div class="sidebar-empty">尚未打开文件夹<br><button class="btn" id="tree-open-folder">打开文件夹</button><div style="margin-top:10px;font-size:12px;opacity:.8">也可以直接 Ctrl+O 打开单个文件</div></div>`;
      const btn = this.el.querySelector('#tree-open-folder');
      if (btn) btn.onclick = () => this.h.onOpenFolder && this.h.onOpenFolder();
      return;
    }
    const parts = this.root.split(/[\\/]/).filter(Boolean);
    const rootName = parts[parts.length - 1] || this.root;
    this.el.innerHTML = '';
    const title = document.createElement('div');
    title.className = 'tree-root-title';
    title.innerHTML = `${icon('folder-open')}<span class="root-name"></span>
      <span class="root-actions">
        <button class="icon-btn sm" data-act="new-file" title="新建文件">${icon('file-plus')}</button>
        <button class="icon-btn sm" data-act="new-dir" title="新建文件夹">${icon('folder-plus')}</button>
        <button class="icon-btn sm" data-act="refresh" title="刷新">${icon('refresh')}</button>
      </span>`;
    title.querySelector('.root-name').textContent = rootName;
    title.querySelector('.root-name').title = this.root;
    title.querySelector('[data-act="new-file"]').onclick = () => this.createEntry(this.root, false);
    title.querySelector('[data-act="new-dir"]').onclick = () => this.createEntry(this.root, true);
    title.querySelector('[data-act="refresh"]').onclick = () => this.refresh();
    this.el.appendChild(title);

    const body = document.createElement('div');
    body.className = 'tree-body';
    this.renderPinned(body);
    this.renderChildren(body, this.root, 0);
    this.el.appendChild(body);
    this.el.scrollTop = scrollTop;
  }

  renderPinned(container) {
    const list = this.pinned || [];
    if (!list.length) return;
    const head = document.createElement('div');
    head.className = 'tree-pin-title';
    head.textContent = '置顶';
    container.appendChild(head);
    for (const p of list) {
      const row = document.createElement('div');
      row.className = 'tree-row pinned' + (p === this.activePath ? ' active' : '');
      row.dataset.path = p;
      row.title = p;
      const spacer = document.createElement('span');
      spacer.className = 'twisty';
      row.appendChild(spacer);
      const ic = document.createElement('span');
      ic.innerHTML = icon('pin', 'tree-ic pin-ic');
      row.appendChild(ic.firstChild);
      const name = document.createElement('span');
      name.className = 'tree-name';
      name.textContent = p.split(/[\\/]/).filter(Boolean).pop() || p;
      row.appendChild(name);
      const unpin = document.createElement('button');
      unpin.className = 'tree-more';
      unpin.innerHTML = icon('x');
      unpin.title = '取消置顶';
      unpin.addEventListener('click', (e) => {
        e.stopPropagation();
        this.togglePin(p);
      });
      row.appendChild(unpin);
      row.addEventListener('click', () => this.h.onOpenFile && this.h.onOpenFile(p));
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.showPinnedMenu(e.clientX, e.clientY, p);
      });
      container.appendChild(row);
    }
    const sep = document.createElement('div');
    sep.className = 'tree-sep';
    container.appendChild(sep);
  }

  showPinnedMenu(x, y, p) {
    showContextMenu(x, y, [
      { label: '打开', action: () => this.h.onOpenFile && this.h.onOpenFile(p) },
      { label: '取消置顶', action: () => this.togglePin(p) },
      { type: 'sep' },
      { label: '复制路径', action: () => this.h.onCopyPath && this.h.onCopyPath(p) },
      { label: '在资源管理器中显示', action: () => this.h.onReveal && this.h.onReveal(p) },
    ]);
  }

  renderChildren(container, dirPath, depth) {
    const children = this.cache.get(dirPath);
    if (!children) {
      if (this.loading.has(dirPath)) {
        const ld = document.createElement('div');
        ld.className = 'tree-loading';
        ld.textContent = '加载中…';
        container.appendChild(ld);
      }
      return;
    }
    if (!children.length) {
      const empty = document.createElement('div');
      empty.className = 'tree-loading';
      empty.textContent = '（空）';
      container.appendChild(empty);
      return;
    }
    for (const node of children) {
      const row = document.createElement('div');
      row.className = 'tree-row' + (node.isDir ? ' dir' : '');
      row.dataset.path = node.path;
      if (node.isDir && this.expanded.has(node.path)) row.classList.add('expanded');
      if (!node.isDir && node.path === this.activePath) row.classList.add('active');
      row.title = node.path;

      if (node.isDir) {
        const tw = document.createElement('span');
        tw.className = 'twisty';
        tw.innerHTML = icon('chevron-right');
        row.appendChild(tw);
        const ic = document.createElement('span');
        ic.innerHTML = icon('folder', 'tree-ic');
        row.appendChild(ic.firstChild);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'twisty';
        row.appendChild(spacer);
        const ic = document.createElement('span');
        ic.innerHTML = icon('file', 'tree-ic');
        row.appendChild(ic.firstChild);
      }

      const name = document.createElement('span');
      name.className = 'tree-name';
      name.textContent = node.name;
      row.appendChild(name);

      if (!node.isDir && this.pinned.includes(node.path)) {
        const mark = document.createElement('span');
        mark.className = 'pin-mark';
        mark.title = '已置顶';
        mark.innerHTML = icon('pin');
        row.appendChild(mark);
      }

      const more = document.createElement('button');
      more.className = 'tree-more';
      more.innerHTML = icon('more');
      more.title = '更多操作';
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        const r = more.getBoundingClientRect();
        this.showNodeMenu(r.left, r.bottom + 2, node);
      });
      row.appendChild(more);

      row.addEventListener('click', () => {
        if (node.isDir) {
          if (this.expanded.has(node.path)) this.expanded.delete(node.path);
          else {
            this.expanded.add(node.path);
            if (!this.cache.has(node.path) && !this.loading.has(node.path)) {
              this.loadDir(node.path);
              return;
            }
          }
          this.render();
        } else {
          this.h.onOpenFile && this.h.onOpenFile(node.path);
        }
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.showNodeMenu(e.clientX, e.clientY, node);
      });
      container.appendChild(row);

      if (node.isDir && this.expanded.has(node.path)) {
        const sub = document.createElement('div');
        sub.className = 'tree-children';
        this.renderChildren(sub, node.path, depth + 1);
        container.appendChild(sub);
      }
    }
  }

  showNodeMenu(x, y, node) {
    const dir = node.isDir ? node.path : this.parentOf(node.path);
    const items = [];
    if (!node.isDir) {
      const isPinned = this.pinned.includes(node.path);
      items.push({ label: isPinned ? '取消置顶' : '置顶到顶部', action: () => this.togglePin(node.path) });
      items.push({ type: 'sep' });
    }
    if (node.isDir) {
      items.push(
        { label: '新建文件', action: () => this.createEntry(node.path, false) },
        { label: '新建文件夹', action: () => this.createEntry(node.path, true) },
        { type: 'sep' }
      );
    }
    items.push(
      { label: '重命名', action: () => this.renameEntry(node) },
      { label: '删除', action: () => this.deleteEntry(node) },
      { type: 'sep' },
      { label: '在资源管理器中显示', action: () => this.h.onReveal && this.h.onReveal(node.path) },
      { label: '刷新', action: () => (node.isDir ? this.refreshDir(node.path) : this.refreshDir(dir)) }
    );
    showContextMenu(x, y, items);
  }

  parentOf(path) {
    const i = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
    return i > 0 ? path.slice(0, i) : path;
  }

  async createEntry(dir, isDir) {
    const name = await promptDialog({
      title: isDir ? '新建文件夹' : '新建文件',
      label: isDir ? '文件夹名称' : '文件名（可省略 .md 扩展名）',
      value: isDir ? '' : '未命名.md',
      confirmText: '创建',
      selectStem: !isDir,
    });
    if (!name) return;
    try {
      const res = await apiPost('/api/create', { dir, name, isDir });
      this.expanded.add(dir);
      this.refreshDir(dir);
      if (!isDir) {
        this.h.onFileCreated && this.h.onFileCreated(res.path);
      }
    } catch (e) {
      toast(e.message || '创建失败');
    }
  }

  async renameEntry(node) {
    const newName = await promptDialog({
      title: '重命名',
      label: '新名称',
      value: node.name,
      confirmText: '重命名',
      selectStem: !node.isDir,
    });
    if (!newName || newName === node.name) return;
    try {
      if (this.h.beforeRename && !await this.h.beforeRename(node.path)) return;
      const res = await apiPost('/api/rename', { path: node.path, newName });
      const parent = this.parentOf(node.path);
      this.refreshDir(parent);
      await this.h.onFileRenamed?.(node.path, res.path, node.isDir);
    } catch (e) {
      toast(e.message || '重命名失败');
    }
  }

  async deleteEntry(node) {
    const ok = await confirmDialog({
      title: '删除确认',
      message: `确定要删除${node.isDir ? '文件夹' : '文件'} <b>${escapeHtml(node.name)}</b> 吗？<br>此操作不可恢复。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiPost('/api/delete', { path: node.path });
      this.refreshDir(this.parentOf(node.path));
      this.h.onFileDeleted && this.h.onFileDeleted(node.path, node.isDir);
    } catch (e) {
      toast(e.message || '删除失败');
    }
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------------------------ 全局搜索 ------------------------------ */
export class SearchPanel {
  constructor(container, handlers = {}) {
    this.el = container;
    this.h = handlers;
    this.root = '';
    this.options = { caseSensitive: false, regex: false };
    this.seq = 0;
    this.timer = 0;
    this.results = [];
    this.build();
  }

  build() {
    this.el.innerHTML = `
      <div class="search-head">
        <div class="search-input-wrap">
          <input class="search-input" type="text" placeholder="在文件夹中搜索…" spellcheck="false" autocomplete="off">
          <span class="search-opts">
            <button type="button" class="find-opt" data-opt="case" title="区分大小写">Aa</button>
            <button type="button" class="find-opt" data-opt="regex" title="正则表达式">.*</button>
          </span>
        </div>
      </div>
      <div class="search-status"></div>
      <div class="search-results"></div>`;
    this.input = this.el.querySelector('.search-input');
    this.status = this.el.querySelector('.search-status');
    this.list = this.el.querySelector('.search-results');
    this.caseBtn = this.el.querySelector('[data-opt="case"]');
    this.regexBtn = this.el.querySelector('[data-opt="regex"]');

    this.input.addEventListener('input', () => this.schedule());
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = this.list.querySelector('.search-hit');
        if (first) first.click();
      } else if (e.key === 'Escape') {
        this.input.blur();
      }
    });
    this.caseBtn.addEventListener('click', () => {
      this.options.caseSensitive = !this.options.caseSensitive;
      this.syncOptions();
      if (this.input.value.trim()) this.run();
    });
    this.regexBtn.addEventListener('click', () => {
      this.options.regex = !this.options.regex;
      this.syncOptions();
      if (this.input.value.trim()) this.run();
    });
    this.syncOptions();
  }

  syncOptions() {
    this.caseBtn.classList.toggle('active', this.options.caseSensitive);
    this.regexBtn.classList.toggle('active', this.options.regex);
  }

  setRoot(root) {
    const next = root || '';
    if (next === this.root) return;
    this.seq++;
    this.root = next;
    this.results = [];
    this.list.innerHTML = '';
    this.setStatus(this.root ? '输入关键词开始搜索' : '请先打开文件夹');
  }

  focus() {
    if (!this.root) this.setStatus('请先打开文件夹');
    this.input.focus();
    this.input.select();
  }

  setStatus(text, isError = false) {
    this.status.textContent = text || '';
    this.status.classList.toggle('error', !!isError);
  }

  schedule() {
    this.seq++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), 220);
  }

  async run() {
    const q = this.input.value.trim();
    if (!this.root) {
      this.setStatus('请先打开文件夹');
      return;
    }
    if (!q) {
      this.results = [];
      this.list.innerHTML = '';
      this.setStatus('输入关键词开始搜索');
      return;
    }
    const seq = ++this.seq;
    this.setStatus('正在搜索…');
    try {
      const res = await apiGet('/api/search', {
        path: this.root,
        q,
        case: this.options.caseSensitive ? 1 : 0,
        regex: this.options.regex ? 1 : 0,
        limit: 300,
      });
      if (seq !== this.seq) return;
      this.results = res.results || [];
      this.render(q);
      const total = this.results.length;
      this.setStatus(
        total
          ? `共 ${total} 个结果${res.truncated ? '（仅显示前 300 条）' : ''}`
          : '无匹配'+(res.truncated?'（已达扫描上限）':''),
        !total
      );
      if (res.totalFiles > res.files && !res.truncated) this.status.textContent += ' · 跳过 '+(res.totalFiles-res.files)+' 个大文件或不可读文件';
    } catch (e) {
      if (seq !== this.seq) return;
      this.results = [];
      this.list.innerHTML = '';
      this.setStatus(e.message || '搜索失败', true);
    }
  }

  render(query) {
    this.list.innerHTML = '';
    if (!this.results.length) return;
    const groups = new Map();
    for (const r of this.results) {
      let group = groups.get(r.path);
      if (!group) {
        group = { path: r.path, name: r.name, dir: r.rel.split('/').slice(0, -1).join('/'), items: [] };
        groups.set(r.path, group);
      }
      group.items.push(r);
    }
    for (const g of groups.values()) {
      const file = document.createElement('div');
      file.className = 'search-file';
      file.title = g.path;
      file.innerHTML = `${icon('file', 'search-file-ic')}<span class="search-file-name"></span><span class="search-file-dir"></span><span class="search-file-count">${g.items.length}</span>`;
      file.querySelector('.search-file-name').textContent = g.name;
      file.querySelector('.search-file-dir').textContent = g.dir;
      this.list.appendChild(file);
      for (const r of g.items) {
        const hit = document.createElement('button');
        hit.type = 'button';
        hit.className = 'search-hit';
        hit.title = `${g.path}:${r.line}`;
        const line = document.createElement('span');
        line.className = 'search-hit-line';
        line.textContent = String(r.line);
        const text = document.createElement('span');
        text.className = 'search-hit-text';
        text.innerHTML = highlightSnippet(r.text || '', r.match || '');
        hit.append(line, text);
        hit.addEventListener('click', () => {
          this.h.onOpenResult && this.h.onOpenResult(r.path, r.line, r.match || query, { ...this.options, regex:false, column:r.column });
        });
        this.list.appendChild(hit);
      }
    }
  }
}

function highlightSnippet(text, match) {
  const src = String(text || '');
  const needle = String(match || '');
  if (!needle) return escapeHtml(src);
  const idx = src.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return escapeHtml(src);
  return (
    escapeHtml(src.slice(0, idx)) +
    '<mark>' + escapeHtml(src.slice(idx, idx + needle.length)) + '</mark>' +
    escapeHtml(src.slice(idx + needle.length))
  );
}

/* ------------------------------ 快速打开 ------------------------------ */
export class QuickOpen {
  constructor(handlers = {}) {
    this.h = handlers;
    this.rootEl = document.getElementById('palette-root');
    this.files = [];
    this.cacheRoot = '';
    this.cacheTime = 0;
    this.index = 0;
    this.items = [];
    this.loading = false;
    this.build();
  }

  build() {
    this.rootEl.innerHTML = `
      <div class="palette-backdrop"></div>
      <div class="palette" role="dialog" aria-label="快速打开">
        <div class="palette-input-row">
          ${icon('search', 'palette-ic')}
          <input class="palette-input" type="text" placeholder="输入文件名或路径…" spellcheck="false" autocomplete="off">
        </div>
        <div class="palette-list"></div>
        <div class="palette-foot"><span>↑↓ 选择 · Enter 打开 · Esc 关闭</span><span class="palette-count"></span></div>
      </div>`;
    this.input = this.rootEl.querySelector('.palette-input');
    this.listEl = this.rootEl.querySelector('.palette-list');
    this.countEl = this.rootEl.querySelector('.palette-count');
    this.rootEl.querySelector('.palette-backdrop').addEventListener('mousedown', () => this.close());
    this.input.addEventListener('input', () => {
      this.index = 0;
      this.render();
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.move(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.move(-1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        this.activate();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });
  }

  async open() {
    this.rootEl.classList.remove('hidden');
    this.rootEl.classList.add('open');
    this.input.value = '';
    this.index = 0;
    this.items = [];
    this.listEl.innerHTML = '<div class="palette-empty">正在读取文件…</div>';
    this.input.focus();
    await this.loadFiles();
    this.render();
  }

  close() {
    this.rootEl.classList.add('hidden');
    this.rootEl.classList.remove('open');
  }

  isOpen() {
    return !this.rootEl.classList.contains('hidden');
  }

  async loadFiles() {
    const root = this.h.getRoot ? this.h.getRoot() : '';
    if (root && this.cacheRoot === root && Date.now() - this.cacheTime < 30000) return;
    this.loading = true;
    try {
      if (root) {
        const res = await apiGet('/api/files', { path: root, limit: 8000 });
        this.files = res.files || [];
        this.cacheRoot = root;
        this.cacheTime = Date.now();
      } else {
        const recent = (this.h.getRecent ? this.h.getRecent() : []).slice(0, 40);
        this.files = recent.map((p) => ({ path: p, name: p.split(/[\\/]/).pop() || p, rel: p, mtime: 0 }));
        this.cacheRoot = '';
        this.cacheTime = Date.now();
      }
    } catch (e) {
      this.files = [];
    } finally {
      this.loading = false;
    }
  }

  filtered() {
    const q = this.input.value.trim().toLowerCase();
    if (!q) {
      const list = this.files.slice();
      if (this.cacheRoot) list.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
      return list.slice(0, 80);
    }
    const terms = q.split(/\s+/).filter(Boolean);
    const scored = [];
    for (const f of this.files) {
      const name = f.name.toLowerCase();
      const rel = f.rel.toLowerCase();
      if (!terms.every((t) => rel.includes(t))) continue;
      let score = 0;
      if (name === q) score += 120;
      else if (name.startsWith(q)) score += 80;
      else if (name.includes(q)) score += 50;
      else if (rel.includes(q)) score += 20;
      score -= Math.min(12, rel.split('/').length);
      scored.push({ f, score });
    }
    scored.sort((a, b) => b.score - a.score || a.f.rel.localeCompare(b.f.rel));
    return scored.slice(0, 80).map((x) => x.f);
  }

  render() {
    this.items = this.filtered();
    this.countEl.textContent = `${this.items.length} / ${this.files.length}`;
    this.listEl.innerHTML = '';
    if (!this.items.length) {
      this.listEl.innerHTML = `<div class="palette-empty">${this.loading ? '正在读取文件…' : '没有匹配的文件'}</div>`;
      return;
    }
    if (this.index >= this.items.length) this.index = this.items.length - 1;
    this.items.forEach((f, i) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'palette-item' + (i === this.index ? ' active' : '');
      item.dataset.index = String(i);
      const slash = f.rel.lastIndexOf('/');
      const dir = slash >= 0 ? f.rel.slice(0, slash) : '';
      item.innerHTML = `${icon('file', 'palette-file-ic')}<span class="palette-name"></span><span class="palette-dir"></span>`;
      item.querySelector('.palette-name').textContent = f.name;
      item.querySelector('.palette-dir').textContent = dir;
      item.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.index = i;
        this.activate();
      });
      item.addEventListener('mouseenter', () => {
        if (this.index === i) return;
        this.index = i;
        this.syncActive();
      });
      this.listEl.appendChild(item);
    });
    this.syncActive(true);
  }

  syncActive(scroll = false) {
    const nodes = this.listEl.querySelectorAll('.palette-item');
    nodes.forEach((n, i) => n.classList.toggle('active', i === this.index));
    if (scroll) nodes[this.index]?.scrollIntoView({ block: 'nearest' });
  }

  move(delta) {
    if (!this.items.length) return;
    this.index = (this.index + delta + this.items.length) % this.items.length;
    this.syncActive(true);
  }

  activate() {
    const file = this.items[this.index];
    if (!file) return;
    this.close();
    this.h.onOpen && this.h.onOpen(file.path);
  }
}

/* ------------------------------ 大纲 ------------------------------ */
export class OutlineView {
  constructor(container, onSelect, action) {
    this.el = container;
    this.onSelect = onSelect;
    this.action = action;
    this.items = [];
    this.activeIndex = -1;
    this.closed = new Set();
    container.innerHTML = '<div class="outline-tools"><input class="field-input" placeholder="搜索标题…" aria-label="搜索标题"><div><button>展开</button><button>折叠</button><button>生成目录</button></div></div><div class="outline-list"></div>';
    this.input = container.querySelector('input');
    this.list = container.lastChild;
    this.input.oninput = () => this.render();
    const [expand,collapse,toc] = container.querySelectorAll('button');
    expand.onclick = () => { this.closed.clear(); this.render(); };
    collapse.onclick = () => { this.closed = new Set(this.items.map((_,i)=>i)); this.render(); };
    toc.onclick = () => action('toc');
    this.input.onkeydown = e => {
      if (e.key === 'Enter') this.list.querySelector('.outline-item')?.click();
      if (e.key === 'Escape') {this.input.value=''; this.render();}
    };
  }

  setItems(items, id) {
    const same = this.id === id && this.items.length === items.length &&
      items.every((it,i)=>it.level === this.items[i].level && it.text === this.items[i].text);
    if (this.id !== id) {
      this.id = id;
      this.closed.clear();
      this.input.value = '';
      this.activeIndex = -1;
    }
    items.forEach((item,index)=>{item.index=index;});
    this.visibleItems = null;
    this.items = items;
    if (!same) this.render();
  }

  setActive(index) {
    if (index === this.activeIndex) return;
    this.activeIndex = index;
    this.list.querySelector('.active')?.classList.remove('active');
    const row = this.rows?.get(index);
    if (!row) return;
    row.classList.add('active');
    if (!this.input.matches(':focus') && !this.el.matches(':hover')) {
      const y = row.getBoundingClientRect().top - this.el.getBoundingClientRect().top;
      if (y < 78 || y > this.el.clientHeight-30) this.el.scrollTop += y - this.el.clientHeight/2;
    }
  }

  render() {
    this.list.replaceChildren();
    this.rows = new Map();
    const q = this.input.value.trim().toLowerCase();
    let hidden = 7;
    this.items.forEach((it,i)=>{
      if (q ? !it.text.toLowerCase().includes(q) : it.level > hidden) return;
      const nested = this.items[i+1]?.level > it.level;
      hidden = nested && this.closed.has(i) ? it.level : 7;
      const row = document.createElement('div');
      row.className = 'outline-row';
      row.style.paddingLeft = ((it.level-1)*12)+'px';
      const arrow = document.createElement('button');
      arrow.textContent = nested && !q ? (this.closed.has(i)?'▸':'▾') : '';
      arrow.disabled = !arrow.textContent;
      arrow.title = '折叠或展开子标题';
      arrow.onclick = () => {
        if (this.closed.has(i)) this.closed.delete(i); else this.closed.add(i);
        this.render();
      };
      const btn = document.createElement('button');
      btn.className = 'outline-item'+(i===this.activeIndex?' active':'');
      btn.dataset.level = String(it.level);
      btn.textContent = btn.title = it.text;
      btn.onclick = () => {this.setActive(i); this.onSelect(this.items[i],i);};
      btn.oncontextmenu = e=>{
        e.preventDefault(); e.stopPropagation();
        showContextMenu(e.clientX,e.clientY,[
          {label:'折叠 / 展开正文',action:()=>this.action('fold',i)},
          {type:'sep'},
          ...[1,2,3,4,5,6].map(level=>({label:level+' 级标题',type:'check',checked:level===it.level,
            action:()=>this.action('level',i,level)}))
        ]);
      };
      row.draggable = !q;
      row.ondragstart = e=>e.dataTransfer.setData('application/x-section',String(i));
      row.ondragover = e=>{
        if (!e.dataTransfer.types.includes('application/x-section')) return;
        e.preventDefault();
        row.classList.toggle('before',i<this.dragIndex);
        row.classList.add('drop');
      };
      row.addEventListener('dragstart',()=>this.dragIndex=i);
      row.ondragleave = ()=>row.classList.remove('drop');
      row.ondrop = e=>{
        e.preventDefault();
        row.classList.remove('drop');
        const source = e.dataTransfer.getData('application/x-section');
        if (source !== '') { this.closed.clear(); this.action('move',Number(source),i); }
      };
      this.rows.set(i,btn);
      row.append(arrow,btn);
      this.list.append(row);
    });
    if (!this.rows.size) this.list.innerHTML = '<div class="sidebar-empty">'+(q?'没有匹配标题':'当前文档没有标题')+'</div>';
  }
}
