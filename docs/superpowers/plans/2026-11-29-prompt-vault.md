# PromptVault Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建 Windows Electron 桌面应用，可管理主题分类下的提示词、按版本升级保存、浏览历史并左右高亮比对任意两个版本。

**Architecture:** Electron 主进程独占文件读写，preload 通过 contextBridge 暴露白名单 IPC 与来自 `diff` 包的纯函数；渲染进程用原生 ES Modules 维护状态并渲染 DOM。版本保存为完整内容快照，差异视图基于 `diffLines` 的行对齐结果渲染，修改行再用 `diffWords` 标亮行内变化。

**Tech Stack:** Node 24、Electron 45、npm 包 `diff`、原生 HTML/CSS/JS (ES Modules)、Node 内置 `node:test`。

## Global Constraints

- 平台：Windows；Electron 45.x；`package.json` 使用 `"type": "module"`；preload 文件必须为 `.cjs`（CommonJS）。
- 数据文件默认路径：`app.getPath('userData')/prompt-vault/data.json`；`settings.dataDir` 为空字符串时使用默认路径。
- 版本号格式：`v1, v2, ...` 自增整数；每个提示词初始版本为 v1，note 固定「初始版本」。
- 保存对话框：「作为新版本升级」复选框默认勾选；取消勾选覆盖当前版本并需二次确认。
- 渲染层不得使用 Node API；所有文件操作必须经 preload 暴露的 IPC。
- 内置分类 id 固定 `cat_uncategorized`，不可删除。
- 测试命令：`npm test`（等价 `node --test test/*.test.js`）。

---

### Task 1: 项目脚手架与 Electron 主进程

**Files:**
- Create: `package.json`
- Create: `main.js`
- Create: `preload.cjs`
- Create: `renderer/index.html`
- Test: 手动启动验收（无单元测试）

**Interfaces:**
- Consumes: 无
- Produces: `window.vault` 对象，含 `loadData()`, `saveData(data)`, `exportData(data)`, `importData()`, `getDir()`, `setDir(dir)`, `diffLines`, `diffWords`；返回 Promise 或 diff 数组。

- [ ] **Step 1: 安装依赖并创建 package.json**

Run:
```powershell
cd D:\test
npm init -y
npm install diff
npm install -D electron electron-builder
```
然后把 `package.json` 内容替换为：
```json
{
  "name": "prompt-vault",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "main": "main.js",
  "scripts": {
    "start": "electron .",
    "test": "node --test test/*.test.js",
    "dist": "electron-builder --win --x64"
  },
  "dependencies": { "diff": "^8.0.2" },
  "devDependencies": { "electron": "^45.5.0", "electron-builder": "^26.0.0" },
  "build": {
    "appId": "com.local.promptvault",
    "productName": "PromptVault",
    "files": ["main.js", "preload.cjs", "renderer/**/*"],
    "win": { "target": "nsis" }
  }
}
```

- [ ] **Step 2: 编写 `main.js`**

```js
import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import diffPkg from 'diff';

const { diffLines, diffWords } = diffPkg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultDir = () => path.join(app.getPath('userData'), 'prompt-vault');
const dataPath = (settings) => path.join(settings?.dataDir || defaultDir(), 'data.json');

function initialData() {
  return {
    schemaVersion: 1,
    settings: { dataDir: '', theme: 'light' },
    categories: [{ id: 'cat_uncategorized', name: '未分类', color: '#64748b' }],
    prompts: []
  };
}

function isValidData(d) {
  return d && d.schemaVersion === 1 && Array.isArray(d.categories) && Array.isArray(d.prompts)
    && d.settings && typeof d.settings === 'object';
}

function readData() {
  const file = dataPath(initialData().settings);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const data = initialData();
    writeData(data);
    return data;
  }
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isValidData(data)) throw new Error('invalid schema');
    return data;
  } catch (err) {
    const backup = `${file}.corrupt.${Date.now()}`;
    fs.renameSync(file, backup);
    console.error('数据文件损坏，已备份到', backup, err);
    return initialData();
  }
}

function writeData(data) {
  if (!isValidData(data)) throw new Error('拒绝写入非法数据');
  const file = dataPath(data.settings);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function registerIpc() {
  ipcMain.handle('data:load', () => readData());
  ipcMain.handle('data:save', (_e, data) => { writeData(data); return true; });
  ipcMain.handle('data:get-dir', () => {
    const s = readData().settings;
    return s.dataDir || defaultDir();
  });
  ipcMain.handle('data:set-dir', async () => {
    const { filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (!filePaths[0]) return null;
    const dir = filePaths[0];
    const data = readData();
    const oldFile = dataPath(data.settings);
    const newFile = path.join(dir, 'data.json');
    if (path.resolve(oldFile) !== path.resolve(newFile)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(oldFile, newFile);
    }
    data.settings.dataDir = dir;
    writeData(data);
    return dir;
  });
  ipcMain.handle('data:export', async (_e, data) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: '导出备份', defaultPath: 'prompt-vault-backup.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePath) return false;
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  });
  ipcMain.handle('data:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: '导入备份', filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths[0]) return null;
    const data = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    if (!isValidData(data)) throw new Error('备份文件格式不正确');
    writeData(data);
    return data;
  });
  ipcMain.handle('diff:lines', (_e, oldText, newText) => diffLines(oldText, newText));
  ipcMain.handle('diff:words', (_e, a, b) => diffWords(a, b));
}

app.whenReady().then(() => {
  registerIpc();
  const win = new BrowserWindow({
    width: 1180, height: 760, minWidth: 900, minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer/index.html'));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) app.quit(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
```

- [ ] **Step 3: 编写 `preload.cjs`**

```js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vault', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  exportData: (data) => ipcRenderer.invoke('data:export', data),
  importData: () => ipcRenderer.invoke('data:import'),
  getDir: () => ipcRenderer.invoke('data:get-dir'),
  setDir: () => ipcRenderer.invoke('data:set-dir'),
  diffLines: (a, b) => ipcRenderer.invoke('diff:lines', a, b),
  diffWords: (a, b) => ipcRenderer.invoke('diff:words', a, b)
});
```

- [ ] **Step 4: 编写 `renderer/index.html` 骨架**

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>PromptVault</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body data-theme="light">
  <div id="app">
    <aside id="sidebar">
      <div class="brand">PromptVault</div>
      <div class="section-head"><span>主题分类</span><button id="add-category" title="新建主题">+</button></div>
      <ul id="category-list"></ul>
      <input id="search" class="search" placeholder="搜索提示词标题…">
      <div class="section-head"><span>提示词</span><button id="new-prompt" title="新建提示词">+</button></div>
      <ul id="prompt-list"></ul>
    </aside>
    <main id="main">
      <header id="toolbar">
        <button id="btn-save" class="primary">保存</button>
        <button id="btn-history">历史版本</button>
        <button id="btn-back" hidden>返回编辑</button>
        <button id="btn-settings" class="ghost">设置</button>
      </header>
      <section id="view-editor">
        <input id="prompt-title" class="title-input" placeholder="提示词标题">
        <select id="prompt-category" class="category-select"></select>
        <textarea id="prompt-content" spellcheck="false" placeholder="在这里输入提示词内容…"></textarea>
        <div id="status-bar" class="status-bar"></div>
      </section>
      <section id="view-history" hidden></section>
      <section id="view-diff" hidden></section>
      <section id="view-settings" hidden></section>
    </main>
  </div>

  <dialog id="save-dialog">
    <form method="dialog">
      <h3>保存提示词</h3>
      <label>变更说明（可选）<input id="save-note" type="text" maxlength="120"></label>
      <label class="checkbox"><input id="save-upgrade" type="checkbox" checked> 作为新版本升级（版本号 +1）</label>
      <p class="hint" id="save-hint"></p>
      <div class="dialog-actions"><button value="cancel">取消</button><button value="ok" class="primary" id="save-confirm">保存</button></div>
    </form>
  </dialog>

  <dialog id="category-dialog">
    <form method="dialog">
      <h3 id="category-dialog-title">新建主题</h3>
      <label>主题名称<input id="category-name" type="text" maxlength="40" required></label>
      <div class="dialog-actions"><button value="cancel">取消</button><button value="ok" class="primary">确定</button></div>
    </form>
  </dialog>

  <script type="module" src="app.js"></script>
</body>
</html>
```

- [ ] **Step 5: 验证启动**

Run: `npm start`
Expected: Electron 窗口打开，显示空侧边栏和标题为 PromptVault 的窗口；DevTools console 无报错。

- [ ] **Step 6: 提交（如仓库存在）**

```powershell
git add package.json main.js preload.cjs renderer/index.html
git commit -m "feat: electron scaffold with storage IPC"
```
当前目录非 git 仓库时跳过。

---

### Task 2: 版本纯逻辑与单元测试（TDD）

**Files:**
- Create: `renderer/modules/version.js`
- Test: `test/version.test.js`

**Interfaces:**
- Consumes: 无
- Produces: `makeId(prefix)`, `createPrompt({title, categoryId, content, now})` 返回 prompt 对象；`applySave(prompt, {content, note, upgrade, now})` 返回新的 prompt 对象。

- [ ] **Step 1: 写失败测试 `test/version.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrompt, applySave } from '../renderer/modules/version.js';

const T = '2026-11-29T10:00:00.000Z';

test('createPrompt 生成 v1 初始版本', () => {
  const p = createPrompt({ title: 'A', categoryId: 'cat_x', content: 'hello', now: T });
  assert.equal(p.currentVersion, 1);
  assert.equal(p.versions.length, 1);
  assert.deepEqual(p.versions[0], { version: 1, content: 'hello', note: '初始版本', updatedAt: T });
});

test('applySave 升级时版本号 +1 且保留旧版', () => {
  const p = createPrompt({ title: 'A', categoryId: 'cat_x', content: 'v1内容', now: T });
  const q = applySave(p, { content: 'v2内容', note: '改动', upgrade: true, now: '2026-11-30T10:00:00.000Z' });
  assert.equal(q.currentVersion, 2);
  assert.equal(q.versions.length, 2);
  assert.equal(q.versions[0].content, 'v1内容');
  assert.equal(q.versions[1].content, 'v2内容');
  assert.equal(q.versions[1].note, '改动');
  assert.equal(p.currentVersion, 1); // 原对象不变
});

test('applySave 覆盖保存不增加版本', () => {
  const p = createPrompt({ title: 'A', categoryId: 'cat_x', content: '旧', now: T });
  const q = applySave(p, { content: '新', note: '修错字', upgrade: false, now: '2026-11-30T10:00:00.000Z' });
  assert.equal(q.currentVersion, 1);
  assert.equal(q.versions.length, 1);
  assert.equal(q.versions[0].content, '新');
  assert.equal(q.versions[0].note, '修错字');
  assert.equal(q.updatedAt, '2026-11-30T10:00:00.000Z');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test`
Expected: FAIL，提示找不到 `../renderer/modules/version.js`。

- [ ] **Step 3: 实现 `renderer/modules/version.js`**

```js
export function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createPrompt({ title, categoryId, content, now }) {
  return {
    id: makeId('prm'),
    categoryId,
    title,
    currentVersion: 1,
    updatedAt: now,
    versions: [{ version: 1, content, note: '初始版本', updatedAt: now }]
  };
}

export function applySave(prompt, { content, note, upgrade, now }) {
  const versions = prompt.versions.slice();
  const current = { ...versions[versions.length - 1] };
  if (upgrade) {
    versions.push({ version: prompt.currentVersion + 1, content, note: note || '', updatedAt: now });
  } else {
    current.content = content;
    if (note) current.note = note;
    current.updatedAt = now;
    versions[versions.length - 1] = current;
  }
  return {
    ...prompt,
    content: undefined,
    currentVersion: upgrade ? prompt.currentVersion + 1 : prompt.currentVersion,
    updatedAt: now,
    versions
  };
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test`
Expected: 3 个测试全部 PASS。

- [ ] **Step 5: 提交**

```powershell
git add renderer/modules/version.js test/version.test.js
git commit -m "test: version increment and overwrite semantics"
```

---

### Task 3: 主题、提示词 CRUD 与编辑保存界面

**Files:**
- Create: `renderer/modules/store.js`
- Create: `renderer/app.js`
- Create: `renderer/styles.css`

**Interfaces:**
- Consumes: `window.vault`（Task 1）、`createPrompt` / `applySave` / `makeId`（Task 2）
- Produces: `renderAll()`、`showEditor()`、`showHistory()` 等 UI 状态机；后续任务在此文件扩展 `showDiff()` 与 `showSettings()`。

- [ ] **Step 1: 编写 `renderer/modules/store.js`**

```js
export const vault = window.vault;

export async function loadData() {
  const data = await vault.loadData();
  applyTheme(data.settings.theme || 'light');
  return data;
}

export async function saveData(data) {
  await vault.saveData(data);
}

export function applyTheme(theme) {
  document.body.dataset.theme = theme;
}
```

- [ ] **Step 2: 编写 `renderer/styles.css`（基础布局）**

```css
:root { --bg:#f6f7fb; --panel:#fff; --text:#1e293b; --muted:#64748b; --border:#e2e8f0; --primary:#4f46e5; --add:#dcfce7; --del:#ffe4e6; --add-word:#15803d; --del-word:#b91c1c; }
body[data-theme="dark"] { --bg:#0f172a; --panel:#1e293b; --text:#e2e8f0; --muted:#94a3b8; --border:#334155; --add:#14532d; --del:#7f1d1d; --add-word:#86efac; --del-word:#fca5a5; }
* { box-sizing: border-box; }
body { margin:0; font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif; color:var(--text); background:var(--bg); }
#app { display:flex; height:100vh; }
#sidebar { width:268px; flex:0 0 268px; background:var(--panel); border-right:1px solid var(--border); display:flex; flex-direction:column; padding:14px; overflow:hidden; }
.brand { font-weight:700; font-size:17px; margin-bottom:16px; color:var(--primary); }
.section-head { display:flex; align-items:center; justify-content:space-between; margin:10px 0 6px; color:var(--muted); font-size:12px; font-weight:600; text-transform:uppercase; }
button { border:1px solid var(--border); background:var(--panel); color:var(--text); border-radius:6px; padding:5px 10px; cursor:pointer; font-size:13px; }
button:hover { border-color:var(--primary); color:var(--primary); }
button.primary { background:var(--primary); color:#fff; border-color:var(--primary); }
button.primary:hover { color:#fff; filter:brightness(1.1); }
button.ghost { border-color:transparent; background:transparent; }
ul { list-style:none; margin:0; padding:0; overflow-y:auto; }
#category-list { max-height:180px; }
#prompt-list { flex:1; }
#category-list li, #prompt-list li { padding:7px 9px; border-radius:6px; cursor:pointer; display:flex; align-items:center; justify-content:space-between; gap:6px; }
#category-list li:hover, #prompt-list li:hover { background:var(--bg); }
#category-list li.active, #prompt-list li.active { background:color-mix(in srgb, var(--primary) 14%, transparent); color:var(--primary); }
.search, .title-input, .category-select, input[type=text], textarea { width:100%; border:1px solid var(--border); border-radius:6px; padding:8px; background:var(--panel); color:var(--text); font:inherit; }
.search { margin:8px 0 2px; }
#main { flex:1; display:flex; flex-direction:column; min-width:0; padding:16px 20px; }
#toolbar { display:flex; gap:8px; margin-bottom:14px; align-items:center; }
#toolbar .ghost { margin-left:auto; }
#view-editor, #view-history, #view-diff, #view-settings { flex:1; display:flex; flex-direction:column; min-height:0; }
#view-editor[hidden], #view-history[hidden], #view-diff[hidden], #view-settings[hidden] { display:none; }
.title-input { font-size:17px; font-weight:600; margin-bottom:10px; }
.category-select { width:220px; margin-bottom:10px; }
textarea { flex:1; resize:none; font-family:Consolas,"Microsoft YaHei",monospace; line-height:1.6; min-height:200px; }
.status-bar { padding-top:8px; color:var(--muted); font-size:12px; }
dialog { border:1px solid var(--border); border-radius:10px; background:var(--panel); color:var(--text); padding:20px; min-width:340px; box-shadow:0 12px 40px #0003; }
dialog::backdrop { background:#0005; }
dialog h3 { margin-top:0; }
dialog label { display:block; margin:12px 0; color:var(--muted); }
dialog label input[type=text] { margin-top:4px; }
label.checkbox { display:flex; gap:8px; align-items:center; color:var(--text); }
label.checkbox input { width:auto; }
.hint { color:var(--muted); font-size:12px; }
.dialog-actions { display:flex; justify-content:flex-end; gap:8px; margin-top:18px; }
.empty { color:var(--muted); text-align:center; padding:30px; }
.version-row { display:flex; align-items:center; gap:8px; padding:10px; border:1px solid var(--border); border-radius:8px; margin-bottom:8px; }
.version-row .vno { font-weight:700; color:var(--primary); width:42px; }
.version-row .meta { flex:1; min-width:0; color:var(--muted); font-size:12px; }
.version-row .preview { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:340px; }
.diff-head { display:flex; gap:12px; align-items:center; margin-bottom:10px; }
.diff-stats { color:var(--muted); }
.diff-body { flex:1; display:flex; gap:8px; min-height:0; }
.diff-col { flex:1; min-width:0; overflow:auto; border:1px solid var(--border); border-radius:8px; background:var(--panel); }
.diff-line { display:flex; font-family:Consolas,monospace; font-size:12.5px; white-space:pre-wrap; word-break:break-word; min-height:19px; }
.diff-line .ln { width:38px; flex:0 0 38px; text-align:right; padding-right:8px; color:var(--muted); user-select:none; border-right:1px solid var(--border); }
.diff-line .tx { padding:0 8px; flex:1; }
.diff-line.added { background:var(--add); }
.diff-line.removed { background:var(--del); }
mark.word-add { background:color-mix(in srgb, var(--add-word) 28%, transparent); color:var(--add-word); border-radius:2px; }
mark.word-del { background:color-mix(in srgb, var(--del-word) 22%, transparent); color:var(--del-word); border-radius:2px; text-decoration:line-through; }
.settings-block { border:1px solid var(--border); border-radius:10px; padding:16px; margin-bottom:12px; }
.settings-block h3 { margin-top:0; font-size:15px; }
.path { font-family:Consolas,monospace; color:var(--muted); word-break:break-all; }
```

- [ ] **Step 3: 编写 `renderer/app.js`（状态机与 CRUD）**

```js
import { loadData, saveData, applyTheme } from './modules/store.js';
import { createPrompt, applySave, makeId } from './modules/version.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let data, selectedCategoryId = 'cat_uncategorized', selectedPromptId = null;
let view = 'editor';

function currentPrompt() { return data.prompts.find((p) => p.id === selectedPromptId); }
function activeVersion(p) { return p.versions[p.versions.length - 1]; }

async function persist() { await saveData(data); }

function renderCategories() {
  $('category-list').innerHTML = data.categories.map((c) =>
    `<li data-id="${esc(c.id)}" class="${c.id === selectedCategoryId ? 'active' : ''}">
       <span>${esc(c.name)}</span><span class="count">${data.prompts.filter((p) => p.categoryId === c.id).length}</span>
     </li>`).join('');
}

function renderPrompts() {
  const q = $('search').value.trim().toLowerCase();
  const list = data.prompts.filter((p) => p.categoryId === selectedCategoryId && (!q || p.title.toLowerCase().includes(q)));
  $('prompt-list').innerHTML = list.length
    ? list.map((p) => `<li data-id="${esc(p.id)}" class="${p.id === selectedPromptId ? 'active' : ''}"><span>${esc(p.title)}</span><small>v${p.currentVersion}</small></li>`).join('')
    : '<li class="empty">暂无提示词</li>';
}

function renderEditor() {
  const p = currentPrompt();
  $('prompt-title').value = p ? p.title : '';
  $('prompt-content').value = p ? activeVersion(p).content : '';
  const opts = data.categories.map((c) => `<option value="${esc(c.id)}" ${p && p.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  $('prompt-category').innerHTML = opts;
  $('status-bar').textContent = p ? `v${p.currentVersion} · 更新于 ${new Date(p.updatedAt).toLocaleString('zh-CN')}` : '尚未创建提示词';
}

function renderAll() {
  renderCategories();
  renderPrompts();
  if (view === 'editor') renderEditor();
  $('btn-back').hidden = view === 'editor';
}

function setView(next) {
  view = next;
  $('view-editor').hidden = next !== 'editor';
  $('view-history').hidden = next !== 'history';
  $('view-diff').hidden = next !== 'diff';
  $('view-settings').hidden = next !== 'settings';
  $('btn-save').hidden = next !== 'editor';
  $('btn-history').hidden = next !== 'editor';
  $('btn-back').hidden = next === 'editor';
  if (next === 'editor') renderEditor();
  if (next === 'history') renderHistory();
  if (next === 'settings') renderSettings();
}

function openCategoryDialog(mode) {
  const dlg = $('category-dialog');
  $('category-dialog-title').textContent = mode === 'edit' ? '重命名主题' : '新建主题';
  dlg.dataset.mode = mode;
  $('category-name').value = mode === 'edit' ? data.categories.find((c) => c.id === selectedCategoryId).name : '';
  dlg.showModal();
}

async function savePromptFlow() {
  const p = currentPrompt();
  if (!p) { alert('请先新建一个提示词'); return; }
  const dlg = $('save-dialog');
  $('save-note').value = '';
  $('save-upgrade').checked = true;
  $('save-hint').textContent = `当前版本 v${p.currentVersion}，取消勾选将直接覆盖当前版本。`;
  dlg.showModal();
  const result = await new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue), { once: true });
  });
  if (result !== 'ok') return;
  const note = $('save-note').value.trim();
  const upgrade = $('save-upgrade').checked;
  if (!upgrade && !confirm('不升级版本将覆盖当前版本内容，确定吗？')) return;
  data.prompts[data.prompts.indexOf(p)] = applySave(p, {
    content: $('prompt-content').value,
    note, upgrade, now: new Date().toISOString()
  });
  p.title = $('prompt-title').value.trim() || '未命名提示词';
  p.categoryId = $('prompt-category').value;
  await persist();
  renderAll();
}

function bindEvents() {
  $('category-list').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    selectedCategoryId = li.dataset.id;
    selectedPromptId = null;
    renderAll();
  });
  $('category-list').addEventListener('dblclick', (e) => {
    const li = e.target.closest('li[data-id]');
    if (li && li.dataset.id !== 'cat_uncategorized') { selectedCategoryId = li.dataset.id; openCategoryDialog('edit'); }
  });
  $('category-list').addEventListener('contextmenu', (e) => {
    const li = e.target.closest('li[data-id]');
    if (!li || li.dataset.id === 'cat_uncategorized') return;
    e.preventDefault();
    selectedCategoryId = li.dataset.id;
    if (confirm('删除该主题？其下的提示词将移入「未分类」。')) {
      data.prompts.forEach((p) => { if (p.categoryId === selectedCategoryId) p.categoryId = 'cat_uncategorized'; });
      data.categories = data.categories.filter((c) => c.id !== selectedCategoryId);
      selectedCategoryId = 'cat_uncategorized';
      selectedPromptId = null;
      persist().then(renderAll);
    }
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
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    selectedPromptId = li.dataset.id;
    setView('editor');
    renderAll();
  });
  $('search').addEventListener('input', renderPrompts);
  $('new-prompt').addEventListener('click', async () => {
    const title = prompt('新提示词标题：');
    if (!title || !title.trim()) return;
    const p = createPrompt({ title: title.trim(), categoryId: selectedCategoryId, content: '', now: new Date().toISOString() });
    data.prompts.push(p);
    selectedPromptId = p.id;
    await persist();
    setView('editor');
    renderAll();
  });
  $('btn-save').addEventListener('click', savePromptFlow);
  $('btn-history').addEventListener('click', () => setView('history'));
  $('btn-back').addEventListener('click', () => setView('editor'));
  $('btn-settings').addEventListener('click', () => setView('settings'));
  $('prompt-title').addEventListener('change', async () => {
    const p = currentPrompt();
    if (p) { p.title = $('prompt-title').value.trim() || '未命名提示词'; await persist(); renderPrompts(); }
  });
}

async function init() {
  data = await loadData();
  bindEvents();
  renderAll();
}
init().catch((err) => { console.error(err); alert('启动失败：' + err.message); });
```

注意：`renderHistory`、`renderSettings`、`showDiff` 在本任务中尚未定义，Task 4/5 会补全；为保证本任务可独立运行，Step 4 暂时在 `app.js` 末尾加入空实现：

```js
function renderHistory() { $('view-history').innerHTML = '<p class="empty">历史面板将在下一步实现</p>'; }
function renderSettings() { $('view-settings').innerHTML = '<p class="empty">设置面板将在下一步实现</p>'; }
```

- [ ] **Step 4: 验证 CRUD 流程**

Run: `npm start`
Expected: 可新建主题、双击重命名、右键删除；可新建提示词、输入内容并保存；状态栏显示 `v1`；再次保存勾选升级后显示 `v2`。

- [ ] **Step 5: 提交**

```powershell
git add renderer/app.js renderer/styles.css renderer/modules/store.js
git commit -m "feat: category and prompt CRUD with versioned save"
```

---

### Task 4: 行对齐与词级高亮纯逻辑（TDD）

**Files:**
- Create: `renderer/modules/diff-view.js`
- Test: `test/diff-align.test.js`

**Interfaces:**
- Consumes: `diff` 包的 `diffLines` / `diffWords`（测试中直接导入）
- Produces: `alignLines(oldText, newText, diffLinesFn)` 返回行对数组 `[{ left, right, leftNo, rightNo, type }]`；`escapeHtml(s)`；`renderInlineWords(a, b, diffWordsFn)` 返回 HTML 字符串。

- [ ] **Step 1: 写失败测试 `test/diff-align.test.js`**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import diffPkg from 'diff';
import { alignLines, renderInlineWords, escapeHtml } from '../renderer/modules/diff-view.js';
const { diffLines, diffWords } = diffPkg;

test('纯新增行', () => {
  const rows = alignLines('a\nb\n', 'a\nx\nb\n', diffLines);
  assert.deepEqual(rows.map((r) => r.type), ['same', 'added', 'same']);
  assert.equal(rows[1].right, 'x');
  assert.equal(rows[1].left, null);
});

test('修改行被配对', () => {
  const rows = alignLines('a\nold\n', 'a\nnew\n', diffLines);
  assert.deepEqual(rows.map((r) => r.type), ['same', 'changed']);
  assert.equal(rows[1].left, 'old');
  assert.equal(rows[1].right, 'new');
});

test('纯删除行', () => {
  const rows = alignLines('a\nb\nc\n', 'a\nc\n', diffLines);
  assert.deepEqual(rows.map((r) => r.type), ['same', 'removed', 'same']);
});

test('空文本与末尾换行', () => {
  assert.deepEqual(alignLines('', '', diffLines), []);
  const rows = alignLines('a\n', 'a', diffLines);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'same');
});

test('行内词级高亮只标记变化词', () => {
  const { left, right } = renderInlineWords('hello world', 'hello there', diffWords);
  assert.match(left, /hello /);
  assert.match(left, /<mark class="word-del">world<\/mark>/);
  assert.match(right, /<mark class="word-add">there<\/mark>/);
  assert.doesNotMatch(left, /<mark[^>]*>hello/);
});

test('escapeHtml 转义特殊字符', () => {
  assert.equal(escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test`
Expected: FAIL，找不到 `diff-view.js`。

- [ ] **Step 3: 实现 `renderer/modules/diff-view.js`**

```js
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function splitLines(value) {
  if (value === '') return [];
  const arr = value.split('\n');
  if (arr[arr.length - 1] === '') arr.pop();
  return arr;
}

export function alignLines(oldText, newText, diffLinesFn) {
  const parts = diffLinesFn(oldText ?? '', newText ?? '');
  const ops = [];
  for (const part of parts) {
    const type = part.added ? 'added' : part.removed ? 'removed' : 'same';
    for (const text of splitLines(part.value)) ops.push({ type, text });
  }
  const rows = [];
  let removed = [], added = [], leftNo = 0, rightNo = 0;
  const push = (left, right) => {
    rows.push({ left, right,
      leftNo: left === null ? null : ++leftNo,
      rightNo: right === null ? null : ++rightNo,
      type: left !== null && right !== null ? 'changed' : left !== null ? 'removed' : 'added' });
  };
  const flush = () => {
    const n = Math.max(removed.length, added.length);
    for (let i = 0; i < n; i++) push(removed[i] ?? null, added[i] ?? null);
    removed = []; added = [];
  };
  for (const op of ops) {
    if (op.type === 'same') { flush(); push(op.text, op.text); }
    else if (op.type === 'removed') removed.push(op.text);
    else added.push(op.text);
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
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test`
Expected: 所有测试 PASS（含 Task 2 的 3 个）。

- [ ] **Step 5: 提交**

```powershell
git add renderer/modules/diff-view.js test/diff-align.test.js
git commit -m "test: line alignment and word-level diff"
```

---

### Task 5: 历史面板与左右差异视图

**Files:**
- Modify: `renderer/app.js`（替换 Task 3 的两个占位函数，新增 `openDiff`）
- Modify: `renderer/modules/diff-view.js`（新增 DOM 渲染函数）

**Interfaces:**
- Consumes: `alignLines`, `renderInlineWords`, `escapeHtml`（Task 4）；`window.vault.diffLines/diffWords`（Task 1）
- Produces: `renderHistory()`, `openDiff(promptId, vA, vB)`，供 UI 调用。

- [ ] **Step 1: 在 `diff-view.js` 末尾追加 DOM 渲染函数**

```js
export function renderDiffInto(container, rows, inlinePairs) {
  const side = (which) => rows.map((row, i) => {
    const text = row[which];
    if (text === null) return '<div class="diff-line"><span class="ln"></span><span class="tx"></span></div>';
    const cls = row.type === 'same' ? '' : (which === 'left' ? 'removed' : 'added');
    const html = inlinePairs[i] ? inlinePairs[i][which] : escapeHtml(text);
    return `<div class="diff-line ${cls}"><span class="ln">${row[which + 'No'] ?? ''}</span><span class="tx">${html || ' '}</span></div>`;
  }).join('');
  container.innerHTML = `<div class="diff-body"><div class="diff-col">${side('left')}</div><div class="diff-col">${side('right')}</div></div>`;
}
```

- [ ] **Step 2: 在 `app.js` 顶部追加 import**

```js
import { alignLines, renderInlineWords, renderDiffInto, escapeHtml } from './modules/diff-view.js';
```

并删除 Task 3 的两个占位函数，替换为以下实现：

```js
let leftPick = null, rightPick = null;

async function inlinePair(left, right) {
  const segs = await window.vault.diffWords(left, right);
  const build = (which) => segs.map((s) => {
    const html = escapeHtml(s.value);
    if (!s.added && !s.removed) return html;
    if (which === 'left' && s.removed) return `<mark class="word-del">${html}</mark>`;
    if (which === 'right' && s.added) return `<mark class="word-add">${html}</mark>`;
    return '';
  }).join('');
  return { left: build('left'), right: build('right') };
}

function renderHistory() {
  const p = currentPrompt();
  if (!p) { $('view-history').innerHTML = '<p class="empty">请先选择提示词</p>'; return; }
  const rows = p.versions.slice().reverse().map((v) => `
    <div class="version-row">
      <span class="vno">v${v.version}</span>
      <span class="meta">${new Date(v.updatedAt).toLocaleString('zh-CN')} · ${esc(v.note || '无说明')}
        <div class="preview">${esc(v.content.slice(0, 80))}</div></span>
      <button data-act="left" data-v="${v.version}">设为左侧</button>
      <button data-act="right" data-v="${v.version}">设为右侧</button>
      <button data-act="view" data-v="${v.version}">预览</button>
    </div>`).join('');
  $('view-history').innerHTML = `
    <h2 style="margin:0 0 12px">历史版本 · ${esc(p.title)}</h2>
    <div id="history-list">${rows}</div>
    <div id="history-preview" class="settings-block" hidden></div>
    <div class="diff-head">
      <span>对比：<b id="pick-left">${leftPick ? 'v' + leftPick : '未选择'}</b> ↔ <b id="pick-right">${rightPick ? 'v' + rightPick : '未选择'}</b></span>
      <button id="btn-diff" class="primary" ${leftPick && rightPick ? '' : 'disabled'}>对比</button>
    </div>`;
}

async function openDiff(promptId, vA, vB) {
  const p = data.prompts.find((x) => x.id === promptId);
  const a = p.versions.find((v) => v.version === vA).content;
  const b = p.versions.find((v) => v.version === vB).content;
  const parts = await window.vault.diffLines(a, b);
  const rows = alignLines(a, b, () => parts);
  const inlinePairs = [];
  for (const row of rows) inlinePairs.push(row.type === 'changed' ? await inlinePair(row.left, row.right) : null);
  const added = rows.filter((r) => r.type === 'added' || r.type === 'changed').length;
  const removed = rows.filter((r) => r.type === 'removed' || r.type === 'changed').length;
  $('view-diff').innerHTML = `
    <div class="diff-head">
      <h2 style="margin:0">v${vA} ↔ v${vB}</h2>
      <span class="diff-stats">+${added} / -${removed}</span>
      <button id="btn-swap">交换左右</button>
    </div>
    <div id="diff-container" style="flex:1;display:flex;min-height:0"></div>`;
  renderDiffInto($('diff-container'), rows, inlinePairs);
  $('btn-swap').addEventListener('click', () => openDiff(promptId, vB, vA));
  setView('diff');
}
```

- [ ] **Step 3: 在 `bindEvents()` 中追加历史面板事件**

```js
$('view-history').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const v = Number(btn.dataset.v);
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
});
$('view-history').addEventListener('click', (e) => {
  if (e.target.id === 'btn-diff' && leftPick && rightPick) openDiff(selectedPromptId, leftPick, rightPick);
});
```

- [ ] **Step 4: 在 `setView()` 进入 history 时重置选择**

将 `setView()` 的第一行改为：
```js
function setView(next) {
  const prev = view;
  if (next === 'history' && prev !== 'history') { leftPick = null; rightPick = null; }
```
（原函数其余内容保持不变。）

- [ ] **Step 5: 验证历史与对比**

Run: `npm start`，创建一个提示词并做 3 次升级保存（内容各不相同），打开历史面板，分别设 v1 为左侧、v3 为右侧，点击「对比」。
Expected: 显示 `v1 ↔ v3`、统计数字、左右两栏；新增行绿底、删除行红底、修改行词级标亮；点击「交换左右」后左右互换且统计同步变化。

- [ ] **Step 6: 提交**

```powershell
git add renderer/app.js renderer/modules/diff-view.js
git commit -m "feat: history panel and side-by-side diff view"
```

---

### Task 6: 设置面板、导入导出与数据目录迁移

**Files:**
- Modify: `renderer/app.js`（实现 `renderSettings()` 并绑定事件）

**Interfaces:**
- Consumes: `window.vault.getDir/setDir/exportData/importData`（Task 1）、`loadData`（Task 3）
- Produces: `renderSettings()` 完整实现。

- [ ] **Step 1: 替换 `renderSettings()` 占位实现**

```js
async function renderSettings() {
  const dir = await window.vault.getDir();
  const isDark = data.settings.theme === 'dark';
  $('view-settings').innerHTML = `
    <h2 style="margin:0 0 16px">设置</h2>
    <div class="settings-block">
      <h3>数据目录</h3>
      <p class="path">${esc(dir)}</p>
      <button id="btn-change-dir">更改目录…</button>
      <p class="hint">更改后现有数据文件会复制到新目录，后续保存到新位置。</p>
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
```

- [ ] **Step 2: 在 `bindEvents()` 中追加设置事件（使用事件委托，因为内容是动态生成的）**

```js
$('view-settings').addEventListener('click', async (e) => {
  const id = e.target.id;
  if (id === 'btn-change-dir') {
    const dir = await window.vault.setDir();
    if (dir) { data.settings.dataDir = dir; await persist(); renderSettings(); }
  }
  if (id === 'btn-export') {
    const ok = await window.vault.exportData(data);
    alert(ok ? '备份已导出' : '已取消导出');
  }
  if (id === 'btn-import') {
    if (!confirm('导入会覆盖当前全部数据，确定继续吗？')) return;
    const imported = await window.vault.importData();
    if (imported) { data = imported; applyTheme(data.settings.theme || 'light'); selectedPromptId = null; renderAll(); renderSettings(); alert('导入成功'); }
  }
  if (id === 'btn-theme') {
    data.settings.theme = data.settings.theme === 'dark' ? 'light' : 'dark';
    applyTheme(data.settings.theme);
    await persist();
    renderSettings();
  }
});
```

- [ ] **Step 3: 完整验收**

Run: `npm test` 然后 `npm start`。
Expected: 测试全部通过；界面中完成：建主题 → 建提示词 → 升级保存 3 次 → 历史对比 → 覆盖保存版本不变 → 导出备份 → 导入恢复 → 更改 dataDir 后重启数据仍在 → 主题切换生效。

- [ ] **Step 4: 提交**

```powershell
git add renderer/app.js
git commit -m "feat: settings, backup import/export, data dir migration"
```

---

## 自检记录（编写后）

- 规格 §2 技术选型 → Task 1；§3 文件结构 → Task 1-4；§4 数据模型 → Task 1/2；§5 存储与异常 → Task 1/6；§6 界面交互 → Task 3/5/6；§7 差异算法 → Task 4/5；§8 安全边界 → Task 1；§9 测试验收 → Task 2/4/6。无遗漏章节。
- 类型一致性：`createPrompt`、`applySave`、`alignLines`、`renderInlineWords`、`renderDiffInto`、`inlinePair` 在各任务中签名一致；`window.vault` 方法名与 preload 暴露名一致。
- 歧义修正：`renderInlineWords` 返回 `{left, right}`；`openDiff` 使用 `inlinePair` 异步版本；`setView` 用 `prev` 判断进入 history。
