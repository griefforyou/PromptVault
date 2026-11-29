import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require('D:/env/node/node_global/node_modules/puppeteer-core');
const root = path.dirname(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')));
const packaged = process.env.PACKAGED === '1';
const exe = packaged ? path.join(root, 'dist/win-unpacked/PromptVault.exe') : path.join(root, 'node_modules/electron/dist/electron.exe');
const port = 9240;
const app = spawn(exe, packaged ? [`--remote-debugging-port=${port}`] : ['.', `--remote-debugging-port=${port}`], { cwd: packaged ? path.dirname(exe) : root, stdio: 'ignore' });

async function waitForCdp() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('CDP 未就绪');
}

try {
  await waitForCdp();
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
  const page = (await browser.pages()).find((p) => p.url().includes('index.html'));
  page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 200)));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 200)));
  await page.waitForSelector('#category-list li');

  const cats = await page.$$eval('#category-list li', (els) => els.map((e) => e.dataset.id));
  console.log('categories:', cats);
  const idx = await page.$$eval('#category-list li', (els) => els.findIndex((e) => e.dataset.id !== 'cat_uncategorized'));
  if (idx >= 0) await page.click(`#category-list li:nth-child(${idx + 1})`);
  await page.waitForSelector('#prompt-list li[data-id]');
  await page.click('#prompt-list li[data-id]');
  await page.click('#btn-history');
  await page.waitForSelector('#history-list .version-row');
  console.log('versions:', await page.$$eval('#history-list .version-row', (els) => els.length));
  await page.click('button[data-act="left"][data-v="1"]');
  await page.click('button[data-act="right"][data-v="2"]');
  await page.waitForFunction(() => !document.getElementById('btn-diff').disabled);

  const t0 = Date.now();
  await page.click('#btn-diff');
  console.log('click compare dispatched, ms:', Date.now() - t0);

  try {
    await page.waitForSelector('#diff-container .diff-line', { timeout: 15000 });
    console.log('diff rendered, ms:', Date.now() - t0);
  } catch (e) {
    console.log('diff render timeout:', e.message.slice(0, 100));
  }

  const alive = await Promise.race([
    page.evaluate(() => ({ rows: document.querySelectorAll('.diff-line').length, h2: document.querySelector('#view-diff h2')?.textContent })).then((r) => ({ ok: true, r })),
    new Promise((r) => setTimeout(() => r({ ok: false }), 8000))
  ]);
  console.log('renderer responsive:', JSON.stringify(alive), 'elapsed:', Date.now() - t0);

  const box = await page.$eval('.diff-col', (e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  for (let i = 0; i < 5; i++) {
    const t = Date.now();
    await page.mouse.click(box.x + i * 5, box.y + i * 7);
    const responsive = await Promise.race([
      page.evaluate(() => document.querySelectorAll('.diff-line').length).then((v) => 'rows=' + v),
      new Promise((r) => setTimeout(() => r('BLOCKED'), 4000))
    ]);
    console.log('content click', i, 'ms:', Date.now() - t, 'responsive:', responsive);
  }
  await page.mouse.move(box.x, box.y);
  await page.mouse.wheel({ deltaY: 600 });
  for (let i = 0; i < 30; i++) {
    await page.mouse.wheel({ deltaY: 80 });
    await new Promise((r) => setTimeout(r, 60));
  }
  const samples = [];
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 150));
    samples.push(await Promise.race([
      page.evaluate(() => {
        const c = document.querySelectorAll('.diff-col');
        return [Math.round(c[0].scrollTop), Math.round(c[1].scrollTop)];
      }),
      new Promise((r) => setTimeout(() => r('BLOCKED'), 3000))
    ]));
  }
  console.log('scroll samples:', JSON.stringify(samples));

  for (const [label, selector] of [
    ['swap', '#btn-swap'],
    ['back', '#btn-back'],
    ['history', '#btn-history'],
    ['compare again', '#btn-diff']
  ]) {
    const t = Date.now();
    await page.click(selector);
    const responsive = await Promise.race([
      page.evaluate(() => document.querySelectorAll('.diff-line').length).then((v) => 'rows=' + v),
      new Promise((r) => setTimeout(() => r('BLOCKED'), 5000))
    ]);
    console.log(label, 'ms:', Date.now() - t, 'responsive:', responsive);
  }

  await browser.disconnect();
} finally {
  app.kill();
  try { require('node:child_process').execSync(`taskkill /PID ${app.pid} /T /F`, { stdio: 'ignore' }); } catch {}
}
