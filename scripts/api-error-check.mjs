import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require('D:/env/node/node_global/node_modules/puppeteer-core');
const root = path.dirname(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')));
const exe = path.join(root, 'node_modules/electron/dist/electron.exe');
const port = 9254;
const app = spawn(exe, ['.', `--remote-debugging-port=${port}`], { cwd: root, stdio: 'ignore' });

async function waitForCdp() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('CDP 未就绪');
}

function assert(cond, msg) {
  if (!cond) throw new Error('验证失败：' + msg);
}

try {
  await waitForCdp();
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
  const page = (await browser.pages()).find((p) => p.url().includes('index.html'));
  page.setDefaultTimeout(10000);
  const logs = [];
  page.on('console', (m) => logs.push(`console.${m.type()}: ${m.text().slice(0, 140)}`));
  page.on('pageerror', (e) => logs.push('pageerror: ' + e.message.slice(0, 140)));
  await page.waitForSelector('#category-list li');

  // 正常路径：IPC 往返可用
  const drafts = await page.evaluate(() => window.vault.loadDrafts());
  assert(drafts && typeof drafts === 'object', 'loadDrafts 正常返回');

  // 错误路径 1：主进程校验失败，invoke 应 reject 并显示在提示行
  await page.evaluate(() => { window.vault.saveData({ schemaVersion: 99 }); });
  await new Promise((r) => setTimeout(r, 400));
  const status1 = await page.$eval('#status-bar', (e) => e.textContent);
  assert(status1.includes('操作失败') && status1.includes('拒绝写入非法数据'), '非法数据写入错误已提示: ' + status1);

  // 错误路径 2：参数类型错误导致的 IPC 异常
  await page.evaluate(() => { window.vault.diffWordsBatch(null); });
  await new Promise((r) => setTimeout(r, 400));
  const status2 = await page.$eval('#status-bar', (e) => e.textContent);
  assert(status2.includes('操作失败'), '参数错误已提示: ' + status2);

  // 错误路径 3：渲染进程主动抛错
  await page.evaluate(() => { setTimeout(() => { throw new Error('模拟同步错误'); }, 0); });
  await new Promise((r) => setTimeout(r, 400));
  const status3 = await page.$eval('#status-bar', (e) => e.textContent);
  assert(status3.includes('运行错误'), '同步错误已提示: ' + status3);

  console.log(JSON.stringify({ status1, status2, status3, logs }, null, 2));
  console.log('API ERROR PATH CHECK PASS');
  await browser.disconnect();
} finally {
  app.kill();
  try { require('node:child_process').execSync(`taskkill /PID ${app.pid} /T /F`, { stdio: 'ignore' }); } catch {}
}
