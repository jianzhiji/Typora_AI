// 后端通信：HTTP API + pywebview 桥
const TOKEN = new URLSearchParams(location.search).get('token') || '';

async function parse(res) {
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    data = { ok: false, error: '响应解析失败' };
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data && data.error ? data.error : 'HTTP ' + res.status);
  }
  return data;
}

export async function apiGet(path, params = {}) {
  const url = new URL(path, location.origin);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, v);
  }
  const res = await fetch(url, { headers: { 'X-App-Token': TOKEN } });
  return parse(res);
}

export async function apiPost(path, body = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'X-App-Token': TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parse(res);
}

export async function apiUpload(docPath, file, folder) {
  const url = new URL('/api/upload', location.origin);
  url.searchParams.set('path', docPath);
  url.searchParams.set('name', file.name || 'image.png');
  if (folder) url.searchParams.set('folder', folder);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'X-App-Token': TOKEN, 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  return parse(res);
}

export function waitForBridge(timeout = 4000) {
  if (new URLSearchParams(location.search).has('nobridge')) return Promise.resolve(false);
  return new Promise((resolve) => {
    if (window.pywebview && window.pywebview.api) return resolve(true);
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    window.addEventListener('pywebviewready', () => finish(true), { once: true });
    setTimeout(() => finish(!!(window.pywebview && window.pywebview.api)), timeout);
  });
}

export const bridge = {
  available() {
    return !!(window.pywebview && window.pywebview.api);
  },
  async call(method, ...args) {
    const py = window.pywebview && window.pywebview.api;
    if (!py || typeof py[method] !== 'function') return null;
    try {
      return await py[method](...args);
    } catch (e) {
      console.error('[bridge]', method, e);
      return null;
    }
  },
};
