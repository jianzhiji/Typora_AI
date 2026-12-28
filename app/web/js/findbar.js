// 查找 / 替换：支持区分大小写、全字匹配、正则表达式；即时渲染与源码模式共用一套匹配逻辑。
import { toast, openModal } from './ui.js';
import { scrollToOutlineItem } from './editor.js';

const BLOCK_SELECTOR = 'p,li,h1,h2,h3,h4,h5,h6,pre,td,th,blockquote';
const OPT_KEY = 'typoralite.findOptions';

function escapeReg(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function loadOptions() {
  try {
    const raw = JSON.parse(localStorage.getItem(OPT_KEY) || '{}');
    return {
      caseSensitive: !!raw.caseSensitive,
      wholeWord: !!raw.wholeWord,
      regex: !!raw.regex,
    };
  } catch (e) {
    return { caseSensitive: false, wholeWord: false, regex: false };
  }
}

function isHidden(el,seen) {
  if (!el) return false;
  if (seen.has(el)) return seen.get(el);
  const style = getComputedStyle(el);
  const hidden = el.hidden || style.display === 'none' || style.visibility === 'hidden' ||
    isHidden(el.parentElement,seen);
  seen.set(el,hidden);
  return hidden;
}

function positionInSegments(segments, pos, isEnd) {
  for (const seg of segments) {
    if (pos < seg.end || (isEnd && pos === seg.end)) {
      return { node: seg.node, offset: Math.min(pos - seg.start, seg.node.nodeValue.length) };
    }
  }
  const last = segments[segments.length - 1];
  return last ? { node: last.node, offset: last.node.nodeValue.length } : null;
}

function countMatches(re, text) {
  let count = 0;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    count++;
    if (m[0].length === 0) re.lastIndex++;
    if (count > 50000) break;
  }
  return count;
}

export class FindBar {
  constructor(vditor, getValue, handlers = {}) {
    this.vditor = vditor;
    this.getValue = typeof getValue === 'function' ? getValue : () => this.vditor.getValue() || '';
    this.handlers = handlers;
    this.el = document.getElementById('findbar');
    this.input = document.getElementById('find-input');
    this.replaceRow = document.getElementById('replace-row');
    this.replaceInput = document.getElementById('replace-input');
    this.count = document.getElementById('find-count');
    this.caseBtn = document.getElementById('find-case');
    this.wordBtn = document.getElementById('find-word');
    this.regexBtn = document.getElementById('find-regex');
    this.isOpen = false;
    this.options = loadOptions();
    this.matches = null;
    this.index = -1;
    this.mode = 'ir';

    document.getElementById('find-prev').addEventListener('click', () => this.findNext(-1));
    document.getElementById('find-next').addEventListener('click', () => this.findNext(1));
    document.getElementById('find-close').addEventListener('click', () => this.close());
    document.getElementById('replace-one').addEventListener('click', () => this.replaceOne());
    document.getElementById('replace-all').addEventListener('click', () => this.replaceAll());

    this.caseBtn.addEventListener('click', () => {
      this.options.caseSensitive = !this.options.caseSensitive;
      this.saveOptions();
      this.refreshMatches(true);
    });
    this.wordBtn.addEventListener('click', () => {
      this.options.wholeWord = !this.options.wholeWord;
      if (this.options.wholeWord) this.options.regex = false;
      this.saveOptions();
      this.refreshMatches(true);
    });
    this.regexBtn.addEventListener('click', () => {
      this.options.regex = !this.options.regex;
      if (this.options.regex) this.options.wholeWord = false;
      this.saveOptions();
      this.refreshMatches(true);
    });

    this.input.addEventListener('input', () => {
      this.matches = null;
      this.index = -1;
      clearTimeout(this.countTimer);
      this.countTimer = setTimeout(() => this.refreshMatches(true), 120);
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.findNext(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      } else if (e.key === 'h' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        this.replaceRow.classList.toggle('hidden');
        this.replaceInput.focus();
      }
    });
    this.replaceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.replaceOne();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });

    this.bindEditorInput();
    this.updateOptionButtons();
  }

  bindEditorInput() {
    const invalidate = () => {
      if (!this.isOpen) return;
      this.matches = null;
      clearTimeout(this.countTimer);
      this.countTimer = setTimeout(() => this.refreshMatches(false), 260);
    };
    try {
      this.vditor.vditor.ir.element.addEventListener('input', invalidate, true);
      this.vditor.vditor.sv.element.addEventListener('input', invalidate, true);
    } catch (e) {
      /* ignore */
    }
  }

  saveOptions() {
    this.options.regex = !!this.options.regex;
    try {
      localStorage.setItem(OPT_KEY, JSON.stringify(this.options));
    } catch (e) {
      /* ignore */
    }
    this.updateOptionButtons();
  }

  updateOptionButtons() {
    this.caseBtn.classList.toggle('active', this.options.caseSensitive);
    this.wordBtn.classList.toggle('active', this.options.wholeWord);
    this.regexBtn.classList.toggle('active', this.options.regex);
    this.wordBtn.disabled = false;
    this.caseBtn.title = this.options.caseSensitive ? '区分大小写（已开启）' : '区分大小写';
    this.wordBtn.title = this.options.wholeWord ? '全字匹配（已开启）' : '全字匹配';
    this.regexBtn.title = this.options.regex ? '正则表达式（已开启）' : '正则表达式';
  }

  buildRegex(global = true) {
    const q = this.input.value;
    if (!q) return null;
    let src = this.options.regex ? q : escapeReg(q);
    if (this.options.wholeWord && !this.options.regex) {
      src = `(?<![\\w\\u3400-\\u9fff])${src}(?![\\w\\u3400-\\u9fff])`;
    }
    const flags = (global ? 'g' : '') + (this.options.caseSensitive ? '' : 'i');
    try {
      return new RegExp(src, flags);
    } catch (e) {
      return e;
    }
  }

  open(showReplace = false) {
    this.isOpen = true;
    this.el.classList.remove('hidden');
    this.replaceRow.classList.toggle('hidden', !showReplace);
    const selected = this.getSelected();
    if (selected && !selected.includes('\n') && selected.length < 80) {
      this.input.value = selected;
    }
    this.input.focus();
    this.input.select();
    this.refreshMatches(true);
  }

  openWith(query, options = {}) {
    if (query) this.input.value = query;
    if (options) {
      this.options.caseSensitive = !!options.caseSensitive;
      this.options.regex = !!options.regex;
      this.options.wholeWord = !!options.wholeWord && !this.options.regex;
      this.saveOptions();
    }
    this.isOpen = true;
    this.el.classList.remove('hidden');
    this.replaceRow.classList.add('hidden');
    this.refreshMatches(true);
    this.findNext(1);
  }

  close() {
    clearTimeout(this.countTimer);
    this.textObserver?.disconnect();
    this.irGroups = null;
    this.matches = null;
    this.isOpen = false;
    this.el.classList.add('hidden');
    this.vditor.focus();
  }

  toggle(showReplace = false) {
    if (this.isOpen && !showReplace) this.close();
    else this.open(showReplace);
  }

  getSelected() {
    try {
      return this.vditor.getSelection() || '';
    } catch (e) {
      return '';
    }
  }

  currentMode() {
    try {
      return this.vditor.vditor.currentMode;
    } catch (e) {
      return 'ir';
    }
  }

  refresh() {
    this.refreshMatches(false);
  }

  refreshMatches(resetIndex = false) {
    const q = this.input.value;
    if (!q) {
      this.matches = [];
      this.index = -1;
      this.input.classList.remove('invalid');
      this.setCount('');
      return;
    }
    const re = this.buildRegex(true);
    if (!re || re instanceof Error) {
      this.matches = [];
      this.index = -1;
      this.input.classList.add('invalid');
      this.setCount('正则无效');
      return;
    }
    this.input.classList.remove('invalid');
    this.mode = this.currentMode();
    this.matches = this.mode === 'sv' ? this.collectSv(re) : this.collectIr(re);
    if (resetIndex) this.index = -1;
    if (this.index >= this.matches.length) this.index = this.matches.length - 1;
    this.updateCountLabel();
  }

  setCount(text, none = false) {
    this.count.textContent = text;
    this.count.classList.toggle('none', none);
  }

  updateCountLabel() {
    const n = this.matches ? this.matches.length : 0;
    if (!this.input.value) {
      this.setCount('');
      return;
    }
    if (!n) {
      this.setCount('无匹配', true);
      return;
    }
    this.setCount(this.index >= 0 ? `${this.index + 1}/${n}` : `${n} 个匹配`);
  }

  collectSv(re) {
    const ta = this.vditor.vditor.sv.element;
    const text = ta.value || '';
    const out = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      out.push({ start: m.index, end: m.index + m[0].length, matchText: m[0] });
      if (m[0].length === 0) re.lastIndex++;
      if (out.length > 50000) break;
    }
    return out;
  }

  // 连续修改搜索词时复用可见文本与节点位置。DOM 改动后，下一次查询重新建立索引。
  indexIr() {
    const root = this.vditor.vditor.ir.element;
    if (!root) return [];
    if (!this.textObserver) {
      this.textObserver = new MutationObserver(()=>{this.irGroups = null;});
    }
    if (this.irGroups && !this.textObserver.takeRecords().length) return this.irGroups;
    this.textObserver.observe(root, {subtree:true,childList:true,characterData:true,
      attributeFilter:['class','style','hidden','data-type']});
    const content = root.querySelector(':scope > .vditor-reset') || root;
    const groups = new Map();
    const visibility = new WeakMap();
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('[data-type="code-block"] > .vditor-ir__marker--pre > code')) return NodeFilter.FILTER_ACCEPT;
        if (parent.closest('.vditor-ir__preview, .vditor-ir__marker, .vditor-ir__marker--info, .vditor-copy, script, style')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (!parent.closest('.chapter-hidden') && isHidden(parent,visibility)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      const block = parent.closest(BLOCK_SELECTOR) || content;
      let group = groups.get(block);
      if (!group) {
        group = { block, segments: [], text: '' };
        groups.set(block, group);
      }
      const start = group.text.length;
      group.text += node.nodeValue;
      group.segments.push({ node, start, end: start + node.nodeValue.length });
    }
    this.irGroups = Array.from(groups.values());
    return this.irGroups;
  }

  collectIr(re) {
    const out = [];
    for (const group of this.indexIr()) {
      if (!group.text) continue;
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(group.text))) {
        const s = positionInSegments(group.segments, m.index, false);
        const e = positionInSegments(group.segments, m.index + m[0].length, true);
        if (s && e) {
          out.push({
            block: group.block,
            startNode: s.node,
            startOffset: s.offset,
            endNode: e.node,
            endOffset: e.offset,
            matchText: m[0], segments:group.segments, start:m.index, end:m.index+m[0].length,
          });
        }
        if (m[0].length === 0) re.lastIndex++;
        if (out.length > 50000) break;
      }
      if (out.length > 50000) break;
    }
    return out;
  }

  selectMatch(m) {
    if (!m) return;
    if (m.block?.closest('.chapter-hidden')) this.handlers.reveal?.();
    if (this.mode === 'sv') {
      const ta = this.vditor.vditor.sv.element;
      ta.focus();
      ta.setSelectionRange(m.start, m.end);
      const line = ta.value.slice(0, m.start).split('\n').length - 1;
      scrollToOutlineItem(this.vditor,{line});
      ta.setSelectionRange(m.start,m.end);
      return;
    }
    try {
      this.vditor.focus();
      const range = document.createRange();
      range.setStart(m.startNode, m.startOffset);
      range.setEnd(m.endNode, m.endOffset);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const target = m.block.closest('[data-type="code-block"]') || m.block;
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
    } catch (e) {
      /* ignore */
    }
  }

  findNext(dir) {
    const q = this.input.value;
    if (!q) return;
    if (!this.matches) this.refreshMatches(false);
    const n = this.matches.length;
    if (!n) {
      this.updateCountLabel();
      return;
    }
    if (this.index < 0) {
      this.index = dir > 0 ? 0 : n - 1;
    } else {
      this.index = (this.index + dir + n) % n;
    }
    this.selectMatch(this.matches[this.index]);
    this.updateCountLabel();
  }

  replacementFor(m) {
    const repl = this.replaceInput.value;
    if (!this.options.regex || repl.indexOf('$') < 0) return repl;
    try {
      const re = this.buildRegex(false);
      if (re && !(re instanceof Error)) return m.matchText.replace(re, repl);
    } catch (e) {
      /* ignore */
    }
    return repl;
  }

  replaceOne() {
    const q = this.input.value;
    if (!q) return;
    this.refreshMatches(false);
    if (!this.matches.length) {
      this.findNext(1);
      return;
    }
    if (this.index < 0) this.index = 0;
    const m = this.matches[this.index];
    const repl = this.replacementFor(m);
    const was = this.index;

    if (this.mode === 'sv') {
      const ta = this.vditor.vditor.sv.element;
      ta.setRangeText(repl, m.start, m.end, 'end');
      ta.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: repl }));
    } else {
      if (m.block.closest('[data-type="code-block"]')) return this.replaceVisible([m]);
      this.selectMatch(m);
      let ok = false;
      try {
        ok = repl ? document.execCommand('insertText', false, repl) : document.execCommand('delete', false);
      } catch (e) {
        /* ignore */
      }
      if (!ok) {
        try {
          this.vditor.deleteValue();
          if (repl) this.vditor.insertValue(repl);
        } catch (e) {
          /* ignore */
        }
      }
    }

    this.matches = null;
    this.refreshMatches(false);
    this.index = Math.min(was - 1, this.matches.length - 1);
    this.findNext(1);
  }

  replaceAll() {
    const q = this.input.value;
    if (!q) return;
    const re = this.buildRegex(true);
    if (!re || re instanceof Error) {
      this.input.classList.add('invalid');
      this.setCount('正则无效');
      return;
    }
    const repl = this.replaceInput.value;
    const mode = this.currentMode();
    if (mode === 'sv') {
      const ta = this.vditor.vditor.sv.element;
      const total = countMatches(re, ta.value || '');
      if (!total) {
        toast('没有可替换的内容');
        return;
      }
      ta.value = this.options.regex ? ta.value.replace(re, repl) : ta.value.replace(re, () => repl);
      ta.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
      this.matches = null;
      this.refreshMatches(true);
      toast(`已替换 ${total} 处`);
      return;
    }

    this.refreshMatches(true);
    const matches = this.matches;
    if (!matches.length) return toast('没有可替换的内容');
    const before = this.getValue();
    const preview = document.createElement('pre');
    preview.className = 'version-preview';
    preview.textContent = matches.slice(0,10).map(m=>m.matchText+' → '+this.replacementFor(m)).join('\n');
    openModal({title:'替换 '+matches.length+' 处匹配 · 保留链接地址和图片路径',body:preview,footer:[
      {label:'取消'}, {label:'确认替换',className:'primary',onClick:()=>{
        if (this.getValue() !== before) return toast('文档已变更，请重新查找');
        this.replaceVisible(matches);
      }}
    ]});
  }

  replaceVisible(matches) {
    // 在副本上逆序修改文本，保留跨行内样式的标记和链接目标。
    const root = this.vditor.vditor.ir.element;
    const copy = root.cloneNode(true);
    const a = document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const b = document.createTreeWalker(copy,NodeFilter.SHOW_TEXT);
    const nodes = new Map();
    while (a.nextNode()) nodes.set(a.currentNode,b.nextNode());
    for (const m of matches.slice().reverse()) {
      if (!nodes.has(m.startNode)) return toast('内容已更新，请重新查找');
      const repl = this.replacementFor(m);
      for (const seg of m.segments) {
        if (seg.end<=m.start || seg.start>=m.end) continue;
        nodes.get(seg.node).replaceData(Math.max(0,m.start-seg.start),
          Math.min(m.end,seg.end)-Math.max(m.start,seg.start),seg.node===m.startNode?repl:'');
      }
      if (m.start===m.end) nodes.get(m.startNode).insertData(m.startOffset,repl);
    }
    const md = this.vditor.vditor.lute.VditorIRDOM2Md(copy.innerHTML);
    this.handlers.applyText(md);
    this.refreshMatches(true);
    toast('已替换 '+matches.length+' 处，可按 Ctrl+Z 撤销');
  }
}
