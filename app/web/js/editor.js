// Vditor 编辑器封装
export const VENDOR_CDN = './vendor/vditor';
export const THEME_PATH = './themes';

// 输入回调和保存共用最近一次 IR → Markdown 转换。只接受 HTML 完全相同的结果。
function cacheLastConversion(editor) {
  const {lute, ir, options} = editor;
  if (typeof lute?.VditorIRDOM2Md !== 'function') return;
  const convert = lute.VditorIRDOM2Md.bind(lute);
  let last = null;
  let worker, idleTimer, inputTimer, pending;
  let disabled = typeof Worker === 'undefined';

  function release() {
    clearTimeout(idleTimer);
    worker?.terminate();
    worker = pending = null;
  }
  function fallback() {
    disabled = true;
    release();
  }
  // 长文档只保留一个后台任务。结果不触碰文档状态；调用方仍按完整 HTML 比对，
  // 切换文档、再次编辑或抢先手动保存时即使任务未完成也能同步得到最新原文。
  function prepareWorker() {
    if (worker || disabled) return;
    try {
      worker = new Worker(new URL('./markdown-worker.js',import.meta.url));
      worker.onerror = event=>{event.preventDefault();fallback();};
      worker.onmessage = ({data})=>{
        if (typeof data==='string' && pending) last = {html:pending, md:data};
        pending = null;
      };
      worker.postMessage({options:{
        markdown:options.preview.markdown, inlineDigit:options.preview.math.inlineDigit,
        emoji:options.hint.emoji, emojiPath:options.hint.emojiPath,
      }});
      idleTimer = setTimeout(release, 45000);
    } catch { fallback(); }
  }
  function precompute() {
    if (!worker || pending || editor.currentMode!=='ir' || ir.composingLock) return;
    const html = ir.element.innerHTML;
    if (html.length<60000 || html.length>5000000 || html===last?.html) return;
    try {
      pending = html;
      worker.postMessage({html});
      clearTimeout(idleTimer);
      idleTimer = setTimeout(release, 45000);
    } catch { fallback(); }
  }
  function queueConversion(event) {
    clearTimeout(inputTimer);
    if (!disabled && !event.isComposing && ir.element.childElementCount>=120) {
      prepareWorker();
      inputTimer = setTimeout(precompute, 190);
    }
  }
  ir.element.addEventListener('input',queueConversion);
  ir.element.addEventListener('compositionend',queueConversion);
  lute.VditorIRDOM2Md = (html) => {
    if (last && last.html === html) return last.md;
    const md = convert(html);
    last = { html, md };
    return md;
  };
}

// 侧栏由 OutlineView 管理。Vditor 在每次输入时还会重建一份隐藏的标题树，
// 只有文中使用 [TOC] 或启用内置预览 / 大纲时才需要它。
function skipUnusedOutline(editor) {
  const outline = editor.outline;
  if (typeof outline?.render !== 'function') return;
  const render = outline.render.bind(outline);
  outline.render = function (e) {
    if (e.currentMode === 'ir' && !e.options.outline.enable &&
        e.preview.element.style.display !== 'block' &&
        !e.ir.element.querySelector('[data-type="toc-block"]')) return '';
    return render(e);
  };
}

// 只缓存从原文首次生成的 IR，不缓存编辑中的 DOM、光标、折叠状态或图片路由。
// 最多保留四篇，按 UTF-16 估算总计不超过 8 MiB。
const renderCache = new Map();
let cachedChars = 0;
export function forgetDocument(id) {
  const item = renderCache.get(id);
  if (item) {
    cachedChars -= item.md.length + item.html.length;
    renderCache.delete(id);
  }
}

export function loadDocument(vditor, tab) {
  const md = tab.content || '';
  const e = vditor.vditor;
  const convert = e.lute.Md2VditorIRDOM;
  const previous = renderCache.get(tab.id);
  forgetDocument(tab.id);
  const cacheable = md.length >= 4096 && md.length < 4194304 &&
    e.currentMode === 'ir' && typeof convert === 'function';
  if (cacheable) {
    e.lute.Md2VditorIRDOM = function (source) {
      if (source !== md) return convert.call(this,source);
      const html = previous?.md === md ? previous.html : convert.call(this,source);
      const size = md.length + html.length;
      if (size <= 4194304) {
        while (renderCache.size >= 4 || cachedChars + size > 4194304)
          forgetDocument(renderCache.keys().next().value);
        renderCache.set(tab.id,{md,html});
        cachedChars += size;
      }
      return html;
    };
  }
  try {
    vditor.setValue(md,true);
    // setValue(..., true) 已同步建立撤销基线。取消它又排入的无输入回调任务，
    // 否则 800ms 后会为刚打开、没有修改的文档反向转换一次全文。
    if (e.currentMode === 'ir' && !e.options.cache.enable && !e.options.counter.enable && !e.devtools) {
      clearTimeout(e.ir.processTimeoutId);
    }
  } finally {
    if (cacheable) e.lute.Md2VditorIRDOM = convert;
  }
}

export function createEditor(host, handlers = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    const vditor = new Vditor(host, {
      cdn: VENDOR_CDN,
      lang: 'zh_CN',
      mode: 'ir',
      icon: 'ant',
      theme: 'classic',
      height: '100%',
      width: 'auto',
      minHeight: '100%',
      placeholder: '开始书写…',
      cache: { enable: false },
      value: '',
      outline: { enable: false, position: 'left' },
      counter: { enable: false },
      toolbar: ['edit-mode', 'headings', 'bold', 'italic', 'strike', 'link', 'list', 'ordered-list', 'check', 'line', 'quote', 'code', 'inline-code', 'upload', 'table', 'emoji'],
      toolbarConfig: { hide: true, pin: true },
      preview: {
        delay: 120,
        maxWidth: 860,
        mode: 'editor',
        theme: {
          current: 'typora-light',
          path: THEME_PATH,
          list: { 'typora-light': '浅色', 'typora-dark': '深色' },
        },
        hljs: { enable: true, style: 'github', lineNumber: false },
        math: { engine: 'KaTeX', inlineDigit: true },
        markdown: {
          autoSpace: true,
          inlineMath: true,
          mark: true,
          sup: true,
          sub: true,
          footnotes: true,
          callout: true,
          sanitize: true,
          codeBlockPreview: true,
          mathBlockPreview: true,
        },
        actions: [],
      },
      hint: { emojiPath: VENDOR_CDN + '/dist/images/emoji' },
      upload: {
        accept: 'image/*',
        multiple: true,
        handler: handlers.onUpload || undefined,
      },
      link: {
        click: (el) => handlers.onLinkClick && handlers.onLinkClick(el),
      },
      image: { isPreview: false },
      input: handlers.onInput,
      // Vditor 会为 focus / blur 回调序列化全文，未使用时必须保持为空。
      focus: handlers.onFocus,
      blur: handlers.onBlur,
      keydown: handlers.onKeydown,
      select: handlers.onSelect,
      after: () => {
        cacheLastConversion(vditor.vditor);
        skipUnusedOutline(vditor.vditor);
        finish(vditor);
        handlers.onReady && handlers.onReady(vditor);
      },
    });
    setTimeout(() => finish(vditor), 15000);
  });
}

// 主题样式异步加载，会改变段落高度并触发浏览器滚动锚定。
// 只在启动时需要恢复阅读位置时等待，加载失败也允许继续打开文档。
export function waitForTheme() {
  return Promise.all(['vditorContentTheme','vditorHljsStyle'].map(id => {
    const link = document.getElementById(id);
    if (!link || link.sheet) return;
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer);
        link.removeEventListener('load',done);
        link.removeEventListener('error',done);
        resolve();
      };
      const timer = setTimeout(done,1000);
      link.addEventListener('load',done);
      link.addEventListener('error',done);
    });
  }));
}

export function switchMode(vditor, mode) {
  try {
    const el = vditor.vditor.toolbar.elements['edit-mode'];
    const btn = el && el.querySelector(`button[data-mode="${mode}"]`);
    if (btn) {
      btn.click();
      return true;
    }
  } catch (e) {
    console.error('switchMode failed', e);
  }
  return false;
}

export function currentMode(vditor) {
  try {
    return vditor.vditor.currentMode;
  } catch (e) {
    return 'ir';
  }
}

export function applyTheme(vditor, dark, codeTheme) {
  try {
    vditor.setTheme(
      dark ? 'dark' : 'classic',
      dark ? 'typora-dark' : 'typora-light',
      codeTheme,
      THEME_PATH
    );
  } catch (e) {
    console.error('applyTheme failed', e);
  }
}

export function setWidth(vditor, px) {
  try {
    vditor.options.preview.maxWidth = Number(px) || 860;
    window.dispatchEvent(new Event('resize'));
  } catch (e) {
    /* ignore */
  }
}

export function sourceHeadings(lines) {
  const out = [];
  let fence = null;
  lines.forEach((line,i)=>{
    if (fence) {
      if (fence.test(line)) fence = null;
      return;
    }
    const f = /^ {0,3}(\x60{3,}|~{3,})/.exec(line);
    if (f) {
      fence = new RegExp('^ {0,3}'+f[1][0]+'{'+f[1].length+',}\\s*$');
      return;
    }
    const m = /^ {0,3}(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (m) out.push({level:m[1].length,text:m[2].replace(/\s+#+$/,''),line:i});
  });
  return out;
}

export function extractOutline(vditor) {
  const list = [];
  try {
    const mode = vditor.vditor.currentMode;
    if (mode === 'sv') {
      const md = vditor.vditor.sv.element.value;
      const lines = md.split('\n');
      return sourceHeadings(lines);
    }
    const root = vditor.vditor.ir.element;
    if (!root) return list;
    const pre = root.querySelector(':scope > .vditor-reset') || root;
    pre.querySelectorAll(':scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6').forEach((el) => {
      const text = headingText(el).trim();
      if (text) {
        list.push({
          level: Number(el.tagName.slice(1)),
          text,
          block: el.getAttribute('data-block'),
          el,
        });
      }
    });
  } catch (e) {
    /* ignore */
  }
  return list;
}

function headingText(node) {
  let result = '';
  for (let child=node.firstChild; child; child=child.nextSibling) {
    if (child.nodeType===Node.TEXT_NODE) result += child.data;
    else if (!child.classList?.contains('vditor-ir__marker')) result += headingText(child);
  }
  return result;
}

export function scrollToOutlineItem(vditor, item) {
  try {
    if (item.el && item.el.isConnected) {
      item.el.scrollIntoView({ behavior: 'instant', block: 'start', inline: 'nearest' });
      return;
    }
    if (typeof item.line === 'number') {
      const ta = vditor.vditor.sv.element;
      if (ta) {
        const text = ta.value;
        let pos = 0;
        for (let i = 0; i < item.line; i++) {
          const end = text.indexOf('\n', pos);
          if (end < 0) return;
          pos = end + 1;
        }
        ta.focus({ preventScroll: true });
        ta.setSelectionRange(pos, pos);
        // 源码区会自动折行，用相同宽度和排版测量标题前的实际高度。
        const mirror = document.createElement('div');
        const style = getComputedStyle(ta);
        mirror.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;top:0;left:0';
        for (const key of ['font', 'lineHeight', 'letterSpacing', 'whiteSpace', 'wordBreak', 'overflowWrap', 'tabSize']) {
          mirror.style[key] = style[key];
        }
        mirror.style.width = (ta.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) + 'px';
        mirror.textContent = text.slice(0, pos);
        ta.parentElement.appendChild(mirror);
        const top = mirror.offsetHeight;
        mirror.remove();
        ta.scrollTo({ top, behavior: 'instant' });
      }
    }
  } catch (e) {
    /* ignore */
  }
}

export function countStats(md) {
  if (!md) return { words: 0, chars: 0, lines: 0 };
  const cjk = (md.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length;
  const words = (md.match(/[A-Za-z0-9_]+(?:['’-][A-Za-z0-9_]+)*/g) || []).length;
  const chars = md.replace(/\s/g, '').length;
  const lines = md.length ? md.split('\n').length : 0;
  return { words: cjk + words, chars, lines };
}

// 只解析首个非空行。独立的 Lute 实例不会按编辑器的排版设置给中英文加空格。
export function suggestFileName(md, fallback = '未命名.md') {
  const line = (md || '').trimStart().split(/[\r\n]/, 1)[0];
  if (!line) return fallback;
  const template = document.createElement('template');
  template.innerHTML = window.Lute.New().Md2HTML(line);
  const ext = fallback.match(/\.(?:md|markdown|mdown|mkd|mdx|txt)$/i)?.[0] || '.md';
  let title = template.content.textContent
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (title.toLowerCase().endsWith(ext.toLowerCase())) title = title.slice(0, -ext.length);
  // 留出路径空间，并避开 Windows 保留名、尾部句点和截断的代理对。
  title = title.slice(0, 120).replace(/[\ud800-\udbff]$/, '').replace(/[. ]+$/, '');
  if (!title) return fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(title)) title = '_' + title;
  return title + ext;
}

export function plainText(md) {
  // 简单去 Markdown 标记，用于「导出纯文本」
  return (md || '')
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/^```[^\n]*\n?/, '').replace(/```$/, ''))
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*([-*_]\s*){3,}$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
