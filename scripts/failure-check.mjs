import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require('D:/env/node/node_global/node_modules/puppeteer-core');
const root = path.dirname(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')));
const exe = path.join(root, 'node_modules/electron/dist/electron.exe');
const appData = process.env.APPDATA;
const configFile = path.join(appData, 'PromptVault', 'config.json');
const saved = fs.existsSync(configFile) ? fs.readFileSync(configFile) : null;
const dir = path.join(root, 'diag-fail-data');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'data.json'), '{ this is not json', 'utf8');
fs.mkdirSync(path.dirname(configFile), { recursive: true });
fs.writeFileSync(configFile, JSON.stringify({ dataDir: dir }), 'utf8');

const port = 9253;
const app = spawn(exe, ['.', `--remote-debugging-port=${port}`], { cwd: root, stdio: 'ignore' });
const logs = [];
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
  const page = (await browser.pages()).find((p) => p.url().includes('index.html'));
  page.on('console', (m) => logs.push(`console.${m.type()}: ${m.text().slice(0, 160)}`));
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message.slice(0, 160)));
  page.on('dialog', (d) => logs.push('ui-dialog: ' + d.message().slice(0, 160)));
  await page.waitForSelector('#category-list li');
  const state = await page.evaluate(async () => ({
    prompts: (await window.vault.loadData()).prompts.length,
    status: document.getElementById('status-bar').textContent,
    bodyText: document.body.innerText.slice(0, 120)
  }));
  const corruptFiles = fs.readdirSync(dir).filter((f) => f.includes('.corrupt.'));
  const visibleNotice = state.status.includes('数据文件损坏');
  await page.evaluate(() => {
    const reason = new Error('模拟异步失败');
    const promise = Promise.reject(reason);
    promise.catch(() => {});
    window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', { promise, reason }));
  });
  await new Promise((r) => setTimeout(r, 300));
  const rejectNotice = await page.$eval('#status-bar', (e) => e.textContent);
  console.log(JSON.stringify({ state, corruptFiles, visibleNotice, rejectNotice, logs }, null, 2));
  if (!visibleNotice) throw new Error('失败提示未显示在提示行');
  if (!rejectNotice.includes('操作失败')) throw new Error('异步失败未显示在提示行');
  await browser.disconnect();
} finally {
  app.kill();
  try { require('node:child_process').execSync(`taskkill /PID ${app.pid} /T /F`, { stdio: 'ignore' }); } catch {}
  if (saved) fs.writeFileSync(configFile, saved);
  else fs.rmSync(configFile, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
}
