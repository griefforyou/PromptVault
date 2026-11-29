import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require('D:/env/node/node_global/node_modules/puppeteer-core');
const root = path.dirname(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')));
const exe = path.join(root, 'node_modules/electron/dist/electron.exe');
const appData = process.env.APPDATA || process.env.HOME;
const configDir = path.join(appData, 'PromptVault');
const configFile = path.join(configDir, 'config.json');
const draftFile = path.join(configDir, 'drafts.json');
const savedConfig = fs.existsSync(configFile) ? fs.readFileSync(configFile) : null;
fs.rmSync(configDir, { recursive: true, force: true });
fs.rmSync(path.join(appData, 'prompt-vault'), { recursive: true, force: true });

function assert(cond, msg) {
  if (!cond) throw new Error('验收失败：' + msg);
}

let app;
async function launch(port) {
  app = spawn(exe, ['.', `--remote-debugging-port=${port}`], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
  const page = (await browser.pages()).find((p) => p.url().includes('index.html'));
  page.setDefaultTimeout(10000);
  page.on('dialog', async (d) => d.accept());
  await page.waitForSelector('#category-list li');
  return { browser, page };
}

function killApp() {
  app.kill();
  try { require('node:child_process').execSync(`taskkill /PID ${app.pid} /T /F`, { stdio: 'ignore' }); } catch {}
}

try {
  const { browser, page } = await launch(9250);

  // 新建主题 + 提示词（回车保存）
  await page.click('#add-category');
  await page.waitForFunction(() => document.getElementById('category-dialog').open);
  await page.focus('#category-name');
  await page.$eval('#category-name', (e) => { e.value = '测试主题'; });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('#category-list li')].some((e) => e.textContent.includes('测试主题')));

  await page.click('#new-prompt');
  await page.waitForFunction(() => document.getElementById('prompt-dialog').open);
  await page.focus('#new-prompt-title');
  await page.$eval('#new-prompt-title', (e) => { e.value = '变量提示词'; });
  await page.keyboard.press('Enter');
  await page.waitForSelector('#prompt-list li[data-id]');

  // 草稿落盘
  const draftContent = '请润色 {{标题}}，保持 {{语气}}。';
  await page.$eval('#prompt-content', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, draftContent);
  await new Promise((r) => setTimeout(r, 900));
  assert(fs.existsSync(draftFile), '草稿文件已写入');
  const savedDrafts = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
  assert(Object.values(savedDrafts).some((d) => d.content === draftContent), '草稿内容落盘');

  // 变量填充并复制
  await page.click('#btn-vars');
  await page.waitForFunction(() => document.getElementById('variables-dialog').open);
  assert((await page.$$eval('#variable-fields input[data-name]', (els) => els.map((e) => e.dataset.name))).join(',') === '标题,语气', '识别变量');
  await page.$eval('#variable-fields input[data-name="标题"]', (e) => { e.value = '周报'; });
  await page.$eval('#variable-fields input[data-name="语气"]', (e) => { e.value = '正式'; });
  await page.click('#vars-confirm');
  await page.waitForFunction(() => document.getElementById('status-bar').textContent.includes('已复制填充后的提示词'));
  await page.click('#btn-copy');
  await page.waitForFunction(() => document.getElementById('status-bar').textContent.includes('已复制原文到剪贴板'));

  // 保存 v1、升级 v2，再删除 v2
  await page.click('#btn-save');
  await page.waitForFunction(() => document.getElementById('save-dialog').open);
  await page.click('#save-confirm');
  await page.waitForFunction(() => !document.getElementById('save-dialog').open &&
    document.getElementById('status-bar').textContent.includes('v1'));
  await page.$eval('#prompt-content', (el) => { el.value = '第二版内容'; });
  await page.click('#btn-save');
  await page.waitForFunction(() => document.getElementById('save-dialog').open);
  await page.click('#save-confirm');
  await page.waitForFunction(() => !document.getElementById('save-dialog').open &&
    document.getElementById('status-bar').textContent.includes('v2'));
  await page.click('#btn-history');
  await page.waitForSelector('#history-list .version-row');
  assert((await page.$$eval('#history-list .version-row', (els) => els.length)) === 2, '删除前 2 个版本');
  await page.click('button[data-act="delete-version"][data-v="2"]');
  await page.waitForFunction(() => document.querySelectorAll('#history-list .version-row').length === 1);
  assert((await page.$eval('#status-bar', (e) => e.textContent)).length > 0, '删除版本后界面正常');

  // 重启恢复草稿
  await page.click('#btn-back');
  const restoreDraft = '重启后应恢复的草稿';
  await page.$eval('#prompt-content', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, restoreDraft);
  await new Promise((r) => setTimeout(r, 900));
  await browser.disconnect();
  killApp();
  await new Promise((r) => setTimeout(r, 700));

  const second = await launch(9251);
  const catIdx = await second.page.$$eval('#category-list li', (els) => els.findIndex((e) => e.dataset.id !== 'cat_uncategorized'));
  await second.page.click(`#category-list li:nth-child(${catIdx + 1})`);
  await second.page.waitForSelector('#prompt-list li[data-id]');
  await second.page.click('#prompt-list li[data-id]');
  await second.page.waitForFunction((v) => document.getElementById('prompt-content').value === v, {}, restoreDraft);
  assert(true, '重启后草稿恢复');

  // 删除提示词
  const before = await second.page.$$eval('#prompt-list li[data-id]', (els) => els.length);
  await second.page.click('#prompt-list button[data-act="delete-prompt"]');
  await second.page.waitForFunction((n) => document.querySelectorAll('#prompt-list li[data-id]').length === n - 1, {}, before);
  assert(true, '删除提示词');
  await second.browser.disconnect();

  console.log('P0 CHECK PASS');
} finally {
  killApp();
  if (savedConfig) fs.writeFileSync(configFile, savedConfig);
  else fs.rmSync(configFile, { force: true });
}
