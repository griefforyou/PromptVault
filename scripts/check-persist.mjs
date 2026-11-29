import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require('D:/env/node/node_global/node_modules/puppeteer-core');
const exe = process.argv[2];
const port = Number(process.argv[3] || 9233);
const isPackaged = exe.includes('win-unpacked');
const app = spawn(exe, isPackaged ? [`--remote-debugging-port=${port}`] : ['.', `--remote-debugging-port=${port}`], {
  cwd: isPackaged ? path.dirname(exe) : process.cwd(),
  stdio: 'ignore'
});

async function waitForCdp() {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('CDP 未就绪');
}

try {
  await waitForCdp();
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
  const page = (await browser.pages()).find((p) => p.url().includes('index.html'));
  await page.waitForSelector('#category-list li');
  const titles = await page.$$eval('#prompt-list li', (els) => els.map((e) => e.textContent.trim()));
  const info = await page.evaluate(async () => {
    const data = await window.vault.loadData();
    return {
      dataPath: (await window.vault.getDataInfo()).dataPath,
      configPath: (await window.vault.getDataInfo()).configPath,
      categories: data.categories.map((c) => c.name),
      prompts: data.prompts.map((p) => p.title)
    };
  });
  console.log(JSON.stringify({ exe: path.basename(exe), visibleTitles: titles, ...info }));
  await browser.disconnect();
} finally {
  app.kill();
  try { require('node:child_process').execSync(`taskkill /PID ${app.pid} /T /F`, { stdio: 'ignore' }); } catch {}
}
