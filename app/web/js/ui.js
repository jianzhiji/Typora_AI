// 通用 UI：toast / 模态框 / 菜单栏 / 右键菜单
export function icon(name, cls = '') {
  return `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
}

export function toast(msg, duration = 2200) {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, duration);
}

/* ------------------------------ 模态框 ------------------------------ */
export function openModal({ title = '', body = '', footer = [], width = 520, onClose = null, showClose = true }) {
  const root = document.getElementById('modal-root');
  const prev = root.firstElementChild;
  const modal = document.createElement('div');
  modal.className = 'modal';
  if (width) modal.style.width = width + 'px';

  const header = document.createElement('div');
  header.className = 'modal-header';
  const titleEl = document.createElement('span');
  titleEl.className = 'modal-title';
  titleEl.textContent = title;
  header.appendChild(titleEl);
  if (showClose) {
    const closeBtn = document.createElement('button');
    closeBtn.className = 'icon-btn sm modal-close';
    closeBtn.innerHTML = icon('x');
    closeBtn.addEventListener('click', () => close());
    header.appendChild(closeBtn);
  }

  const bodyEl = document.createElement('div');
  bodyEl.className = 'modal-body';
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body instanceof Node) bodyEl.appendChild(body);

  const footerEl = document.createElement('div');
  footerEl.className = 'modal-footer';

  modal.append(header, bodyEl, footerEl);
  root.innerHTML = '';
  root.appendChild(modal);
  root.classList.add('open');

  let closed = false;
  function close(result) {
    if (closed) return;
    closed = true;
    if (modal.parentElement === root) {
      root.classList.remove('open');
      root.innerHTML = '';
    }
    document.removeEventListener('keydown', onKey, true);
    onClose && onClose(result);
  }
  function onKey(e) {
    if (!modal.isConnected) {
      document.removeEventListener('keydown', onKey, true);
      return;
    }
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  }
  document.addEventListener('keydown', onKey, true);

  for (const f of footer) {
    if (!f) continue;
    if (f.spacer) {
      const sp = document.createElement('div');
      sp.className = 'spacer';
      footerEl.appendChild(sp);
      continue;
    }
    const btn = document.createElement('button');
    btn.className = 'btn ' + (f.className || '');
    btn.textContent = f.label;
    btn.addEventListener('click', async () => {
      if (f.onClick) {
        const ret = await f.onClick({ close, modal, bodyEl });
        if (ret === false) return;
      }
      if (f.close !== false) close();
    });
    footerEl.appendChild(btn);
  }

  // 点击遮罩关闭
  root.onmousedown = (e) => {
    if (e.target === root) close();
  };

  return { el: modal, bodyEl, footerEl, close, prev };
}

export function confirmDialog({ title = '确认', message = '', confirmText = '确定', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    openModal({
      title,
      width: 420,
      body: `<div class="close-hint">${message}</div>`,
      footer: [
        { label: cancelText, onClick: () => { result = false; } },
        { label: confirmText, className: danger ? 'danger' : 'primary', onClick: () => { result = true; } },
      ],
      onClose: () => resolve(result),
    });
  });
}

export function promptDialog({ title = '输入', label = '', value = '', placeholder = '', confirmText = '确定', selectStem = false }) {
  return new Promise((resolve) => {
    let result = null;
    const wrap = document.createElement('div');
    wrap.innerHTML = `${label ? `<div style="margin-bottom:8px;color:var(--text-secondary)">${label}</div>` : ''}`;
    const input = document.createElement('input');
    input.className = 'field-input';
    input.type = 'text';
    input.value = value;
    input.placeholder = placeholder;
    input.spellcheck = false;
    wrap.appendChild(input);

    const modal = openModal({
      title,
      width: 420,
      body: wrap,
      footer: [
        { label: '取消', onClick: () => { result = null; } },
        {
          label: confirmText,
          className: 'primary',
          onClick: () => {
            result = input.value.trim();
            if (!result) return false;
          },
        },
      ],
      onClose: () => resolve(result),
    });

    setTimeout(() => {
      input.focus();
      if (selectStem && value) {
        const dot = value.lastIndexOf('.');
        input.setSelectionRange(0, dot > 0 ? dot : value.length);
      } else {
        input.select();
      }
    }, 30);

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        result = input.value.trim();
        if (result) modal.close();
      }
    });
  });
}

/* ------------------------------ 菜单栏 ------------------------------ */
function buildMenuItems(items, closeAll, level = 0) {
  const nodes = [];
  for (const it of items) {
    if (!it) continue;
    if (it.type === 'sep') {
      const sep = document.createElement('div');
      sep.className = 'menu-sep';
      nodes.push(sep);
      continue;
    }
    const enabled = typeof it.enabled === 'function' ? !!it.enabled() : it.enabled !== false;
    const el = document.createElement('div');
    el.className = 'menu-item';
    if (!enabled) el.classList.add('disabled');
    if (it.type === 'check') {
      const checked = typeof it.checked === 'function' ? !!it.checked() : !!it.checked;
      if (checked) el.classList.add('checked');
    }
    if (it.type === 'submenu') el.classList.add('has-sub');

    const check = document.createElement('span');
    check.className = 'mi-check';
    check.innerHTML = icon('check');
    if (it.type !== 'check') check.style.visibility = 'hidden';
    const label = document.createElement('span');
    label.className = 'mi-label';
    label.textContent = it.label;
    el.append(check, label);

    if (it.accel) {
      const acc = document.createElement('span');
      acc.className = 'mi-accel';
      acc.textContent = it.accel;
      el.appendChild(acc);
    }
    if (it.type === 'submenu') {
      const arrow = document.createElement('span');
      arrow.className = 'mi-arrow';
      arrow.innerHTML = icon('chevron-right');
      el.appendChild(arrow);
      const sub = document.createElement('div');
      sub.className = 'menu-sub';
      const subItems = typeof it.items === 'function' ? it.items() : it.items;
      sub.append(...buildMenuItems(subItems || [], closeAll, level + 1));
      el.appendChild(sub);
      el.addEventListener('mouseenter', () => {
        // 菜单靠近底边时将子菜单上移，并让父子菜单的鼠标区域相连。
        sub.style.top = '';
        const rect = sub.getBoundingClientRect();
        const shift = Math.max(6 - rect.top, Math.min(0, innerHeight - 6 - rect.bottom));
        if (shift) sub.style.top = (sub.offsetTop + shift) + 'px';
      });
    }

    if (enabled && it.type !== 'submenu') {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAll();
        try {
          it.action && it.action();
        } catch (err) {
          console.error(err);
          toast('操作失败：' + (err && err.message ? err.message : err));
        }
      });
    } else if (enabled && it.type === 'submenu') {
      el.addEventListener('click', (e) => e.stopPropagation());
    }
    nodes.push(el);
  }
  return nodes;
}

export function createMenuBar(root, menus) {
  root.innerHTML = '';
  let openWrap = null;

  function closeAll() {
    root.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open'));
    openWrap = null;
  }

  for (const m of menus) {
    const wrap = document.createElement('div');
    wrap.className = 'menu';
    const btn = document.createElement('button');
    btn.className = 'menu-btn';
    btn.type = 'button';
    btn.textContent = m.label;
    const dd = document.createElement('div');
    dd.className = 'menu-dropdown';
    wrap.append(btn, dd);
    root.appendChild(wrap);

    function build() {
      dd.innerHTML = '';
      if (typeof m.beforeOpen === 'function') m.beforeOpen();
      const items = typeof m.items === 'function' ? m.items() : m.items;
      dd.append(...buildMenuItems(items || [], closeAll));
    }

    function open() {
      closeAll();
      build();
      wrap.classList.add('open');
      openWrap = wrap;
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (wrap.classList.contains('open')) closeAll();
      else open();
    });
    btn.addEventListener('mouseenter', () => {
      if (openWrap && openWrap !== wrap) open();
    });
    dd.addEventListener('click', (e) => e.stopPropagation());
  }

  document.addEventListener('mousedown', (e) => {
    if (openWrap && !openWrap.contains(e.target)) closeAll();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAll();
  });

  return { closeAll };
}

/* ------------------------------ 右键菜单 ------------------------------ */
let ctxOpen = false;
export function showContextMenu(x, y, items) {
  const root = document.getElementById('ctxmenu-root');
  root.innerHTML = '';
  root.append(...buildMenuItems(items, () => hideContextMenu()));
  root.classList.add('open');
  root.style.left = '0px';
  root.style.top = '0px';
  const rect = root.getBoundingClientRect();
  const px = Math.min(x, window.innerWidth - rect.width - 8);
  const py = Math.min(y, window.innerHeight - rect.height - 8);
  root.style.left = Math.max(4, px) + 'px';
  root.style.top = Math.max(4, py) + 'px';
  root.classList.toggle('open-left', px + rect.width + 240 > window.innerWidth && px > 240);
  ctxOpen = true;
  root.onmousedown = (e) => {
    // 菜单只处理点击，鼠标按下时保留编辑器的焦点和选区。
    e.preventDefault();
    e.stopPropagation();
  };
}

export function hideContextMenu() {
  if (!ctxOpen) return;
  const root = document.getElementById('ctxmenu-root');
  root.classList.remove('open');
  root.innerHTML = '';
  ctxOpen = false;
}

document.addEventListener('mousedown', () => hideContextMenu());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideContextMenu();
});
window.addEventListener('blur', () => hideContextMenu());
