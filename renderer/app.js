import { loadData, saveData, applyTheme } from './modules/store.js';
import { createPrompt, applySave, removeVersion, makeId } from './modules/version.js';
import { alignLines, renderDiffInto, escapeHtml } from './modules/diff-view.js';
import { renderMarkdown } from './modules/markdown.js';
import { findVariables, fillVariables } from './modules/variables.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let data;
let selectedCategoryId = 'cat_uncategorized';
let selectedPromptId = null;
let view = 'editor';
let leftPick = null;
let rightPick = null;
let editorMode = 'text';
let diffIndices = [];
let diffCursor = -1;
const drafts = new Map();
let draftSaveTimer = null;

function isUninitialized(p) {
  return p.initialized === false ||
    (p.initialized === undefined && p.currentVersion === 1 && activeVersion(p).content === '');
}

function getDraft(p) {
  return drafts.get(p.id);
}

function notifyFailure(prefix, err) {
  const message = (err && err.message) || String(err ?? '');
  console.error(prefix, err);
  showStatus(`${prefix}：${message}`, 8000);
}

function syncDraftState() {
  window.vault.setDraftsDirty(drafts.size > 0).catch((e) => notifyFailure('草稿状态同步失败', e));
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => {
    window.vault.saveDrafts(Object.fromEntries(drafts)).catch((e) => notifyFailure('草稿保存失败', e));
  }, 500);
}

function updateDraft(p, field, value) {
  const d = getDraft(p) || {
    title: p.title,
    categoryId: p.categoryId,
    content: activeVersion(p).content
  };
  d[field] = value;
  drafts.set(p.id, d);
  syncDraftState();
}

function showStatus(message, duration = 1800) {
  $('status-bar').textContent = message;
  setTimeout(() => { if (view === 'editor') renderEditor(); }, duration);
}

function refreshMarkdownPreview() {
  const p = currentPrompt();
  const text = p ? $('prompt-content').value : '';
  $('markdown-preview').innerHTML = renderMarkdown(text);
}

function applyEditorMode(mode) {
  editorMode = mode;
  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  const body = $('editor-body');
  body.classList.toggle('split', mode === 'split');
  $('prompt-content').hidden = mode === 'md';
  $('markdown-preview').hidden = mode === 'text';
  if (mode !== 'text') refreshMarkdownPreview();
}

function currentPrompt() {
  return data.prompts.find((p) => p.id === selectedPromptId);
}

function activeVersion(p) {
  return p.versions[p.versions.length - 1];
}

async function persist() {
  await saveData(data);
}

function renderCategories() {
  $('category-list').innerHTML = data.categories.map((c) => {
    const actions = c.id === 'cat_uncategorized' ? '' :
      `<button class="icon-btn" data-act="edit" title="重命名主题">✎</button>
       <button class="icon-btn" data-act="delete" title="删除主题">✕</button>`;
    return `<li data-id="${esc(c.id)}" class="${c.id === selectedCategoryId ? 'active' : ''}">
       <span>${esc(c.name)}</span>
       <span class="row-actions"><span class="count">${data.prompts.filter((p) => p.categoryId === c.id).length}</span>${actions}</span>
     </li>`;
  }).join('');
}

function renderPrompts() {
  const q = $('search').value.trim().toLowerCase();
  const list = data.prompts.filter((p) => p.categoryId === selectedCategoryId && (!q || p.title.toLowerCase().includes(q)));
  $('prompt-list').innerHTML = list.length
    ? list.map((p) => `<li data-id="${esc(p.id)}" class="${p.id === selectedPromptId ? 'active' : ''}">
        <span>${esc(p.title)}</span>
        <span class="row-actions"><small>v${p.currentVersion}</small>
          <button class="icon-btn" data-act="delete-prompt" title="删除提示词">✕</button></span></li>`).join('')
    : '<li class="empty">暂无提示词</li>';
}

function renderEditor() {
  const p = currentPrompt();
  if (!p) return;
  const d = getDraft(p);
  $('prompt-title').value = d ? d.title : p.title;
  $('prompt-content').value = d ? d.content : activeVersion(p).content;
  const categoryId = d ? d.categoryId : p.categoryId;
  $('prompt-category').innerHTML = data.categories
    .map((c) => `<option value="${esc(c.id)}" ${c.id === categoryId ? 'selected' : ''}>${esc(c.name)}</option>`)
    .join('');
  $('status-bar').textContent =
    `v${p.currentVersion} · 更新于 ${new Date(p.updatedAt).toLocaleString('zh-CN')}` +
    (d ? ' · 未保存的修改' : '');
  if (editorMode !== 'text') refreshMarkdownPreview();
}

function updateEditorAvailability() {
  const hasPrompt = !!currentPrompt();
  const isEditor = view === 'editor';
  $('view-editor').hidden = !hasPrompt || !isEditor;
  $('view-empty').hidden = hasPrompt || !isEditor;
  $('btn-save').disabled = !hasPrompt;
  $('btn-copy').disabled = !hasPrompt;
  $('btn-vars').disabled = !hasPrompt;
  $('btn-history').disabled = !hasPrompt;
}

function renderAll() {
  renderCategories();
  renderPrompts();
  updateEditorAvailability();
  if (view === 'editor' && currentPrompt()) renderEditor();
  $('btn-back').hidden = view === 'editor';
}

function setView(next) {
  const prev = view;
  if (next === 'history' && prev !== 'history') {
    leftPick = null;
    rightPick = null;
  }
  view = next;
  $('view-history').hidden = next !== 'history';
  $('view-diff').hidden = next !== 'diff';
  $('view-settings').hidden = next !== 'settings';
  $('btn-save').hidden = next !== 'editor';
  $('btn-copy').hidden = next !== 'editor';
  $('btn-vars').hidden = next !== 'editor';
  $('btn-history').hidden = next !== 'editor';
  $('btn-back').hidden = next === 'editor';
  updateEditorAvailability();
  if (next === 'editor' && currentPrompt()) renderEditor();
  if (next === 'history') renderHistory();
  if (next === 'settings') renderSettings();
}

function renderHistory() {
  const p = currentPrompt();
  if (!p) {
    $('view-history').innerHTML = '<p class="empty">请先选择提示词</p>';
    return;
  }
  const rows = p.versions.slice().reverse().map((v) => `
    <div class="version-row">
      <span class="vno">v${v.version}</span>
      <span class="meta">${new Date(v.updatedAt).toLocaleString('zh-CN')} · ${esc(v.note || '无说明')}
        <div class="preview">${esc(v.content.slice(0, 80))}</div></span>
      <button data-act="left" data-v="${v.version}">设为左侧</button>
      <button data-act="right" data-v="${v.version}">设为右侧</button>
      <button data-act="view" data-v="${v.version}">预览</button>
      <button class="icon-btn" data-act="delete-version" data-v="${v.version}"
        title="${p.versions.length === 1 ? '至少保留一个版本' : '删除该版本'}"
        ${p.versions.length === 1 ? 'disabled' : ''}>✕</button>
    </div>`).join('');
  $('view-history').innerHTML = `
    <h2 style="margin:0 0 12px">历史版本 · ${esc(p.title)}</h2>
    <div id="history-list">${rows}</div>
    <div id="history-preview" class="settings-block" hidden></div>
    <div class="diff-head">
      <span>对比：<b>${leftPick ? 'v' + leftPick : '未选择'}</b> ↔ <b>${rightPick ? 'v' + rightPick : '未选择'}</b></span>
      <button id="btn-diff" class="primary" ${leftPick && rightPick ? '' : 'disabled'}>对比</button>
    </div>`;
}

function buildInlinePair(segs) {
  const build = (which) => segs.map((s) => {
    const html = escapeHtml(s.value);
    if (!s.added && !s.removed) return html;
    if (which === 'left' && s.removed) return `<mark class="word-del">${html}</mark>`;
    if (which === 'right' && s.added) return `<mark class="word-add">${html}</mark>`;
    return '';
  }).join('');
  return { left: build('left'), right: build('right') };
}

function updateDiffCounter() {
  $('diff-counter').textContent = diffIndices.length ? `${diffCursor + 1} / ${diffIndices.length}` : '0 / 0';
}

function jumpToDiff(step) {
  if (!diffIndices.length) return;
  diffCursor = (diffCursor + step + diffIndices.length) % diffIndices.length;
  const rowIndex = diffIndices[diffCursor];
  const cols = $('diff-container').querySelectorAll('.diff-col');
  cols.forEach((col) => {
    const lines = col.querySelectorAll('.diff-line');
    lines.forEach((line) => line.classList.remove('focus-line'));
    const target = lines[rowIndex];
    if (target) {
      col.scrollTop = Math.max(0, target.offsetTop - col.clientHeight / 2 + target.offsetHeight / 2);
      target.classList.add('focus-line');
    }
  });
  updateDiffCounter();
}

async function openDiff(promptId, vA, vB) {
  const p = data.prompts.find((x) => x.id === promptId);
  const a = p.versions.find((v) => v.version === vA)?.content ?? '';
  const b = p.versions.find((v) => v.version === vB)?.content ?? '';
  const parts = await window.vault.diffLines(a, b);
  const rows = alignLines(a, b, () => parts);
  const changedIndices = rows.flatMap((row, i) => row.type === 'changed' ? [i] : []);
  const inlinePairs = new Array(rows.length).fill(null);
  if (changedIndices.length) {
    const pairs = changedIndices.map((i) => [rows[i].left, rows[i].right]);
    const results = await window.vault.diffWordsBatch(pairs);
    changedIndices.forEach((rowIndex, i) => { inlinePairs[rowIndex] = buildInlinePair(results[i]); });
  }
  const added = rows.filter((r) => r.type === 'added' || r.type === 'changed').length;
  const removed = rows.filter((r) => r.type === 'removed' || r.type === 'changed').length;
  diffIndices = rows.flatMap((row, i) => row.type === 'same' ? [] : [i]);
  diffCursor = -1;
  $('view-diff').innerHTML = `
    <div class="diff-head">
      <h2 style="margin:0">v${vA} ↔ v${vB}</h2>
      <span class="diff-stats">+${added} / -${removed}</span>
      <button id="btn-prev-diff" title="上一处差异">↑ 上一处</button>
      <button id="btn-next-diff" title="下一处差异">↓ 下一处</button>
      <span id="diff-counter" class="diff-stats">0 / 0</span>
      <button id="btn-swap">交换左右</button>
    </div>
    <div id="diff-container" style="flex:1;display:flex;min-height:0"></div>`;
  renderDiffInto($('diff-container'), rows, inlinePairs);
  $('btn-prev-diff').addEventListener('click', () => jumpToDiff(-1));
  $('btn-next-diff').addEventListener('click', () => jumpToDiff(1));
  $('btn-swap').addEventListener('click', () => openDiff(promptId, vB, vA));
  updateDiffCounter();
  setView('diff');
}

async function renderSettings() {
  const info = await window.vault.getDataInfo();
  const isDark = data.settings.theme === 'dark';
  $('view-settings').innerHTML = `
    <h2 style="margin:0 0 16px">设置</h2>
    <div class="settings-block">
      <h3>数据目录</h3>
      <p class="path">${esc(info.dataDir)}</p>
      <button id="btn-change-dir">更改目录…</button>
      <p class="hint">数据文件：${esc(info.dataPath)}（${info.exists ? '已存在' : '尚未创建'}）</p>
      <p class="hint">目录配置：${esc(info.configPath)}</p>
      <p class="hint">更改目录时，若目标目录已有 data.json，会先询问是保留目标数据还是用当前数据覆盖。</p>
    </div>
    <div class="settings-block">
      <h3>备份</h3>
      <button id="btn-export">导出 JSON 备份</button>
      <button id="btn-import">从备份导入…</button>
      <p class="hint">导入会覆盖当前全部数据，操作前请确认。</p>
    </div>
    <div class="settings-block">
      <h3>外观</h3>
      <button id="btn-theme">切换到${isDark ? '浅色' : '深色'}主题</button>
    </div>`;
}

function openPromptDialog() {
  $('new-prompt-title').value = '';
  $('prompt-dialog').showModal();
}

function openCategoryDialog(mode) {
  const dlg = $('category-dialog');
  $('category-dialog-title').textContent = mode === 'edit' ? '重命名主题' : '新建主题';
  dlg.dataset.mode = mode;
  $('category-name').value = mode === 'edit'
    ? data.categories.find((c) => c.id === selectedCategoryId).name
    : '';
  dlg.showModal();
}

async function deleteCategory(id) {
  if (id === 'cat_uncategorized') return;
  if (!confirm('删除该主题？其下的提示词将移入「未分类」。')) return;
  data.prompts.forEach((p) => {
    if (p.categoryId === id) {
      p.categoryId = 'cat_uncategorized';
      const d = drafts.get(p.id);
      if (d) d.categoryId = 'cat_uncategorized';
    }
  });
  data.categories = data.categories.filter((c) => c.id !== id);
  selectedCategoryId = 'cat_uncategorized';
  selectedPromptId = null;
  await persist();
  renderAll();
}

async function savePromptFlow() {
  const p = currentPrompt();
  if (!p) { alert('请先新建一个提示词'); return; }
  const dlg = $('save-dialog');
  const firstSave = isUninitialized(p);
  $('save-note').value = '';
  $('save-upgrade').checked = !firstSave;
  $('upgrade-row').hidden = firstSave;
  $('save-hint').textContent = firstSave
    ? '首次保存将写入 v1，不产生新版本。'
    : `当前版本 v${p.currentVersion}，取消勾选将直接覆盖当前版本。`;
  dlg.showModal();
  const result = await new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue), { once: true });
  });
  if (result !== 'ok') return;
  const note = $('save-note').value.trim();
  const upgrade = !firstSave && $('save-upgrade').checked;
  if (!upgrade && !firstSave && !confirm('不升级版本将覆盖当前版本内容，确定吗？')) return;

  const updated = applySave(p, {
    content: $('prompt-content').value,
    note,
    upgrade,
    now: new Date().toISOString()
  });
  updated.title = $('prompt-title').value.trim() || '未命名提示词';
  updated.categoryId = $('prompt-category').value;
  data.prompts[data.prompts.indexOf(p)] = updated;
  drafts.delete(p.id);
  syncDraftState();
  await persist();
  renderAll();
}

async function deletePrompt(promptId) {
  if (!confirm('删除这条提示词及其全部历史版本？此操作不可撤销。')) return;
  data.prompts = data.prompts.filter((p) => p.id !== promptId);
  drafts.delete(promptId);
  syncDraftState();
  if (selectedPromptId === promptId) selectedPromptId = null;
  await persist();
  renderAll();
}

async function deleteVersion(promptId, version) {
  const p = data.prompts.find((x) => x.id === promptId);
  if (!p || p.versions.length <= 1) return;
  if (!confirm(`删除 v${version}？后续版本将重新编号。`)) return;
  data.prompts[data.prompts.indexOf(p)] = removeVersion(p, version);
  leftPick = null;
  rightPick = null;
  await persist();
  renderHistory();
}

async function copyText(text, message) {
  await window.vault.copyText(text);
  showStatus(message);
}

function openVariablesDialog() {
  const p = currentPrompt();
  if (!p) return;
  const names = findVariables($('prompt-content').value);
  if (!names.length) { showStatus('未检测到 {{变量}}，可直接点「复制」复制原文'); return; }
  $('variable-fields').innerHTML = names.map((name) =>
    `<label>${esc(name)}<input type="text" data-name="${esc(name)}" maxlength="200"></label>`).join('');
  $('variables-hint').textContent = `检测到 ${names.length} 个变量，留空则保留占位符。`;
  $('variables-dialog').showModal();
}

async function copyWithVariables() {
  const p = currentPrompt();
  if (!p) return;
  const values = {};
  document.querySelectorAll('#variable-fields input[data-name]').forEach((input) => {
    values[input.dataset.name] = input.value;
  });
  const text = fillVariables($('prompt-content').value, values);
  await copyText(text, '已复制填充后的提示词');
}

function bindEnterSubmit(dialogId) {
  const dlg = $(dialogId);
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.target.type === 'checkbox') return;
    const form = dlg.querySelector('form');
    if (form && !form.reportValidity()) return;
    e.preventDefault();
    dlg.returnValue = 'ok';
    dlg.close();
  });
}

function bindEvents() {
  ['category-dialog', 'prompt-dialog', 'save-dialog', 'variables-dialog'].forEach(bindEnterSubmit);

  $('category-list').addEventListener('click', (e) => {
    const actionBtn = e.target.closest('button[data-act]');
    if (actionBtn) {
      e.stopPropagation();
      const id = actionBtn.closest('li').dataset.id;
      if (actionBtn.dataset.act === 'edit') {
        selectedCategoryId = id;
        openCategoryDialog('edit');
      } else if (actionBtn.dataset.act === 'delete') {
        deleteCategory(id);
      }
      return;
    }
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    selectedCategoryId = li.dataset.id;
    selectedPromptId = null;
    setView('editor');
    renderAll();
  });

  $('category-list').addEventListener('dblclick', (e) => {
    const li = e.target.closest('li[data-id]');
    if (li && li.dataset.id !== 'cat_uncategorized') {
      selectedCategoryId = li.dataset.id;
      openCategoryDialog('edit');
    }
  });

  $('category-list').addEventListener('contextmenu', (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li || li.dataset.id === 'cat_uncategorized') return;
    e.preventDefault();
    deleteCategory(li.dataset.id);
  });

  $('add-category').addEventListener('click', () => openCategoryDialog('new'));

  $('category-dialog').addEventListener('close', async () => {
    const dlg = $('category-dialog');
    if (dlg.returnValue !== 'ok') return;
    const name = $('category-name').value.trim();
    if (!name) return;
    if (dlg.dataset.mode === 'edit') {
      data.categories.find((c) => c.id === selectedCategoryId).name = name;
    } else {
      const c = { id: makeId('cat'), name, color: '#4f46e5' };
      data.categories.push(c);
      selectedCategoryId = c.id;
    }
    await persist();
    renderAll();
  });

  $('prompt-list').addEventListener('click', (e) => {
    const removeBtn = e.target.closest('button[data-act="delete-prompt"]');
    if (removeBtn) {
      e.stopPropagation();
      deletePrompt(removeBtn.closest('li').dataset.id);
      return;
    }
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    selectedPromptId = li.dataset.id;
    setView('editor');
    renderAll();
  });

  $('search').addEventListener('input', renderPrompts);

  $('new-prompt').addEventListener('click', openPromptDialog);
  $('empty-new-prompt').addEventListener('click', openPromptDialog);

  $('prompt-dialog').addEventListener('close', async () => {
    const dlg = $('prompt-dialog');
    if (dlg.returnValue !== 'ok') return;
    const title = $('new-prompt-title').value.trim();
    if (!title) return;
    const p = createPrompt({
      title,
      categoryId: selectedCategoryId,
      content: '',
      now: new Date().toISOString()
    });
    data.prompts.push(p);
    selectedPromptId = p.id;
    await persist();
    setView('editor');
    renderAll();
  });

  $('btn-save').addEventListener('click', savePromptFlow);
  $('btn-copy').addEventListener('click', () => {
    const p = currentPrompt();
    if (p) copyText($('prompt-content').value, '已复制原文到剪贴板');
  });
  $('btn-vars').addEventListener('click', openVariablesDialog);
  $('variables-dialog').addEventListener('close', () => {
    if ($('variables-dialog').returnValue === 'ok') copyWithVariables();
  });
  $('btn-history').addEventListener('click', () => setView('history'));
  $('btn-back').addEventListener('click', () => setView('editor'));
  $('btn-settings').addEventListener('click', () => setView('settings'));

  $('prompt-title').addEventListener('input', () => {
    const p = currentPrompt();
    if (p) updateDraft(p, 'title', $('prompt-title').value);
  });
  $('prompt-content').addEventListener('input', () => {
    const p = currentPrompt();
    if (p) updateDraft(p, 'content', $('prompt-content').value);
    if (editorMode !== 'text') refreshMarkdownPreview();
  });

  document.querySelectorAll('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyEditorMode(btn.dataset.mode));
  });
  $('prompt-category').addEventListener('change', () => {
    const p = currentPrompt();
    if (p) updateDraft(p, 'categoryId', $('prompt-category').value);
  });

  $('view-history').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (btn) {
      const v = Number(btn.dataset.v);
      if (btn.dataset.act === 'delete-version') {
        deleteVersion(selectedPromptId, v);
        return;
      }
      if (btn.dataset.act === 'left') leftPick = v;
      if (btn.dataset.act === 'right') rightPick = v;
      if (btn.dataset.act === 'view') {
        const p = currentPrompt();
        const version = p.versions.find((x) => x.version === v);
        const box = $('history-preview');
        box.hidden = false;
        box.innerHTML = `<h3>v${v} 预览</h3><pre style="white-space:pre-wrap">${esc(version.content)}</pre>`;
      }
      renderHistory();
      return;
    }
    if (e.target.id === 'btn-diff' && leftPick && rightPick) {
      openDiff(selectedPromptId, leftPick, rightPick).catch((err) => alert('对比失败：' + err.message));
    }
  });

  $('view-settings').addEventListener('click', async (e) => {
    const id = e.target.id;
    if (id === 'btn-change-dir') {
      const result = await window.vault.setDir();
      if (result) {
        data = result.data;
        selectedPromptId = null;
        const savedDrafts = await window.vault.loadDrafts();
        drafts.clear();
        Object.entries(savedDrafts || {}).forEach(([id, d]) => drafts.set(id, d));
        syncDraftState();
        applyTheme(data.settings.theme || 'light');
        setView('editor');
        renderAll();
        renderSettings();
      }
    }
    if (id === 'btn-export') {
      const ok = await window.vault.exportData(data);
      alert(ok ? '备份已导出' : '已取消导出');
    }
    if (id === 'btn-import') {
      if (!confirm('导入会覆盖当前全部数据，确定继续吗？')) return;
      const imported = await window.vault.importData();
      if (imported) {
        data = imported;
        if (!data.categories.some((c) => c.id === selectedCategoryId)) selectedCategoryId = data.categories[0].id;
        selectedPromptId = null;
        const savedDrafts = await window.vault.loadDrafts();
        drafts.clear();
        Object.entries(savedDrafts || {}).forEach(([id, d]) => drafts.set(id, d));
        syncDraftState();
        applyTheme(data.settings.theme || 'light');
        setView('editor');
        renderAll();
        renderSettings();
        alert('导入成功');
      }
    }
    if (id === 'btn-theme') {
      data.settings.theme = data.settings.theme === 'dark' ? 'light' : 'dark';
      applyTheme(data.settings.theme);
      await persist();
      renderSettings();
    }
  });
}

async function init() {
  window.addEventListener('error', (e) => notifyFailure('运行错误', e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => notifyFailure('操作失败', e.reason));
  data = await loadData();
  const notice = await window.vault.getNotice();
  if (notice) showStatus(notice, 8000);
  const savedDrafts = await window.vault.loadDrafts();
  Object.entries(savedDrafts || {}).forEach(([id, d]) => drafts.set(id, d));
  if (drafts.size) window.vault.setDraftsDirty(true).catch(console.error);
  bindEvents();
  renderAll();
}

init().catch((err) => {
  console.error(err);
  alert('启动失败：' + err.message);
});
