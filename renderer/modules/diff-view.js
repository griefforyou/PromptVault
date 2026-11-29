export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function splitLines(value) {
  if (value === '') return [];
  const arr = value.split('\n');
  if (arr[arr.length - 1] === '') arr.pop();
  return arr;
}

function stripTrailingNewline(text) {
  return text.endsWith('\n') ? text.slice(0, -1) : text;
}

export function alignLines(oldText, newText, diffLinesFn) {
  const parts = diffLinesFn(stripTrailingNewline(oldText ?? ''), stripTrailingNewline(newText ?? ''));
  const ops = [];
  for (const part of parts) {
    const type = part.added ? 'added' : part.removed ? 'removed' : 'same';
    for (const text of splitLines(part.value)) ops.push({ type, text });
  }
  const rows = [];
  let removed = [], added = [], leftNo = 0, rightNo = 0;
  const push = (left, right, type) => {
    rows.push({
      left,
      right,
      leftNo: left === null ? null : ++leftNo,
      rightNo: right === null ? null : ++rightNo,
      type
    });
  };
  const flush = () => {
    const n = Math.max(removed.length, added.length);
    for (let i = 0; i < n; i++) {
      const left = removed[i] ?? null, right = added[i] ?? null;
      push(left, right, left !== null && right !== null ? 'changed' : left !== null ? 'removed' : 'added');
    }
    removed = [];
    added = [];
  };
  for (const op of ops) {
    if (op.type === 'same') {
      flush();
      push(op.text, op.text, 'same');
    } else if (op.type === 'removed') {
      removed.push(op.text);
    } else {
      added.push(op.text);
    }
  }
  flush();
  return rows;
}

export function renderInlineWords(left, right, diffWordsFn) {
  const segments = diffWordsFn(left, right);
  let l = '', r = '';
  for (const seg of segments) {
    const html = escapeHtml(seg.value);
    if (seg.added) r += `<mark class="word-add">${html}</mark>`;
    else if (seg.removed) l += `<mark class="word-del">${html}</mark>`;
    else { l += html; r += html; }
  }
  return { left: l, right: r };
}

export function renderDiffInto(container, rows, inlinePairs) {
  const side = (which) => rows.map((row, i) => {
    const text = row[which];
    if (text === null) return '<div class="diff-line"><span class="ln"></span><span class="tx"></span></div>';
    const cls = row.type === 'same' ? '' : row.type === 'changed' ? 'changed' : 'orphan';
    const html = inlinePairs[i] ? inlinePairs[i][which] : escapeHtml(text);
    const no = row[which + 'No'] ?? '';
    return `<div class="diff-line ${cls}"><span class="ln">${no}</span><span class="tx">${html || ' '}</span></div>`;
  }).join('');
  const rail = () => rows.map((row, i) => row.type === 'same' ? '' :
    `<div class="diff-rail-mark ${row.type}" style="top:${(i / rows.length * 100).toFixed(3)}%"></div>`).join('');
  const pane = (which) => `<div class="diff-pane"><div class="diff-col">${side(which)}</div><div class="diff-rail">${rail()}</div></div>`;
  container.innerHTML = `<div class="diff-body">${pane('left')}${pane('right')}</div>`;

  const [leftCol, rightCol] = container.querySelectorAll('.diff-col');
  // 忽略由本端程序性设置 scrollTop 触发的回声事件，避免双向无限反馈。
  let suppressed = null;
  const link = (from, to) => from.addEventListener('scroll', () => {
    if (suppressed === from) { suppressed = null; return; }
    const fromMax = from.scrollHeight - from.clientHeight;
    const toMax = to.scrollHeight - to.clientHeight;
    if (fromMax <= 0 || toMax <= 0) return;
    const target = Math.round((from.scrollTop / fromMax) * toMax);
    if (Math.abs(to.scrollTop - target) <= 1) return;
    suppressed = to;
    to.scrollTop = target;
  });
  link(leftCol, rightCol);
  link(rightCol, leftCol);
}
