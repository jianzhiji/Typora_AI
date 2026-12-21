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
    this.loading = new Set();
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
    this.cache.clear();
    this.loading.clear();
    this.loadDir(this.root);
  }

  refreshDir(dir) {
    this.cache.delete(dir);
    this.loading.delete(dir);
    this.loadDir(dir);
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

  async loadDir(path) {
    if (this.cache.has(path) || this.loading.has(path)) return;
    this.loading.add(path);
    this.render();
    try {
      const data = await apiGet('/api/tree', { path });
      this.cache.set(path, data.children || []);
    } catch (e) {
      toast('读取目录失败：' + e.message);
    } finally {
      this.loading.delete(path);
      this.render();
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
      const res = await apiPost('/api/rename', { path: node.path, newName });
      const parent = this.parentOf(node.path);
      this.refreshDir(parent);
      this.h.onFileRenamed && this.h.onFileRenamed(node.path, res.path, node.isDir);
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

/* ------------------------------ 大纲 ------------------------------ */
export class OutlineView {
  constructor(container, onSelect) {
    this.el = container;
    this.onSelect = onSelect;
    this.items = [];
    this.activeIndex = -1;
  }

  setItems(items) {
    // 即使标题文字不变，编辑器也可能已替换节点或移动源码行。
    const same = this.items.length === items.length && items.every((it, i) =>
      it.level === this.items[i].level && it.text === this.items[i].text);
    this.items = items;
    if (same && this.el.firstElementChild) return;
    this.activeIndex = -1;
    this.render();
  }

  setActive(index) {
    if (index === this.activeIndex) return;
    const rows = this.el.firstElementChild.children;
    rows[this.activeIndex]?.classList.remove('active');
    rows[index]?.classList.add('active');
    this.activeIndex = index;
  }

  render() {
    if (!this.items.length) {
      this.el.innerHTML = `<div class="sidebar-empty">当前文档没有标题<br><span style="font-size:12px;opacity:.8">使用 # 一级标题、## 二级标题…</span></div>`;
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'outline-list';
    this.items.forEach((it, i) => {
      const btn = document.createElement('button');
      btn.className = 'outline-item';
      btn.dataset.level = String(it.level);
      btn.textContent = it.text;
      btn.title = it.text;
      btn.addEventListener('click', () => {
        this.setActive(i);
        this.onSelect && this.onSelect(this.items[i], i);
      });
      wrap.appendChild(btn);
    });
    this.el.innerHTML = '';
    this.el.appendChild(wrap);
  }
}
