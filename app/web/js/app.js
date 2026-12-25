// TyporaLite 主应用
import { apiGet, apiPost, apiUpload, bridge, waitForBridge } from './api.js';
import { createMenuBar, openModal, toast, icon, showContextMenu } from './ui.js';
import * as Editor from './editor.js';
import { FileTree, OutlineView } from './sidebar.js';
import { FindBar } from './findbar.js';
import { openSettingsDialog, openShortcutsDialog, openAboutDialog } from './settings.js';

const $ = (s) => document.querySelector(s);

// 全局错误收集（用于诊断）
window.__errs = [];
window.addEventListener('error', (e) => {
  window.__errs.push(String((e && (e.message || e.error)) || e));
});
window.addEventListener('unhandledrejection', (e) => {
  window.__errs.push('unhandledrejection: ' + String(e && e.reason));
});

const CODE_THEMES_LIGHT = ['github', 'atom-one-light', 'xcode', 'intellij-light', 'vs', 'idea'];
const CODE_THEMES_DARK = ['github-dark', 'atom-one-dark', 'monokai', 'vs2015', 'a11y-dark'];

const state = {
  settings: null,
  tabs: [],
  activeId: null,
  workspace: '',
  resolvedTheme: 'light',
  suppressInput: false,
  focusMode: false,
  sourceMode: false,
  ready: false,
  version: '1.0.0',
  dataDir: '',
};

let vditor = null;
let findBar = null;
let fileTree = null;
let outlineView = null;
let outlineTimer = null;
let saveTimer = null;
let statsTimer = null;
let lastTitle = '';
let lastThemeKey = '';
let lastWidth = 0;
let scrollThrottle = 0;
let lastDirtyFlag = false;

function syncDirtyFlag() {
  const d = state.tabs.some((t) => t.dirty);
  if (d !== lastDirtyFlag) {
    lastDirtyFlag = d;
    bridge.call('set_dirty', d);
  }
}

// 渲染层：把 Windows 绝对路径 / file:// 图片改写为 /fs/ 路由地址（仅影响显示，不改源 Markdown）
function fixImageSource(img) {
  const src = img.getAttribute('src') || '';
  let raw = '';
  if (/^[A-Za-z]:[\\/]/.test(src)) raw = src;
  else if (/^file:\/\/\//i.test(src)) raw = src.replace(/^file:\/\/\//i, '');
  if (!raw) return;
  img.dataset.rawSrc = raw;
  img.setAttribute('src', '/fs/' + raw.replace(/\\/g, '/'));
}

// 序列化层：把内部改写过的 /fs/C:/... 还原为原始 Windows 路径 C:\...
function restoreImagePaths(md) {
  if (!md || md.indexOf('/fs/') < 0) return md;
  return md.replace(/\/fs\/([A-Za-z]):\/([^\s)"'<>]*)/g, (m, drive, rest) => drive + ':\\' + rest.replace(/\//g, '\\'));
}

function getEditorMarkdown() {
  if (!vditor) return '';
  try {
    return restoreImagePaths(vditor.getValue() || '');
  } catch (e) {
    return '';
  }
}

/* ------------------------------ 路径工具 ------------------------------ */
function basename(p) {
  return String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';
}
function parentOf(p) {
  const i = Math.max(String(p).lastIndexOf('\\'), String(p).lastIndexOf('/'));
  return i > 0 ? String(p).slice(0, i) : '';
}
function samePath(a, b) {
  return !!a && !!b && a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}
function isUnder(root, p) {
  if (!root || !p) return false;
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const x = p.replace(/\\/g, '/').toLowerCase();
  return x === r || x.startsWith(r + '/');
}
function joinPath(dir, rel) {
  if (/^[a-zA-Z]:[\\/]/.test(rel) || rel.startsWith('/')) return rel;
  const sep = dir.includes('\\') ? '\\' : '/';
  return dir.replace(/[\\/]+$/, '') + sep + rel.replace(/^\.?[\\/]/, '');
}

/* ------------------------------ 标签页 ------------------------------ */
function makeTab(partial = {}) {
  return {
    id: 't' + Math.random().toString(36).slice(2, 10),
    path: partial.path || '',
    name: partial.name || '未命名.md',
    content: partial.content || '',
    saved: partial.saved !== undefined ? partial.saved : partial.content || '',
    dirty: false,
    editVersion: 0,
  };
}
function activeTab() {
  return state.tabs.find((t) => t.id === state.activeId) || null;
}

function renderTabs() {
  const host = $('#tabs');
  host.innerHTML = '';
  for (const tab of state.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.id === state.activeId ? ' active' : '') + (tab.dirty ? ' dirty' : '');
    el.title = tab.path || tab.name;
    el.innerHTML = `<span class="tab-dot"></span><span class="tab-title"></span><button class="tab-close" title="关闭 (Ctrl+W)">${icon('x')}</button>`;
    el.querySelector('.tab-title').textContent = tab.name;
    el.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        closeTab(tab.id);
        return;
      }
      if (e.target.closest('.tab-close')) return;
      if (tab.id !== state.activeId) activateTab(tab.id);
    });
    el.querySelector('.tab-close').addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showTabContextMenu(e.clientX, e.clientY, tab);
    });
    host.appendChild(el);
  }
  host.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  updateTitle();
  syncDirtyFlag();
}

function syncCurrentTab() {
  const tab = activeTab();
  if (!tab || !vditor || !state.ready) return;
  try {
    tab.content = getEditorMarkdown();
  } catch (e) {
    /* ignore */
  }
}

function loadTabToEditor(tab) {
  if (!vditor) return;
  state.suppressInput = true;
  try {
    if (Editor.currentMode(vditor) === 'sv') Editor.switchMode(vditor, 'ir');
    vditor.setValue(tab.content || '', true);
  } catch (e) {
    console.error('loadTabToEditor', e);
  } finally {
    state.suppressInput = false;
  }
  state.sourceMode = false;
}

function activateTab(id) {
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab) return;
  if (state.activeId === id) return;
  syncCurrentTab();
  state.activeId = id;
  loadTabToEditor(tab);
  renderTabs();
  updateStatus();
  updateOutline();
  fileTree.setActive(tab.path);
  updateDocDir();
  scheduleAutoSave();
}

function newTab(activate = true) {
  const tab = makeTab({});
  state.tabs.push(tab);
  if (activate) {
    activateTab(tab.id);
    if (vditor) vditor.focus();
  } else renderTabs();
  return tab;
}

function askSaveChanges(tab) {
  return new Promise((resolve) => {
    let result = 'cancel';
    openModal({
      title: '保存更改',
      width: 440,
      body: `<div class="close-hint">文档 <b>${escapeHtml(tab.name)}</b> 有尚未保存的更改，是否保存？</div>`,
      footer: [
        { label: '取消', onClick: () => { result = 'cancel'; } },
        { label: '不保存', className: 'danger', onClick: () => { result = 'discard'; } },
        { label: '保存', className: 'primary', onClick: () => { result = 'save'; } },
      ],
      onClose: () => resolve(result),
    });
  });
}

async function closeTab(id) {
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const tab = state.tabs[idx];
  if (id === state.activeId) syncCurrentTab();
  if (tab.dirty) {
    const choice = await askSaveChanges(tab);
    if (choice === 'cancel') return;
    if (choice === 'save') {
      const ok = await saveTab(tab, { silent: true });
      if (!ok) return;
    }
  }
  state.tabs.splice(idx, 1);
  if (state.activeId === id) {
    state.activeId = null;
    const next = state.tabs[Math.min(idx, state.tabs.length - 1)];
    if (next) activateTab(next.id);
    else newTab(true);
    return;
  }
  renderTabs();
}

function switchTabByOffset(delta) {
  if (state.tabs.length < 2) return;
  const i = state.tabs.findIndex((t) => t.id === state.activeId);
  const next = state.tabs[(i + delta + state.tabs.length) % state.tabs.length];
  if (next) activateTab(next.id);
}

/* ------------------------------ 文件操作 ------------------------------ */
function updateDocDir() {
  const tab = activeTab();
  const dir = tab && tab.path ? parentOf(tab.path) : '';
  apiPost('/api/docdir', { dir }).catch(() => {});
}

async function openFileDialog() {
  if (!bridge.available()) return;
  const path = await bridge.call('choose_open_file');
  if (path) await openFile(path);
}

async function openFile(path, { activate = true } = {}) {
  try {
    const existing = state.tabs.find((t) => t.path && samePath(t.path, path));
    if (existing) {
      if (activate) activateTab(existing.id);
      return existing;
    }
    const data = await apiGet('/api/read', { path });
    const tab = makeTab({ path: data.path, name: data.name, content: data.content, saved: data.content });
    state.tabs.push(tab);
    apiPost('/api/recent/add', { path: data.path })
      .then((r) => {
        state.settings.recentFiles = r.recent || [];
      })
      .catch(() => {});
    if (activate) {
      activateTab(tab.id);
      if (vditor) vditor.focus();
    } else renderTabs();
    if (state.workspace && isUnder(state.workspace, data.path)) {
      fileTree.expandTo(data.path);
    }
    return tab;
  } catch (e) {
    toast('打开失败：' + e.message);
    return null;
  }
}

async function openFolderDialog() {
  if (!bridge.available()) return;
  const path = await bridge.call('choose_folder', state.workspace || '');
  if (path) openFolder(path);
}

function openFolder(path) {
  state.workspace = path;
  state.settings.lastFolder = path;
  apiPost('/api/settings', { lastFolder: path }).catch(() => {});
  fileTree.setRoot(path);
  updateSetting({ sidebarVisible: true, sidebarTab: 'files' });
  const tab = activeTab();
  if (tab && tab.path && isUnder(path, tab.path)) fileTree.expandTo(tab.path);
  updateStatus();
}

async function saveTab(tab, opts = {}) {
  if (!tab) return false;
  if (!tab.path) return saveTabAs(tab);
  if (tab.id === state.activeId && vditor) {
    try {
      tab.content = getEditorMarkdown();
    } catch (e) {
      /* ignore */
    }
  }
  const content = tab.content;
  const version = tab.editVersion;
  setSaveIndicator('saving');
  try {
    await apiPost('/api/write', { path: tab.path, content });
    tab.saved = content;
    setTabDirty(tab, version !== tab.editVersion || tab.content !== tab.saved);
    updateStatus();
    if (!opts.silent) toast('已保存');
    return true;
  } catch (e) {
    toast('保存失败：' + e.message);
    updateStatus();
    return false;
  }
}

async function saveTabAs(tab) {
  if (!tab) return false;
  const content = tab.id === state.activeId && vditor ? getEditorMarkdown() : tab.content;
  const version = tab.editVersion;
  const dir = tab.path ? parentOf(tab.path) : state.workspace || '';
  const suggestedName = Editor.suggestFileName(content, tab.name);
  const path = await bridge.call('choose_save_file', suggestedName, dir);
  if (!path) return false;
  try {
    await apiPost('/api/write', { path, content });
  } catch (e) {
    toast('保存失败：' + e.message);
    return false;
  }
  tab.path = path;
  tab.name = basename(path);
  if (version === tab.editVersion) tab.content = content;
  tab.saved = content;
  tab.dirty = version !== tab.editVersion;
  apiPost('/api/recent/add', { path })
    .then((r) => {
      state.settings.recentFiles = r.recent || [];
    })
    .catch(() => {});
  renderTabs();
  updateStatus();
  fileTree.setActive(path);
  if (state.workspace && isUnder(state.workspace, path)) fileTree.refresh();
  updateDocDir();
  toast('已保存：' + path);
  return true;
}

function setSaveIndicator(mode) {
  const el = $('#status-save');
  if (!el) return;
  if (mode === 'saving') {
    el.textContent = '保存中…';
    el.className = 'status-item saving';
  }
}

/* ------------------------------ 输入处理 ------------------------------ */
function setTabDirty(tab, dirty) {
  if (tab.dirty === dirty) return;
  tab.dirty = dirty;
  const el = $('#tabs').children[state.tabs.indexOf(tab)];
  if (el) el.classList.toggle('dirty', dirty);
  if (tab === activeTab()) {
    updateSaveStatus(tab);
    updateTitle();
  }
  syncDirtyFlag();
}

function markPendingInput() {
  // Vditor 的 Markdown 回调有延迟。快速切换标签或保存时，先记录原生输入。
  const tab = activeTab();
  if (!tab || state.suppressInput || !state.ready) return;
  tab.editVersion++;
  setTabDirty(tab, true);
}

function handleInput(value) {
  if (state.suppressInput || !state.ready) return;
  const tab = activeTab();
  if (!tab) return;
  tab.content = restoreImagePaths(value);
  setTabDirty(tab, tab.content !== tab.saved);
  // 连续输入只统计最后一版，标签和未保存标志仍然立刻更新。
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => updateStats(tab.content), 180);
  scheduleOutline();
  scheduleAutoSave();
}

function outlineVisible() {
  return state.settings.sidebarVisible && state.settings.sidebarTab === 'outline';
}

function scheduleOutline() {
  if (!outlineVisible()) return;
  clearTimeout(outlineTimer);
  outlineTimer = setTimeout(updateOutline, 260);
}

function updateOutline() {
  clearTimeout(outlineTimer);
  if (!vditor || !state.ready || !outlineView || !outlineVisible()) return;
  outlineView.setItems(Editor.extractOutline(vditor));
  syncOutlineActive();
}

function scheduleAutoSave() {
  clearTimeout(saveTimer);
  if (!state.settings || !state.settings.autoSave) return;
  const tab = activeTab();
  if (!tab || !tab.path || !tab.dirty) return;
  saveTimer = setTimeout(() => {
    const t = activeTab();
    if (t && t.path && t.dirty) saveTab(t, { silent: true });
  }, Math.max(500, Number(state.settings.autoSaveDelay) || 1500));
}

function syncOutlineActive() {
  if (!vditor || !outlineView || !outlineVisible()) return;
  const items = outlineView.items;
  if (!items.length || !items[0].el) return;
  const content = $('.vditor-content');
  if (!content) return;
  const top = content.getBoundingClientRect().top + 96;
  // 标题按文档顺序排列，二分定位视口上沿前的最后一个标题。
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const el = items[mid].el;
    if (!el.isConnected) return; // 编辑后等待大纲刷新
    if (el.getBoundingClientRect().top <= top) lo = mid + 1;
    else hi = mid;
  }
  outlineView.setActive(Math.max(0, lo - 1));
}

/* ------------------------------ 上传 / 链接 ------------------------------ */
async function handleUpload(files) {
  const tab = activeTab();
  if (!tab || !tab.path) {
    toast('请先保存文档（Ctrl+S），再插入图片');
    return '请先保存文档，再插入图片';
  }
  for (const file of files) {
    try {
      const res = await apiUpload(tab.path, file, state.settings.imageFolder);
      const alt = (file.name || 'image').replace(/\.[^.]+$/, '');
      // 保留可读的中文路径，同时转义 Markdown 和 URL 中有特殊含义的字符。
      const src = res.path.replace(/[%\s#&]/gu, encodeURIComponent).replace(/\(/g, '%28').replace(/\)/g, '%29');
      if (activeTab() !== tab) {
        toast('已切换文档，图片已保存但未插入：' + res.path);
        return null;
      }
      vditor.insertValue(`![${alt}](${src})`);
    } catch (e) {
      toast('图片保存失败：' + e.message);
    }
  }
  return null;
}

function handleLinkClick(el) {
  const href = el && el.getAttribute ? el.getAttribute('href') || '' : '';
  if (!href) return;
  if (href.startsWith('#')) {
    const id = decodeURIComponent(href.slice(1)).toLowerCase();
    const ir = vditor.vditor.ir.element;
    if (ir) {
      const hs = ir.querySelectorAll('h1,h2,h3,h4,h5,h6');
      for (const h of hs) {
        const t = (h.textContent || '').trim().toLowerCase().replace(/\s+/g, '-');
        if (t === id) {
          h.scrollIntoView({ behavior: 'smooth', block: 'start' });
          break;
        }
      }
    }
    return;
  }
  if (/^(https?:|mailto:)/i.test(href) || href.startsWith('www.')) {
    bridge.call('open_external', href);
    return;
  }
  const tab = activeTab();
  if (tab && tab.path) {
    const p = joinPath(parentOf(tab.path), href.split('#')[0]);
    openFile(p);
  }
}

/* ------------------------------ 状态栏 / 标题 ------------------------------ */
function updateStatus() {
  const tab = activeTab();
  const pathEl = $('#status-path');
  if (tab) {
    pathEl.textContent = tab.path || '未保存的文档';
    pathEl.title = tab.path ? '点击在资源管理器中显示' : '尚未保存到文件';
  } else {
    pathEl.textContent = '';
  }
  updateSaveStatus(tab);
  clearTimeout(statsTimer);
  updateStats(tab ? tab.content : '');
  const mode = vditor ? Editor.currentMode(vditor) : 'ir';
  $('#status-mode').textContent = mode === 'sv' ? '源码模式' : '即时渲染';
  updateTitle();
}

function updateSaveStatus(tab) {
  const saveEl = $('#status-save');
  if (tab) {
    if (tab.dirty) {
      saveEl.textContent = '未保存';
      saveEl.className = 'status-item dirty';
    } else if (tab.path) {
      saveEl.textContent = '已保存';
      saveEl.className = 'status-item';
    } else {
      saveEl.textContent = '新文档';
      saveEl.className = 'status-item';
    }
  } else {
    saveEl.textContent = '';
  }
}

function updateStats(md) {
  const st = Editor.countStats(md);
  $('#status-words').textContent = `${st.words} 字 · ${st.chars} 字符`;
}

function updateTitle() {
  const tab = activeTab();
  const name = tab ? tab.name : 'TyporaLite';
  const dirty = tab && tab.dirty ? '● ' : '';
  const title = `${dirty}${name} - TyporaLite`;
  if (title === lastTitle) return;
  lastTitle = title;
  document.title = title;
  if (bridge.available()) bridge.call('set_title', title);
}

/* ------------------------------ 主题与布局 ------------------------------ */
function updateSetting(patch) {
  const wasVisible = outlineVisible();
  Object.assign(state.settings, patch);
  applyAllSettings();
  if (!wasVisible && outlineVisible()) updateOutline();
  apiPost('/api/settings', patch).catch(() => {});
}

function applyAllSettings() {
  const s = state.settings;
  if (!s) return;
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = s.theme === 'system' ? (prefersDark ? 'dark' : 'light') : s.theme;
  state.resolvedTheme = resolved;
  document.documentElement.dataset.theme = resolved;

  const themeBtn = $('#btn-theme');
  if (themeBtn) themeBtn.innerHTML = `<svg><use href="#i-${resolved === 'dark' ? 'sun' : 'moon'}"/></svg>`;

  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--editor-font-size', (Number(s.fontSize) || 16) + 'px');
  rootStyle.setProperty('--editor-line-height', String(Number(s.lineHeight) || 1.72));
  rootStyle.setProperty('--editor-width', (Number(s.editorWidth) || 860) + 'px');

  if (vditor) {
    const codeTheme = resolved === 'dark' ? s.codeThemeDark : s.codeThemeLight;
    const themeKey = `${resolved}|${s.codeThemeLight}|${s.codeThemeDark}`;
    if (themeKey !== lastThemeKey) {
      lastThemeKey = themeKey;
      Editor.applyTheme(vditor, resolved === 'dark', codeTheme);
    }
    if (Number(s.editorWidth) !== lastWidth) {
      lastWidth = Number(s.editorWidth) || 860;
      Editor.setWidth(vditor, lastWidth);
    }
    try {
      vditor.options.typewriterMode = !!s.typewriter;
      const ir = vditor.vditor.ir && vditor.vditor.ir.element;
      if (ir) ir.spellcheck = !!s.spellcheck;
      const sv = vditor.vditor.sv && vditor.vditor.sv.element;
      if (sv) sv.spellcheck = !!s.spellcheck;
    } catch (e) {
      /* ignore */
    }
  }

  const sidebar = $('#sidebar');
  sidebar.classList.toggle('hidden', !s.sidebarVisible);
  sidebar.style.width = (Number(s.sidebarWidth) || 264) + 'px';
  const btnSidebar = $('#btn-sidebar');
  if (btnSidebar) btnSidebar.classList.toggle('active', !!s.sidebarVisible);

  document.querySelectorAll('#sidebar-seg button').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === s.sidebarTab);
  });
  $('#sidebar-files').classList.toggle('hidden', s.sidebarTab !== 'files');
  $('#sidebar-outline').classList.toggle('hidden', s.sidebarTab !== 'outline');
  const isFiles = s.sidebarTab === 'files';
  $('#btn-sidebar-folder').style.display = isFiles ? '' : 'none';
  $('#btn-sidebar-refresh').style.display = isFiles ? '' : 'none';
}

function setSidebarVisible(v) {
  updateSetting({ sidebarVisible: !!v });
}
function setSidebarTab(tab) {
  updateSetting({ sidebarTab: tab });
}

function zoomFont(delta) {
  const cur = Number(state.settings.fontSize) || 16;
  const next = Math.min(24, Math.max(12, cur + delta));
  if (next !== cur) updateSetting({ fontSize: next });
}

function toggleFocusMode(force) {
  const pane = $('#editor-pane');
  const on = force !== undefined ? !!force : !pane.classList.contains('focus-mode');
  pane.classList.toggle('focus-mode', on);
  state.focusMode = on;
  updateFocusBlock();
  toast(on ? '专注模式已开启（F8 关闭）' : '专注模式已关闭', 1500);
}

function updateFocusBlock() {
  if (!state.focusMode || !vditor) return;
  const sel = window.getSelection();
  if (!sel || !sel.anchorNode) return;
  const ir = vditor.vditor.ir && vditor.vditor.ir.element;
  if (!ir) return;
  const pre = ir.querySelector(':scope > .vditor-reset') || ir;
  let node = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
  while (node && node.parentElement && node.parentElement !== pre) node = node.parentElement;
  pre.querySelectorAll(':scope > .focus-active').forEach((el) => el.classList.remove('focus-active'));
  if (node && node.parentElement === pre) node.classList.add('focus-active');
}

function toggleFullscreen() {
  if (bridge.available()) bridge.call('win_toggle_fullscreen');
  else if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

function toggleSourceMode() {
  if (!vditor) return;
  const cur = Editor.currentMode(vditor);
  const target = cur === 'sv' ? 'ir' : 'sv';
  if (target === 'sv' && vditor.vditor.ir.element.querySelector('img[src^="/fs/"]')) {
    // 切到源码模式前先写入还原后的原文，避免源码里看到内部改写过的 /fs/ 路径
    syncCurrentTab();
    const tab = activeTab();
    if (tab) {
      state.suppressInput = true;
      try {
        vditor.setValue(tab.content || '', true);
      } finally {
        state.suppressInput = false;
      }
    }
  }
  Editor.switchMode(vditor, target);
  state.sourceMode = target === 'sv';
  setTimeout(() => {
    updateStatus();
    updateOutline();
  }, 60);
}

/* ------------------------------ 格式操作 ------------------------------ */
function toolbarClick(name) {
  if (!vditor) return;
  const el = vditor.vditor.toolbar.elements[name];
  if (!el) return;
  try {
    vditor.focus();
  } catch (e) {
    /* ignore */
  }
  if (el.tagName === 'BUTTON') {
    el.click();
    return;
  }
  const btn = el.querySelector('button');
  if (btn) {
    btn.click();
    return;
  }
  const input = el.querySelector('input[type="file"]');
  if (input) input.click();
}

function applyHeading(level) {
  if (!vditor) return;
  vditor.focus();
  const el = vditor.vditor.toolbar.elements['headings'];
  if (!el) return;
  const actionBtn = el.children[0];
  if (level === 0) {
    if (Editor.currentMode(vditor) === 'sv') {
      const ta = vditor.vditor.sv.element;
      const start = ta.value.slice(0, ta.selectionStart).lastIndexOf('\n') + 1;
      const marker = /^#{1,6}[ \t]+/.exec(ta.value.slice(start));
      if (marker) {
        ta.setRangeText('', start, start + marker[0].length, 'preserve');
        ta.dispatchEvent(new InputEvent('input', { bubbles: true }));
      }
      return;
    }
    // 右键移动光标时，隐藏工具栏的选中状态可能仍属于上一段。
    if (Editor.currentMode(vditor) === 'ir') {
      const node = window.getSelection()?.anchorNode;
      const current = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      if (!current?.closest('h1,h2,h3,h4,h5,h6')) return;
      actionBtn.classList.add('vditor-menu--current');
    }
    if (actionBtn.classList.contains('vditor-menu--current')) actionBtn.click();
    return;
  }
  const btn = el.querySelector(`button[data-tag="h${level}"]`);
  if (btn) btn.click();
}

function insertSnippet(text) {
  if (!vditor) return;
  vditor.focus();
  vditor.insertValue(text);
}

const codeInfoSelector = '.vditor-ir__node[data-type="code-block"] > .vditor-ir__marker--info';
const decorationSelector = 'img[src], ' + codeInfoSelector;

function decorateElement(el) {
  if (el.tagName === 'IMG') {
    fixImageSource(el);
  } else {
    const t = (el.textContent || '').replace(/\u200b/g, '').trim();
    el.classList.toggle('code-lang-empty', !t);
  }
}

// Vditor 默认把光标放到第一行，长代码块输入时会跳回顶部。
// 在预览切换为源码后，用原点击位置定位光标。
function placeCodeCaret(event) {
  if (event.detail !== 1 || event.shiftKey || event.target.closest('.vditor-copy')) return;
  const preview = event.target.closest('[data-type="code-block"] > pre.vditor-ir__preview');
  if (!preview || !preview.parentElement.classList.contains('vditor-ir__node--expand')) return;
  const code = preview.parentElement.querySelector('pre.vditor-ir__marker--pre > code');
  if (!code) return;
  const range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
  if (range && code.contains(range.startContainer)) {
    window.getSelection().collapse(range.startContainer, range.startOffset);
  }
}

function selectedCodeBlock() {
  const node = window.getSelection()?.anchorNode;
  const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return el?.closest('[data-type="code-block"]');
}

function observeEditor() {
  const ir = vditor.vditor.ir.element;
  ir.addEventListener('click', placeCodeCaret);
  // 输入事件中 Vditor 会重建代码块，分别在捕获和冒泡阶段保存、恢复滚动位置。
  let codeScrollTop = 0;
  ir.addEventListener('input', () => {
    codeScrollTop = selectedCodeBlock()?.scrollTop || 0;
  }, true);
  ir.addEventListener('input', () => {
    if (!codeScrollTop) return;
    const block = selectedCodeBlock();
    if (block) block.scrollTop = codeScrollTop;
  });
  ir.addEventListener('input', markPendingInput, true);
  vditor.vditor.sv.element.addEventListener('input', markPendingInput, true);

  // 只处理新增的子树和发生变化的语言标记、图片。
  const decorations = new MutationObserver((records) => {
    for (const { target, addedNodes } of records) {
      const el = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
      if (!el || !el.isConnected) continue;
      if (el.matches(decorationSelector)) decorateElement(el);
      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE || !node.isConnected) continue;
        if (node.matches(decorationSelector)) decorateElement(node);
        if (node.childElementCount) node.querySelectorAll(decorationSelector).forEach(decorateElement);
      }
    }
  });
  decorations.observe(ir, { childList: true, subtree: true, characterData: true, attributeFilter: ['src'] });
}

function focusExpandedCodeBlock() {
  if (!vditor) return;
  const node = document.querySelector('.vditor-ir .vditor-ir__node--expand[data-type="code-block"]');
  if (!node) return;
  const code = node.querySelector('pre.vditor-ir__marker--pre > code') || node.querySelector('pre.vditor-ir__marker--pre');
  if (!code) return;
  try {
    vditor.focus();
    const range = document.createRange();
    range.selectNodeContents(code);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } catch (e) {
    /* ignore */
  }
}

function insertCodeBlock() {
  toolbarClick('code');
  setTimeout(focusExpandedCodeBlock, 80);
}

function getSelectedText() {
  try {
    return (window.getSelection() || '').toString();
  } catch (e) {
    return '';
  }
}

function selectAllEditor() {
  if (!vditor) return;
  vditor.focus();
  document.execCommand('selectAll');
}

function copySelection() {
  const sel = getSelectedText();
  if (!sel) return;
  copyText(sel);
}

function cutSelection() {
  const sel = getSelectedText();
  if (!sel) return;
  copyText(sel);
  try {
    vditor.deleteValue();
  } catch (e) {
    document.execCommand('cut');
  }
}

async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制', 1200);
  } catch (e) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast('已复制', 1200);
    } catch (err) {
      toast('复制失败');
    }
  }
}

async function pasteFromClipboard() {
  if (!vditor) return;
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      vditor.focus();
      vditor.insertValue(text);
    }
  } catch (e) {
    toast('无法读取剪贴板，请使用 Ctrl+V 粘贴');
  }
}

function headingItems(target) {
  return ['一级标题', '二级标题', '三级标题', '四级标题', '五级标题', '六级标题', '正文段落'].map((label, i) => {
    const level = i === 6 ? 0 : i + 1;
    return {
      label, accel: 'Ctrl+' + level,
      action: () => {
        // 跨段选区或焦点改变时，标题仍作用于右键命中的段落。
        if (target) {
          if (!target.isConnected) return;
          const sel = window.getSelection();
          if (!sel.rangeCount || !target.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            sel.collapse(target, 0);
          }
        }
        applyHeading(level);
      },
    };
  });
}

function showEditorContextMenu(x, y, target) {
  const hasSel = !!getSelectedText();
  showContextMenu(x, y, [
    { label: '剪切', accel: 'Ctrl+X', enabled: hasSel, action: cutSelection },
    { label: '复制', accel: 'Ctrl+C', enabled: hasSel, action: copySelection },
    { label: '粘贴', accel: 'Ctrl+V', action: pasteFromClipboard },
    { type: 'sep' },
    ...headingItems(target),
    {
      type: 'submenu',
      label: '其他段落格式',
      items: () => [
        { label: '引用', accel: 'Ctrl+Shift+Q', action: () => toolbarClick('quote') },
        { label: '无序列表', action: () => toolbarClick('list') },
        { label: '有序列表', action: () => toolbarClick('ordered-list') },
        { label: '任务列表', action: () => toolbarClick('check') },
        { type: 'sep' },
        { label: '代码块', accel: 'Ctrl+Shift+K', action: () => insertCodeBlock() },
        { label: '数学公式块', action: () => insertSnippet('$$\n\n$$') },
        { label: '表格', action: () => toolbarClick('table') },
        { label: '分割线', action: () => toolbarClick('line') },
      ],
    },
    { type: 'sep' },
    { label: '加粗', accel: 'Ctrl+B', action: () => toolbarClick('bold') },
    { label: '斜体', accel: 'Ctrl+I', action: () => toolbarClick('italic') },
    { label: '删除线', action: () => toolbarClick('strike') },
    { label: '行内代码', accel: 'Ctrl+Shift+`', action: () => toolbarClick('inline-code') },
    { type: 'sep' },
    { label: '插入链接', accel: 'Ctrl+K', action: () => toolbarClick('link') },
    { label: '插入图片', action: () => toolbarClick('upload') },
    { label: '插入表格', action: () => toolbarClick('table') },
    { label: '插入代码块', accel: 'Ctrl+Shift+K', action: insertCodeBlock },
    { type: 'sep' },
    { label: '查找', accel: 'Ctrl+F', action: () => findBar.open(false) },
    { label: '替换', accel: 'Ctrl+H', action: () => findBar.open(true) },
    { type: 'sep' },
    { label: '全选', accel: 'Ctrl+A', action: selectAllEditor },
  ]);
}

function showTabContextMenu(x, y, tab) {
  const idx = state.tabs.findIndex((t) => t.id === tab.id);
  showContextMenu(x, y, [
    { label: '关闭标签页', accel: 'Ctrl+W', action: () => closeTab(tab.id) },
    { label: '关闭其他标签页', enabled: state.tabs.length > 1, action: () => closeOtherTabs(tab.id) },
    { label: '关闭右侧标签页', enabled: idx >= 0 && idx < state.tabs.length - 1, action: () => closeTabsToRight(tab.id) },
    { type: 'sep' },
    { label: '复制文件路径', enabled: !!tab.path, action: () => copyText(tab.path) },
    { label: '在资源管理器中显示', enabled: !!tab.path, action: () => bridge.call('reveal_in_explorer', tab.path) },
  ]);
}

async function closeOtherTabs(id) {
  const others = state.tabs.filter((t) => t.id !== id);
  for (const t of others) {
    await closeTab(t.id);
  }
  if (state.tabs.some((t) => t.id === id)) activateTab(id);
}

async function closeTabsToRight(id) {
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const right = state.tabs.slice(idx + 1);
  for (const t of right) {
    await closeTab(t.id);
  }
}

/* ------------------------------ 导出 ------------------------------ */
async function exportDoc(kind) {
  const tab = activeTab();
  if (!tab || !vditor) return;
  syncCurrentTab();
  const md = tab.content;
  const html = vditor.getHTML();
  const title = tab.name.replace(/\.(md|markdown|mdown|mkd|mdx|txt)$/i, '') || '未命名';
  const docDir = tab.path ? parentOf(tab.path) : '';
  const theme = state.resolvedTheme;
  const codeTheme = theme === 'dark' ? state.settings.codeThemeDark : state.settings.codeThemeLight;
  const ext = { html: '.html', pdf: '.pdf', md: '.md', txt: '.txt' }[kind];
  if (!ext) return;
  const path = await bridge.call('choose_save_file', title + ext, docDir || state.workspace || '');
  if (!path) return;
  try {
    if (kind === 'html') {
      await apiPost('/api/export/html', { path, html, title, theme, codeTheme, docDir });
      toast('已导出 HTML：' + path);
    } else if (kind === 'pdf') {
      toast('正在生成 PDF，请稍候…', 3000);
      await apiPost('/api/export/pdf', { path, html, title, theme, codeTheme, docDir });
      toast('已导出 PDF：' + path);
    } else if (kind === 'md') {
      await apiPost('/api/write', { path, content: md });
      toast('已导出 Markdown：' + path);
    } else if (kind === 'txt') {
      await apiPost('/api/write', { path, content: Editor.plainText(md) });
      toast('已导出纯文本：' + path);
    }
  } catch (e) {
    toast('导出失败：' + e.message);
  }
}

/* ------------------------------ 菜单 ------------------------------ */
function recentItems() {
  const recent = (state.settings.recentFiles || []).slice(0, 12);
  if (!recent.length) return [{ label: '（暂无最近文件）', enabled: false }];
  return [
    ...recent.map((p) => ({ label: basename(p), action: () => openFile(p) })),
    { type: 'sep' },
    {
      label: '清除最近记录',
      action: async () => {
        for (const p of state.settings.recentFiles || []) {
          await apiPost('/api/recent/remove', { path: p }).catch(() => {});
        }
        state.settings.recentFiles = [];
        toast('已清除最近记录');
      },
    },
  ];
}

function renderMenus() {
  const menus = [
    {
      label: '文件',
      items: () => [
        { label: '新建', accel: 'Ctrl+N', action: () => newTab(true) },
        { label: '打开…', accel: 'Ctrl+O', action: openFileDialog },
        { label: '打开文件夹…', accel: 'Ctrl+Shift+O', action: openFolderDialog },
        { type: 'submenu', label: '打开最近', items: recentItems },
        { type: 'sep' },
        { label: '保存', accel: 'Ctrl+S', action: () => saveTab(activeTab()) },
        { label: '另存为…', accel: 'Ctrl+Shift+S', action: () => saveTabAs(activeTab()) },
        { type: 'sep' },
        {
          type: 'submenu',
          label: '导出',
          items: () => [
            { label: 'HTML', action: () => exportDoc('html') },
            { label: 'PDF', action: () => exportDoc('pdf') },
            { label: 'Markdown', action: () => exportDoc('md') },
            { label: '纯文本', action: () => exportDoc('txt') },
          ],
        },
        { type: 'sep' },
        { label: '关闭标签页', accel: 'Ctrl+W', action: () => closeTab(state.activeId) },
        { label: '退出', accel: 'Alt+F4', action: () => bridge.call('win_close') },
      ],
    },
    {
      label: '编辑',
      items: () => [
        { label: '撤销', accel: 'Ctrl+Z', action: () => document.execCommand('undo') },
        { label: '重做', accel: 'Ctrl+Y', action: () => document.execCommand('redo') },
        { type: 'sep' },
        { label: '剪切', accel: 'Ctrl+X', action: () => document.execCommand('cut') },
        { label: '复制', accel: 'Ctrl+C', action: () => document.execCommand('copy') },
        { label: '粘贴', accel: 'Ctrl+V', action: () => document.execCommand('paste') },
        { type: 'sep' },
        { label: '查找', accel: 'Ctrl+F', action: () => findBar.open(false) },
        { label: '替换', accel: 'Ctrl+H', action: () => findBar.open(true) },
        { type: 'sep' },
        {
          label: '全选',
          accel: 'Ctrl+A',
          action: selectAllEditor,
        },
      ],
    },
    {
      label: '段落',
      items: () => [
        ...headingItems(),
        { type: 'sep' },
        { label: '引用', accel: 'Ctrl+Shift+Q', action: () => toolbarClick('quote') },
        { label: '无序列表', action: () => toolbarClick('list') },
        { label: '有序列表', action: () => toolbarClick('ordered-list') },
        { label: '任务列表', action: () => toolbarClick('check') },
        { type: 'sep' },
        { label: '代码块', accel: 'Ctrl+Shift+K', action: () => insertCodeBlock() },
        { label: '数学公式块', action: () => insertSnippet('$$\n\n$$') },
        { label: '表格', action: () => toolbarClick('table') },
        { label: '分割线', action: () => toolbarClick('line') },
      ],
    },
    {
      label: '格式',
      items: () => [
        { label: '加粗', accel: 'Ctrl+B', action: () => toolbarClick('bold') },
        { label: '斜体', accel: 'Ctrl+I', action: () => toolbarClick('italic') },
        { label: '删除线', action: () => toolbarClick('strike') },
        { label: '行内代码', accel: 'Ctrl+Shift+`', action: () => toolbarClick('inline-code') },
        { label: '高亮标记', action: () => insertSnippet('==高亮文本==') },
        { type: 'sep' },
        { label: '超链接', accel: 'Ctrl+K', action: () => toolbarClick('link') },
        { label: '图片', action: () => toolbarClick('upload') },
        { label: '表情', action: () => toolbarClick('emoji') },
      ],
    },
    {
      label: '视图',
      items: () => [
        { label: '源码模式', accel: 'Ctrl+/', type: 'check', checked: () => state.sourceMode, action: toggleSourceMode },
        { type: 'sep' },
        {
          label: '文件树',
          type: 'check',
          checked: () => state.settings.sidebarVisible && state.settings.sidebarTab === 'files',
          action: () => {
            setSidebarVisible(true);
            setSidebarTab('files');
          },
        },
        {
          label: '大纲',
          type: 'check',
          checked: () => state.settings.sidebarVisible && state.settings.sidebarTab === 'outline',
          action: () => {
            setSidebarVisible(true);
            setSidebarTab('outline');
          },
        },
        {
          label: '显示侧边栏',
          accel: 'Ctrl+Shift+L',
          type: 'check',
          checked: () => state.settings.sidebarVisible,
          action: () => setSidebarVisible(!state.settings.sidebarVisible),
        },
        { type: 'sep' },
        { label: '专注模式', accel: 'F8', type: 'check', checked: () => state.focusMode, action: () => toggleFocusMode() },
        {
          label: '打字机模式',
          type: 'check',
          checked: () => state.settings.typewriter,
          action: () => updateSetting({ typewriter: !state.settings.typewriter }),
        },
        { type: 'sep' },
        { label: '放大', accel: 'Ctrl+=', action: () => zoomFont(1) },
        { label: '缩小', accel: 'Ctrl+-', action: () => zoomFont(-1) },
        { label: '重置字号', action: () => updateSetting({ fontSize: 16 }) },
        { type: 'sep' },
        { label: '全屏', accel: 'F11', action: toggleFullscreen },
      ],
    },
    {
      label: '主题',
      items: () => [
        { label: '跟随系统', type: 'check', checked: () => state.settings.theme === 'system', action: () => updateSetting({ theme: 'system' }) },
        { label: '浅色', type: 'check', checked: () => state.settings.theme === 'light', action: () => updateSetting({ theme: 'light' }) },
        { label: '深色', type: 'check', checked: () => state.settings.theme === 'dark', action: () => updateSetting({ theme: 'dark' }) },
        { type: 'sep' },
        {
          type: 'submenu',
          label: '代码高亮（浅色）',
          items: () =>
            CODE_THEMES_LIGHT.map((t) => ({
              label: t,
              type: 'check',
              checked: () => state.settings.codeThemeLight === t,
              action: () => updateSetting({ codeThemeLight: t }),
            })),
        },
        {
          type: 'submenu',
          label: '代码高亮（深色）',
          items: () =>
            CODE_THEMES_DARK.map((t) => ({
              label: t,
              type: 'check',
              checked: () => state.settings.codeThemeDark === t,
              action: () => updateSetting({ codeThemeDark: t }),
            })),
        },
      ],
    },
    {
      label: '帮助',
      items: () => [
        { label: '快捷键', action: openShortcutsDialog },
        { type: 'sep' },
        { label: '关于 TyporaLite', action: () => openAboutDialog({ version: state.version, dataDir: state.dataDir }) },
      ],
    },
  ];
  createMenuBar($('#menu-root'), menus);
}

/* ------------------------------ 快捷键 ------------------------------ */
function bindShortcuts() {
  document.addEventListener(
    'keydown',
    (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

      if (e.key === 'F8') {
        e.preventDefault();
        toggleFocusMode();
        return;
      }
      if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }
      if (!mod) return;

      if (e.shiftKey) {
        if (key === 'o') {
          e.preventDefault();
          openFolderDialog();
        } else if (key === 's') {
          e.preventDefault();
          saveTabAs(activeTab());
        } else if (key === 'l') {
          e.preventDefault();
          setSidebarVisible(!state.settings.sidebarVisible);
        } else if (key === 'k') {
          e.preventDefault();
          insertCodeBlock();
        } else if (key === 'q') {
          e.preventDefault();
          toolbarClick('quote');
        } else if (key === '`') {
          e.preventDefault();
          toolbarClick('inline-code');
        } else if (key === '[') {
          e.preventDefault();
          toolbarClick('ordered-list');
        } else if (key === ']') {
          e.preventDefault();
          toolbarClick('list');
        } else if (e.key === 'Tab') {
          e.preventDefault();
          switchTabByOffset(-1);
        }
        return;
      }

      switch (key) {
        case 'n':
          e.preventDefault();
          newTab(true);
          break;
        case 'o':
          e.preventDefault();
          openFileDialog();
          break;
        case 's':
          e.preventDefault();
          saveTab(activeTab());
          break;
        case 'w':
          e.preventDefault();
          closeTab(state.activeId);
          break;
        case 'f':
          e.preventDefault();
          findBar.open(false);
          break;
        case 'h':
          e.preventDefault();
          findBar.open(true);
          break;
        case '/':
          e.preventDefault();
          toggleSourceMode();
          break;
        case ',':
          e.preventDefault();
          openSettings();
          break;
        case '=':
        case '+':
          e.preventDefault();
          zoomFont(1);
          break;
        case '-':
          e.preventDefault();
          zoomFont(-1);
          break;
        case '0':
          e.preventDefault();
          applyHeading(0);
          break;
        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
        case '6':
          e.preventDefault();
          applyHeading(Number(key));
          break;
        case 'Tab':
          e.preventDefault();
          switchTabByOffset(1);
          break;
        default:
          break;
      }
    },
    true
  );
}

/* ------------------------------ 界面事件 ------------------------------ */
function bindChromeEvents() {
  $('#btn-sidebar').addEventListener('click', () => setSidebarVisible(!state.settings.sidebarVisible));
  $('#btn-theme').addEventListener('click', () => {
    const order = ['light', 'dark', 'system'];
    const cur = state.settings.theme;
    const next = order[(order.indexOf(cur) + 1) % order.length];
    updateSetting({ theme: next });
    toast(next === 'system' ? '主题：跟随系统' : next === 'dark' ? '主题：深色' : '主题：浅色', 1200);
  });
  $('#btn-settings').addEventListener('click', openSettings);
  $('#tab-new').addEventListener('click', () => newTab(true));
  $('#status-mode').addEventListener('click', toggleSourceMode);
  $('#status-path').addEventListener('click', () => {
    const tab = activeTab();
    if (tab && tab.path) bridge.call('reveal_in_explorer', tab.path);
  });

  document.querySelectorAll('#sidebar-seg button').forEach((b) => {
    b.addEventListener('click', () => setSidebarTab(b.dataset.tab));
  });
  $('#btn-sidebar-folder').addEventListener('click', openFolderDialog);
  $('#btn-sidebar-refresh').addEventListener('click', () => fileTree.refresh());

  // 编辑区右键菜单
  const editorHost = $('#editor-host');
  editorHost.addEventListener('contextmenu', (e) => {
    const t = e.target;
    if (!t.closest || !t.closest('.vditor-ir, .vditor-sv, .vditor-wysiwyg')) return;
    e.preventDefault();
    e.stopPropagation();
    const target = t.closest('.vditor-ir :is(p,h1,h2,h3,h4,h5,h6)');
    showEditorContextMenu(e.clientX, e.clientY, target);
  });

  // 屏蔽其余区域的系统右键菜单（输入框除外）
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest && e.target.closest('input, textarea')) return;
    e.preventDefault();
  });

  // 侧边栏宽度拖拽
  const resizer = $('#sidebar-resizer');
  resizer.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = $('#sidebar').getBoundingClientRect().width;
    let finalW = startW;
    resizer.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    const onMove = (ev) => {
      finalW = Math.min(520, Math.max(180, startW + ev.clientX - startX));
      $('#sidebar').style.width = finalW + 'px';
    };
    const onUp = () => {
      resizer.classList.remove('dragging');
      document.body.style.cursor = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (Math.round(finalW) !== Math.round(startW)) updateSetting({ sidebarWidth: Math.round(finalW) });
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  // 系统主题变化
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (state.settings && state.settings.theme === 'system') applyAllSettings();
    });
  } catch (e) {
    /* ignore */
  }

  // 选中文字变化（专注模式）
  document.addEventListener('selectionchange', () => {
    if (state.focusMode) updateFocusBlock();
  });

  // 关闭确认钩子
  window.__hasDirty = () => state.tabs.some((t) => t.dirty);
  window.__promptClose = () => {
    const dirtyTabs = state.tabs.filter((t) => t.dirty);
    openModal({
      title: '未保存的更改',
      width: 440,
      body: `<div class="close-hint">有 <b>${dirtyTabs.length}</b> 个文档尚未保存，确定要退出吗？</div>`,
      footer: [
        { label: '取消' },
        {
          label: '不保存并退出',
          className: 'danger',
          onClick: () => {
            bridge.call('force_close');
          },
        },
        {
          label: '全部保存并退出',
          className: 'primary',
          onClick: async () => {
            for (const t of dirtyTabs) {
              const ok = await saveTab(t, { silent: true });
              if (!ok) return false;
            }
            bridge.call('force_close');
          },
        },
      ],
    });
  };
}

function openSettings() {
  openSettingsDialog({
    settings: state.settings,
    docName: basename(activeTab()?.path),
    dataDir: state.dataDir,
    onChange: (patch) => updateSetting(patch),
    openDataDir: () => bridge.call('reveal_in_explorer', state.dataDir),
  });
}

function bindScrollSpy() {
  const content = $('.vditor-content');
  if (!content) return;
  content.addEventListener(
    'scroll',
    () => {
      if (scrollThrottle || !outlineVisible()) return;
      scrollThrottle = setTimeout(() => {
        scrollThrottle = 0;
        syncOutlineActive();
      }, 120);
    },
    { passive: true, capture: true }
  );
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ------------------------------ 初始化 ------------------------------ */
async function init() {
  await waitForBridge();

  try {
    const sres = await apiGet('/api/settings');
    state.settings = sres.settings;
  } catch (e) {
    state.settings = {};
  }
  try {
    const info = await apiGet('/api/info');
    state.version = info.version || '1.0.0';
    state.dataDir = info.dataDir || '';
  } catch (e) {
    /* ignore */
  }

  outlineView = new OutlineView($('#sidebar-outline'), (item) => Editor.scrollToOutlineItem(vditor, item));
  fileTree = new FileTree($('#sidebar-files'), {
    onOpenFile: (p) => openFile(p),
    onOpenFolder: () => openFolderDialog(),
    onReveal: (p) => bridge.call('reveal_in_explorer', p),
    onFileCreated: (p) => openFile(p),
    onFileRenamed: handleFileRenamed,
    onFileDeleted: handleFileDeleted,
    onPinnedChange: (list) => updateSetting({ pinnedFiles: list }),
    onCopyPath: (p) => copyText(p),
  });
  fileTree.setPinned(state.settings.pinnedFiles || []);

  bindChromeEvents();

  vditor = await Editor.createEditor($('#editor-host'), {
    onInput: handleInput,
    onUpload: handleUpload,
    onLinkClick: handleLinkClick,
  });

  findBar = new FindBar(vditor, getEditorMarkdown);
  observeEditor();
  if (new URLSearchParams(location.search).has('debug')) window.__vditor = vditor;
  applyAllSettings();
  renderMenus();
  bindShortcuts();
  bindScrollSpy();

  // 恢复上次文件夹
  state.workspace = state.settings.lastFolder || '';
  fileTree.setRoot(state.workspace);

  // 打开启动参数中的文件
  let info = null;
  if (bridge.available()) {
    info = await bridge.call('get_info');
  }
  const startupFiles = (info && info.startupFiles) || [];
  state.ready = true;
  const openParam = new URLSearchParams(location.search).get('open');
  if (openParam) startupFiles.push(openParam);
  if (startupFiles.length) {
    for (const f of startupFiles.slice(0, 6)) {
      await openFile(f, { activate: false });
    }
    if (state.tabs.length) {
      state.activeId = null;
      activateTab(state.tabs[0].id);
    }
  }
  if (!state.tabs.length) {
    newTab(true);
  }
}

async function handleFileRenamed(oldPath, newPath, isDir) {
  let changed = false;
  for (const tab of state.tabs) {
    if (!tab.path) continue;
    if (isDir) {
      if (isUnder(oldPath, tab.path)) {
        tab.path = newPath + tab.path.slice(oldPath.length);
        tab.name = basename(tab.path);
        changed = true;
      }
    } else if (samePath(tab.path, oldPath)) {
      tab.path = newPath;
      tab.name = basename(newPath);
      changed = true;
    }
  }
  if (state.workspace && samePath(state.workspace, oldPath)) {
    state.workspace = newPath;
    fileTree.setRoot(newPath);
  }
  // 同步置顶列表中的路径
  const pinned = state.settings.pinnedFiles || [];
  if (pinned.length) {
    let pChanged = false;
    const next = pinned.map((p) => {
      if (isDir) {
        if (isUnder(oldPath, p)) {
          pChanged = true;
          return newPath + p.slice(oldPath.length);
        }
      } else if (samePath(p, oldPath)) {
        pChanged = true;
        return newPath;
      }
      return p;
    });
    if (pChanged) {
      updateSetting({ pinnedFiles: next });
      fileTree.setPinned(next);
    }
  }
  if (changed) {
    renderTabs();
    updateStatus();
    updateDocDir();
    fileTree.setActive(activeTab() ? activeTab().path : '');
  }
}

async function handleFileDeleted(path, isDir) {
  let changed = false;
  for (const tab of state.tabs) {
    if (!tab.path) continue;
    if (isDir ? isUnder(path, tab.path) : samePath(tab.path, path)) {
      tab.path = '';
      tab.name = tab.name.replace(/(\.md)?$/i, '') + '（已删除）';
      tab.dirty = true;
      changed = true;
    }
  }
  // 从置顶列表移除已删除的文件
  const pinned = state.settings.pinnedFiles || [];
  if (pinned.length) {
    const next = pinned.filter((p) => !(isDir ? isUnder(path, p) : samePath(p, path)));
    if (next.length !== pinned.length) {
      updateSetting({ pinnedFiles: next });
      fileTree.setPinned(next);
    }
  }
  if (changed) {
    renderTabs();
    updateStatus();
    updateDocDir();
    toast('文件已被删除，内容仍保留在编辑器中');
  }
}

init().catch((e) => {
  console.error(e);
  document.body.innerHTML = `<div style="padding:40px;font-family:sans-serif;color:#c00">TyporaLite 初始化失败：${escapeHtml(e && e.message ? e.message : String(e))}</div>`;
});
