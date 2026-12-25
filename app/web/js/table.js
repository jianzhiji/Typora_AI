// Markdown 表格的行列编辑：纯文本解析与序列化，避免直接改 IR DOM 后无法同步。

function isEscaped(s, idx) {
  let n = 0;
  for (let i = idx - 1; i >= 0 && s[i] === '\\'; i--) n++;
  return n % 2 === 1;
}

export function splitTableRow(line) {
  let s = String(line == null ? '' : line).trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !isEscaped(s, s.length - 1)) s = s.slice(0, -1);
  const cells = [];
  let buf = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      buf += ch + s[i + 1];
      i++;
      continue;
    }
    if (ch === '`') inCode = !inCode;
    if (ch === '|' && !inCode) {
      cells.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

function parseAlignCell(cell) {
  const t = String(cell || '').trim();
  if (!/^:?-+:?$/.test(t)) return null;
  const left = t.startsWith(':');
  const right = t.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return '';
}

function parseDelimiterRow(line) {
  const cells = splitTableRow(line).map(parseAlignCell);
  if (!cells.length || cells.some((a) => a === null)) return null;
  return cells;
}

export function findTableBlocks(lines) {
  const blocks = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^(```|~~~)/.test(t)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || i === 0) continue;
    if (!lines[i - 1].includes('|')) continue;
    const aligns = parseDelimiterRow(lines[i]);
    if (!aligns) continue;
    const header = splitTableRow(lines[i - 1]);
    let end = i + 1;
    while (end < lines.length) {
      const rt = lines[end].trim();
      if (!rt || !rt.includes('|') || /^(```|~~~)/.test(rt)) break;
      end++;
    }
    blocks.push({
      start: i - 1,
      end: end - 1,
      header,
      aligns,
      rows: lines.slice(i + 1, end).map(splitTableRow),
    });
    i = end - 1;
  }
  return blocks;
}

function alignMark(align) {
  if (align === 'center') return ':---:';
  if (align === 'right') return '---:';
  if (align === 'left') return ':---';
  return '---';
}

function serializeRow(cells) {
  return '| ' + cells.map((c) => String(c == null ? '' : c).trim()).join(' | ') + ' |';
}

function normalize(table) {
  const cols = Math.max(1, table.header.length);
  while (table.header.length < cols) table.header.push('');
  table.header = table.header.slice(0, cols);
  while (table.aligns.length < cols) table.aligns.push('');
  table.aligns = table.aligns.slice(0, cols);
  table.rows = table.rows.map((r) => {
    const cells = r.slice(0, cols);
    while (cells.length < cols) cells.push('');
    return cells;
  });
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

/**
 * 对第 tableIndex 个表格执行操作。
 * ctx: { tableIndex, row, col }，row 0 表示表头，1..n 表示表体行。
 * 返回 { md, target, error }；target 用于恢复光标。
 */
export function applyTableOperation(md, ctx, op) {
  const source = String(md == null ? '' : md);
  const lines = source.split('\n');
  const blocks = findTableBlocks(lines);
  const block = blocks[ctx.tableIndex];
  if (!block) return { md: source, error: '未找到表格' };
  if (/^\s*>/.test(lines[block.start])) {
    return { md: source, error: '暂不支持编辑引用中的表格' };
  }

  const table = {
    header: block.header.slice(),
    aligns: block.aligns.slice(),
    rows: block.rows.map((r) => r.slice()),
  };
  normalize(table);

  const cols = table.header.length;
  const col = clamp(Number(ctx.col) || 0, 0, cols - 1);
  const row = clamp(Number(ctx.row) || 0, 0, table.rows.length);
  const bodyIndex = row - 1;
  let target = { tableIndex: ctx.tableIndex, row, col };

  switch (op) {
    case 'row-above': {
      const at = row === 0 ? 0 : bodyIndex;
      table.rows.splice(at, 0, new Array(cols).fill(''));
      target = { tableIndex: ctx.tableIndex, row: at + 1, col };
      break;
    }
    case 'row-below': {
      const at = row === 0 ? 0 : bodyIndex + 1;
      table.rows.splice(at, 0, new Array(cols).fill(''));
      target = { tableIndex: ctx.tableIndex, row: at + 1, col };
      break;
    }
    case 'row-delete': {
      if (row === 0) return { md: source, error: '不能删除表头行，可删除整个表格' };
      if (bodyIndex < 0 || bodyIndex >= table.rows.length) return { md: source, error: '没有可删除的行' };
      table.rows.splice(bodyIndex, 1);
      target = { tableIndex: ctx.tableIndex, row: clamp(row, 0, table.rows.length), col };
      break;
    }
    case 'col-left':
    case 'col-right': {
      const at = op === 'col-left' ? col : col + 1;
      table.header.splice(at, 0, '');
      table.aligns.splice(at, 0, '');
      table.rows.forEach((r) => r.splice(at, 0, ''));
      target = { tableIndex: ctx.tableIndex, row, col: at };
      break;
    }
    case 'col-delete': {
      if (cols <= 1) return { md: source, error: '至少保留一列；如需删除请使用「删除表格」' };
      table.header.splice(col, 1);
      table.aligns.splice(col, 1);
      table.rows.forEach((r) => r.splice(col, 1));
      target = { tableIndex: ctx.tableIndex, row, col: clamp(col, 0, cols - 2) };
      break;
    }
    case 'align-left':
    case 'align-center':
    case 'align-right': {
      table.aligns[col] = op.slice(6);
      break;
    }
    case 'delete': {
      lines.splice(block.start, block.end - block.start + 1);
      return { md: lines.join('\n'), target: null };
    }
    default:
      return { md: source, error: '未知的表格操作' };
  }

  const blockLines = [
    serializeRow(table.header),
    serializeRow(table.aligns.map(alignMark)),
    ...table.rows.map(serializeRow),
  ];
  lines.splice(block.start, block.end - block.start + 1, ...blockLines);
  return { md: lines.join('\n'), target };
}
