// Vditor 编辑器封装
export const VENDOR_CDN = './vendor/vditor';
export const THEME_PATH = './themes';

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
      image: { isPreview: true },
      input: (v) => handlers.onInput && handlers.onInput(v),
      focus: (v) => handlers.onFocus && handlers.onFocus(v),
      blur: (v) => handlers.onBlur && handlers.onBlur(v),
      keydown: (e) => handlers.onKeydown && handlers.onKeydown(e),
      select: (v) => handlers.onSelect && handlers.onSelect(v),
      after: () => {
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

export function extractOutline(vditor) {
  const list = [];
  try {
    const mode = vditor.vditor.currentMode;
    if (mode === 'sv') {
      const md = vditor.getValue() || '';
      const lines = md.split('\n');
      let inFence = false;
      lines.forEach((line, i) => {
        if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
        if (inFence) return;
        const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
        if (m) list.push({ level: m[1].length, text: m[2], line: i });
      });
      return list;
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
      item.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (typeof item.line === 'number') {
      const ta = vditor.vditor.sv.element;
      if (ta) {
        const lines = (ta.value || '').split('\n');
        let pos = 0;
        for (let i = 0; i < item.line && i < lines.length; i++) pos += lines[i].length + 1;
        ta.focus();
        ta.setSelectionRange(pos, pos);
        const lineHeight = parseFloat(getComputedStyle(ta).lineHeight) || 24;
        const container = ta.closest('.vditor-content') || ta.parentElement;
        if (container) container.scrollTop = Math.max(0, item.line * lineHeight - container.clientHeight / 2);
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
