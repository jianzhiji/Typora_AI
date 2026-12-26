// 设置 / 关于 / 快捷键 对话框
import { openModal, icon } from './ui.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function makeRow(label, desc, control) {
  const row = el('div', 'setting-row');
  const left = el('div', 'label');
  left.append(el('b', '', label));
  if (desc) left.append(el('small', '', desc));
  const right = el('div', 'setting-control');
  right.append(control);
  row.append(left, right);
  return row;
}

function makeSeg(options, value, onPick) {
  const seg = el('div', 'seg');
  for (const o of options) {
    const b = el('button', o.value === value ? 'active' : '', o.label);
    b.type = 'button';
    b.onclick = () => {
      seg.querySelectorAll('button').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      onPick(o.value);
    };
    seg.append(b);
  }
  return seg;
}

function makeSwitch(value, onToggle) {
  const b = el('button', 'switch' + (value ? ' on' : ''));
  b.type = 'button';
  b.onclick = () => {
    const on = !b.classList.contains('on');
    b.classList.toggle('on', on);
    onToggle(on);
  };
  return b;
}

function makeRange(min, max, step, value, fmt, onInput) {
  const wrap = el('div', 'setting-control');
  const input = el('input', 'range');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  const val = el('span', 'range-val', fmt(value));
  input.oninput = () => {
    const v = Number(input.value);
    val.textContent = fmt(v);
    onInput(v);
  };
  wrap.append(input, val);
  return wrap;
}

export function openSettingsDialog(ctx) {
  const s = ctx.settings;
  const wrap = el('div', 'settings-wrap');

  const addSection = (title) => {
    const sec = el('div', 'settings-section');
    if (title) sec.append(el('div', 'settings-title', title));
    wrap.append(sec);
    return sec;
  };

  // 外观
  const secAppearance = addSection('外观');
  secAppearance.append(
    makeRow(
      '主题',
      '界面与文档的配色方案',
      makeSeg(
        [
          { value: 'system', label: '跟随系统' },
          { value: 'light', label: '浅色' },
          { value: 'dark', label: '深色' },
        ],
        s.theme,
        (v) => ctx.onChange({ theme: v })
      )
    ),
    makeRow(
      '编辑器宽度',
      '正文内容区域的最大宽度',
      makeRange(560, 1200, 20, s.editorWidth, (v) => v + ' px', (v) => ctx.onChange({ editorWidth: v }, true))
    ),
    makeRow(
      '字体大小',
      '正文字号',
      makeRange(12, 24, 1, s.fontSize, (v) => v + ' px', (v) => ctx.onChange({ fontSize: v }, true))
    ),
    makeRow(
      '行高',
      '正文行间距',
      makeRange(1.4, 2.2, 0.02, s.lineHeight, (v) => v.toFixed(2), (v) => ctx.onChange({ lineHeight: v }, true))
    )
  );

  // 编辑
  const secEdit = addSection('编辑');
  secEdit.append(
    makeRow(
      '自动保存',
      '输入停止后自动写入文件',
      makeSwitch(s.autoSave, (v) => ctx.onChange({ autoSave: v }))
    ),
    makeRow(
      '打字机模式',
      '输入时始终让光标保持在屏幕中央',
      makeSwitch(s.typewriter, (v) => ctx.onChange({ typewriter: v }))
    ),
    makeRow(
      '拼写检查',
      '使用系统拼写检查（主要针对英文）',
      makeSwitch(s.spellcheck, (v) => ctx.onChange({ spellcheck: v }))
    )
  );

  // 文件
  const secFiles = addSection('文件');
  const folderInput = el('input', 'field-input');
  folderInput.type = 'text';
  folderInput.value = s.imageFolder || '';
  folderInput.placeholder = (ctx.docName || '文档名').replace(/(.+)\.[^.]+$/, '$1') + '.assets';
  folderInput.title = folderInput.placeholder;
  folderInput.style.width = '220px';
  folderInput.style.height = '30px';
  folderInput.spellcheck = false;
  folderInput.onchange = () => {
    const v = folderInput.value.trim();
    folderInput.value = v;
    ctx.onChange({ imageFolder: v });
  };
  secFiles.append(
    makeRow('图片保存文件夹', '留空时，图片自动保存到文档同目录下的「文档名.assets」文件夹', folderInput),
    makeRow(
      '侧边栏',
      '显示左侧文件树 / 大纲面板',
      makeSwitch(s.sidebarVisible, (v) => ctx.onChange({ sidebarVisible: v }))
    ),
    makeRow(
      '数据目录',
      ctx.dataDir || '',
      (() => {
        const b = el('button', 'btn', '打开');
        b.type = 'button';
        b.onclick = () => ctx.openDataDir && ctx.openDataDir();
        return b;
      })()
    )
  );

  openModal({
    title: '设置',
    width: 560,
    body: wrap,
    footer: [{ label: '完成', className: 'primary' }],
  });
}

const SHORTCUTS = [
  ['新建标签页', 'Ctrl + N'],
  ['重新打开关闭的标签页', 'Ctrl + Shift + T'],
  ['跳转到双向链接', 'Ctrl + 单击 [[文档名]]'],
  ['打开文件', 'Ctrl + O'],
  ['打开文件夹', 'Ctrl + Shift + O'],
  ['快速打开', 'Ctrl + P'],
  ['在文件夹中搜索', 'Ctrl + Shift + F'],
  ['保存', 'Ctrl + S'],
  ['另存为', 'Ctrl + Shift + S'],
  ['关闭标签页', 'Ctrl + W'],
  ['查找', 'Ctrl + F'],
  ['替换', 'Ctrl + H'],
  ['源码模式 / 即时渲染', 'Ctrl + /'],
  ['标题 1 ~ 6', 'Ctrl + 1 … 6'],
  ['正文段落', 'Ctrl + 0'],
  ['加粗 / 斜体', 'Ctrl + B / Ctrl + I'],
  ['插入链接', 'Ctrl + K'],
  ['行内代码', 'Ctrl + Shift + `'],
  ['代码块', 'Ctrl + Shift + K'],
  ['引用', 'Ctrl + Shift + Q'],
  ['有序 / 无序列表', 'Ctrl + Shift + [ / ]'],
  ['专注模式', 'F8'],
  ['全屏', 'F11'],
  ['切换侧边栏', 'Ctrl + Shift + L'],
  ['放大 / 缩小字号', 'Ctrl + = / Ctrl + -'],
  ['恢复默认字号', 'Ctrl + 0（按住 Alt）'],
  ['设置', 'Ctrl + ,'],
];

export function openShortcutsDialog() {
  const grid = el('div', 'keys-grid');
  for (const [name, key] of SHORTCUTS) {
    const row = el('div', 'keys-row');
    row.append(el('span', '', name), el('span', '', key));
    grid.append(row);
  }
  openModal({
    title: '快捷键',
    width: 620,
    body: grid,
    footer: [{ label: '关闭', className: 'primary' }],
  });
}

export function openAboutDialog(info = {}) {
  const wrap = el('div', 'about');
  const hero = el('div', 'about-hero');
  hero.innerHTML = `<svg><use href="#i-logo"/></svg>
    <div><div class="about-name">TyporaLite</div><div class="about-ver">版本 ${info.version || '1.0.0'} · 轻量高效的 Markdown 编辑器</div></div>`;
  const desc = el('div', 'about-desc', '一款即时渲染（所见即所得）的本地 Markdown 编辑器：边写边看排版效果，专注书写本身。');
  const list = el('ul', 'about-list');
  [
    '即时渲染：像 Typora 一样所见即所得，光标所在处显示 Markdown 标记',
    '完整语法：标题、表格、任务列表、代码高亮、数学公式（KaTeX）、Mermaid 图表',
    '文件管理：文件夹文件树、多标签页、最近文件、自动保存',
    '专注写作：专注模式、打字机模式、大纲导航、查找替换',
    '导出分享：HTML、PDF、Markdown、纯文本',
    '轻量高效：基于系统 WebView2，离线可用，启动迅速，占用低',
  ].forEach((t) => list.append(el('li', '', t)));
  const foot = el('div', 'about-foot', '数据目录：' + (info.dataDir || '') + '　·　内核：Vditor / Lute');
  wrap.append(hero, desc, list, foot);
  openModal({
    title: '关于',
    width: 520,
    body: wrap,
    footer: [{ label: '好的', className: 'primary' }],
  });
}
