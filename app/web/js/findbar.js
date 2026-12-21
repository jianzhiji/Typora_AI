// 查找 / 替换
import { toast } from './ui.js';

function escapeReg(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export class FindBar {
  constructor(vditor, getValue) {
    this.vditor = vditor;
    this.getValue = typeof getValue === 'function' ? getValue : () => this.vditor.getValue() || '';
    this.el = document.getElementById('findbar');
    this.input = document.getElementById('find-input');
    this.replaceRow = document.getElementById('replace-row');
    this.replaceInput = document.getElementById('replace-input');
    this.count = document.getElementById('find-count');
    this.isOpen = false;

    document.getElementById('find-prev').addEventListener('click', () => this.findNext(-1));
    document.getElementById('find-next').addEventListener('click', () => this.findNext(1));
    document.getElementById('find-close').addEventListener('click', () => this.close());
    document.getElementById('replace-one').addEventListener('click', () => this.replaceOne());
    document.getElementById('replace-all').addEventListener('click', () => this.replaceAll());

    this.input.addEventListener('input', () => {
      clearTimeout(this.countTimer);
      this.countTimer = setTimeout(() => this.updateCount(), 120);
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
    this.updateCount();
  }

  close() {
    clearTimeout(this.countTimer);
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

  updateCount() {
    clearTimeout(this.countTimer);
    const q = this.input.value;
    if (!q) {
      this.count.textContent = '';
      this.count.classList.remove('none');
      return 0;
    }
    const md = this.getValue() || '';
    let total = 0;
    for (let pos = md.indexOf(q); pos >= 0; pos = md.indexOf(q, pos + q.length)) total++;
    this.count.textContent = total ? `${total} 个匹配` : '无匹配';
    this.count.classList.toggle('none', total === 0);
    return total;
  }

  findNext(dir) {
    const q = this.input.value;
    if (!q) return;
    const mode = this.vditor.vditor.currentMode;
    if (mode === 'sv') {
      const ta = this.vditor.vditor.sv.element;
      let idx;
      if (dir > 0) {
        idx = ta.value.indexOf(q, ta.selectionEnd);
        if (idx < 0) idx = ta.value.indexOf(q);
      } else {
        idx = ta.value.lastIndexOf(q, ta.selectionStart - 1);
        if (idx < 0) idx = ta.value.lastIndexOf(q);
      }
      if (idx >= 0) {
        ta.focus();
        ta.setSelectionRange(idx, idx + q.length);
        const lh = parseFloat(getComputedStyle(ta).lineHeight) || 24;
        const line = ta.value.slice(0, idx).split('\n').length - 1;
        const container = ta.closest('.vditor-content');
        if (container) {
          const top = line * lh;
          if (top < container.scrollTop + 40 || top > container.scrollTop + container.clientHeight - 80) {
            container.scrollTop = Math.max(0, top - container.clientHeight / 2);
          }
        }
      }
      return;
    }
    this.vditor.focus();
    try {
      window.find(q, false, dir < 0, true, false, false, false);
    } catch (e) {
      /* ignore */
    }
  }

  replaceOne() {
    const q = this.input.value;
    if (!q) return;
    const r = this.replaceInput.value;
    const sel = this.getSelected();
    if (sel && sel.toLowerCase() === q.toLowerCase()) {
      try {
        this.vditor.updateValue(r);
      } catch (e) {
        toast('替换失败');
      }
      this.updateCount();
      this.findNext(1);
    } else {
      this.findNext(1);
    }
  }

  replaceAll() {
    const q = this.input.value;
    if (!q) return;
    const r = this.replaceInput.value;
    const md = this.getValue() || '';
    const parts = md.split(q);
    if (parts.length <= 1) {
      toast('没有可替换的内容');
      return;
    }
    const out = parts.join(r);
    this.vditor.setValue(out, true);
    this.updateCount();
    toast(`已替换 ${parts.length - 1} 处`);
  }
}
