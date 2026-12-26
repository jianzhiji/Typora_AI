// Vditor 编辑器封装
export const VENDOR_CDN = './vendor/vditor';
export const THEME_PATH = './themes';

// Vditor 的输入回调、查找和保存都用同一 Lute 实例做 IR → Markdown 转换。
// 复用它已经读取的 HTML，避免额外读取 DOM。仅在输入完全相同时复用上一次结果。
function cacheLastConversion(lute) {
  if (typeof lute?.VditorIRDOM2Md !== 'function') return;
  const convert = lute.VditorIRDOM2Md.bind(lute);
  let last = null;
  lute.VditorIRDOM2Md = (html) => {
    if (last && last.html === html) return last.md;
    const md = convert(html);
    last = { html, md };
    return md;
  };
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
        cacheLastConversion(vditor.vditor.lute);
        finish(vditor);
        handlers.onReady && handlers.onReady(vditor);
      },
    });
    setTimeout(() => finish(vditor), 15000);
  });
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
      const clone = el.cloneNode(true);
      clone.querySelectorAll('.vditor-ir__marker').forEach((m) => m.remove());
      const text = (clone.textContent || '').trim();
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
