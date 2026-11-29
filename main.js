import { app, BrowserWindow, ipcMain, dialog, clipboard } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffLines, diffWords } from 'diff';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 固定使用 APPDATA/PromptVault，避免开发版与打包版 userData 不一致导致配置丢失。
const configRoot = () => path.join(app.getPath('appData'), 'PromptVault');
const defaultDir = configRoot;
const configPath = () => path.join(configRoot(), 'config.json');

// 迁移旧版本（写在 userData/prompt-vault 下）的配置与数据。
function migrateLegacy() {
  if (fs.existsSync(configPath())) return;
  const appData = app.getPath('appData');
  const candidates = [
    path.join(appData, 'prompt-vault', 'prompt-vault'),
    path.join(appData, 'prompt-vault'),
    path.join(appData, 'PromptVault', 'prompt-vault')
  ];
  for (const dir of candidates) {
    const oldCfg = path.join(dir, 'config.json');
    const oldData = path.join(dir, 'data.json');
    if (!fs.existsSync(oldCfg) && !fs.existsSync(oldData)) continue;
    fs.mkdirSync(configRoot(), { recursive: true });
    if (fs.existsSync(oldCfg)) fs.copyFileSync(oldCfg, configPath());
    const newDefaultData = path.join(configRoot(), 'data.json');
    if (fs.existsSync(oldData) && !fs.existsSync(newDefaultData)) fs.copyFileSync(oldData, newDefaultData);
    break;
  }
}

function readConfigDir() {
  try {
    const c = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    return typeof c.dataDir === 'string' ? c.dataDir : '';
  } catch {
    return '';
  }
}

function writeConfigDir(dir) {
  fs.mkdirSync(configRoot(), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify({ dataDir: dir }), 'utf8');
}

const dataPath = () => path.join(readConfigDir() || defaultDir(), 'data.json');
const draftsPath = () => path.join(path.dirname(dataPath()), 'drafts.json');

function readDrafts() {
  try {
    const d = JSON.parse(fs.readFileSync(draftsPath(), 'utf8'));
    return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  } catch {
    return {};
  }
}

function writeDrafts(drafts) {
  if (!drafts || typeof drafts !== 'object' || Array.isArray(drafts)) throw new Error('非法草稿数据');
  const file = draftsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(drafts, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function initialData() {
  return {
    schemaVersion: 1,
    settings: { dataDir: readConfigDir(), theme: 'light' },
    categories: [{ id: 'cat_uncategorized', name: '未分类', color: '#64748b' }],
    prompts: []
  };
}

function isValidData(d) {
  return d && d.schemaVersion === 1 && Array.isArray(d.categories) && Array.isArray(d.prompts)
    && d.settings && typeof d.settings === 'object';
}

function readData() {
  const file = dataPath();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const data = initialData();
    writeData(data);
    return data;
  }
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isValidData(data)) throw new Error('invalid schema');
    data.settings.dataDir = readConfigDir();
    return data;
  } catch (err) {
    const backup = `${file}.corrupt.${Date.now()}`;
    fs.renameSync(file, backup);
    lastNotice = `数据文件损坏，已备份为 ${path.basename(backup)}，程序以空数据启动。`;
    console.error(lastNotice, err);
    return initialData();
  }
}

function writeData(data) {
  if (!isValidData(data)) throw new Error('拒绝写入非法数据');
  const file = dataPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

let draftsDirty = false;
let lastNotice = '';

function registerIpc() {
  ipcMain.handle('data:notice', () => {
    const notice = lastNotice;
    lastNotice = '';
    return notice;
  });
  ipcMain.handle('draft:load', () => readDrafts());
  ipcMain.handle('draft:save', (_e, drafts) => { writeDrafts(drafts); return true; });
  ipcMain.handle('draft:dirty', (_e, dirty) => { draftsDirty = !!dirty; return true; });
  ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text ?? '')); return true; });

  ipcMain.handle('data:load', () => readData());
  ipcMain.handle('data:save', (_e, data) => { writeData(data); return true; });

  ipcMain.handle('data:get-dir', () => readConfigDir() || defaultDir());

  ipcMain.handle('data:get-info', () => {
    const file = dataPath();
    return {
      configPath: configPath(),
      dataPath: file,
      dataDir: path.dirname(file),
      exists: fs.existsSync(file)
    };
  });

  ipcMain.handle('data:set-dir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (canceled || !filePaths[0]) return null;
    const dir = filePaths[0];
    const oldFile = dataPath();
    const newFile = path.join(dir, 'data.json');

    if (path.resolve(oldFile) !== path.resolve(newFile)) {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(newFile)) {
        const choice = dialog.showMessageBoxSync({
          type: 'question',
          buttons: ['保留目标目录的数据', '用当前数据覆盖', '取消'],
          defaultId: 0,
          cancelId: 2,
          title: '目标目录已存在数据文件',
          message: `目标目录中已存在 data.json：\n${newFile}\n\n请选择如何处理。`
        });
        if (choice === 2) return null;
        if (choice === 1) {
          const backup = `${newFile}.bak.${Date.now()}`;
          fs.copyFileSync(newFile, backup);
          fs.copyFileSync(oldFile, newFile);
        }
      } else {
        fs.copyFileSync(oldFile, newFile);
      }
    }

    const oldDrafts = draftsPath();
    const newDrafts = path.join(dir, 'drafts.json');
    writeConfigDir(dir);
    if (path.resolve(oldDrafts) !== path.resolve(newDrafts) && fs.existsSync(oldDrafts)) {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(newDrafts)) fs.copyFileSync(newDrafts, `${newDrafts}.bak.${Date.now()}`);
      fs.copyFileSync(oldDrafts, newDrafts);
    }
    const data = readData();
    data.settings.dataDir = dir;
    writeData(data);
    return { dir, data };
  });

  ipcMain.handle('data:export', async (_e, data) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: '导出备份',
      defaultPath: 'prompt-vault-backup.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePath) return false;
    fs.writeFileSync(filePath, JSON.stringify({ ...data, drafts: readDrafts() }, null, 2), 'utf8');
    return true;
  });

  ipcMain.handle('data:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: '导入备份',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (canceled || !filePaths[0]) return null;
    const data = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    if (!isValidData(data)) throw new Error('备份文件格式不正确');
    if (data.drafts && typeof data.drafts === 'object' && !Array.isArray(data.drafts)) {
      writeDrafts(data.drafts);
      delete data.drafts;
    }
    writeData(data);
    return data;
  });

  ipcMain.handle('diff:lines', (_e, oldText, newText) => diffLines(oldText, newText));
  ipcMain.handle('diff:words', (_e, a, b) => diffWords(a, b));
  ipcMain.handle('diff:words-batch', (_e, pairs) => pairs.map(([a, b]) => diffWords(a, b)));
}

app.whenReady().then(() => {
  migrateLegacy();
  registerIpc();
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer/index.html'));

  let closing = false;
  win.on('close', (e) => {
    if (closing || !draftsDirty) return;
    e.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['继续编辑', '仍然退出'],
      defaultId: 0,
      cancelId: 0,
      title: '有未保存的草稿',
      message: '有提示词尚未保存为版本。草稿已自动暂存，下次启动会恢复。确定退出吗？'
    });
    if (choice === 1) {
      closing = true;
      win.destroy();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
