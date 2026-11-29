import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const puppeteer = require('D:/env/node/node_global/node_modules/puppeteer-core');
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const electron = path.join(root, 'node_modules/electron/dist/electron.exe');
const appData = process.env.APPDATA || process.env.HOME;
// 测试前备份真实配置，结束后还原，避免清掉用户的数据目录设置。
const configBackups = [];
for (const name of ['PromptVault', 'prompt-vault']) {
  const cfg = path.join(appData, name, 'config.json');
  if (fs.existsSync(cfg)) configBackups.push({ cfg, content: fs.readFileSync(cfg) });
  fs.rmSync(path.join(appData, name), { recursive: true, force: true });
}

const app = spawn(electron, ['.', '--remote-debugging-port=9222'], { cwd: root, stdio: 'ignore' });

async function waitForCdp() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9222/json/version');
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('CDP 未就绪');
}

function assert(cond, msg) {
  if (!cond) throw new Error('验收失败：' + msg);
}

try {
  await waitForCdp();
  const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null });
  const pages = await browser.pages();
  const page = pages.find((p) => p.url().includes('index.html')) || pages[0];
  page.setDefaultTimeout(10000);
  page.on('dialog', async (d) => d.accept());

  await page.waitForSelector('#category-list li');
  assert(!(await page.$eval('#view-empty', (e) => e.hidden)), '初始显示空状态引导页');
  assert(await page.$eval('#btn-save', (e) => e.disabled), '未选择提示词时保存按钮禁用');

  // 1. 新建主题：输入框回车应保存
  await page.click('#add-category');
  await page.waitForFunction(() => document.getElementById('category-dialog').open);
  await page.focus('#category-name');
  await page.$eval('#category-name', (el) => { el.value = '写作'; });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('category-dialog').open);
  await page.waitForFunction(() => [...document.querySelectorAll('#category-list li')].some((e) => e.textContent.includes('写作')));
  assert(true, '回车保存主题');

  // 2. 主题显式编辑按钮
  const catIndex = await page.$$eval('#category-list li', (els) => els.findIndex((e) => e.textContent.includes('写作')));
  assert(catIndex >= 0, '主题存在');
  await page.click(`#category-list li:nth-child(${catIndex + 1}) button[data-act="edit"]`);
  await page.waitForFunction(() => document.getElementById('category-dialog').open);
  assert((await page.$eval('#category-dialog-title', (e) => e.textContent)) === '重命名主题', '打开重命名对话框');
  await page.focus('#category-name');
  await page.$eval('#category-name', (el) => { el.value = '写作与润色'; });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.getElementById('category-dialog').open);
  await page.waitForFunction(() => [...document.querySelectorAll('#category-list li')].some((e) => e.textContent.includes('写作与润色')));
  assert(true, '主题重命名');

  // 3. 新建提示词：输入框回车应保存
  await page.click('#new-prompt');
  await page.waitForFunction(() => document.getElementById('prompt-dialog').open);
  await page.focus('#new-prompt-title');
  await page.$eval('#new-prompt-title', (el) => { el.value = '测试提示词'; });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#prompt-list li[data-id]'));
  assert((await page.$eval('#status-bar', (e) => e.textContent)).includes('v1'), '初始版本 v1');

  // 3b. Markdown / 文本 / 双列视图切换
  await page.$eval('#prompt-content', (el) => {
    el.value = '# 预览标题\n\n**粗体**内容';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#mode-md');
  await page.waitForSelector('#markdown-preview h1');
  assert(await page.$eval('#prompt-content', (e) => e.hidden), 'Markdown 模式隐藏原文');
  assert((await page.$eval('#markdown-preview h1', (e) => e.textContent)) === '预览标题', 'Markdown 标题渲染');
  assert((await page.$eval('#markdown-preview strong', (e) => e.textContent)) === '粗体', 'Markdown 粗体渲染');
  await page.click('#mode-split');
  assert(!(await page.$eval('#prompt-content', (e) => e.hidden)) &&
    !(await page.$eval('#markdown-preview', (e) => e.hidden)), '双列模式同时显示原文与预览');
  await page.click('#mode-text');

  // 4. 切到设置/历史再回来，草稿不丢失
  const draftContent = '草稿内容：还没保存，切换页面后应保留。';
  await page.$eval('#prompt-title', (el) => { el.value = '草稿标题'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.$eval('#prompt-content', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, draftContent);
  await page.click('#btn-settings');
  await page.waitForSelector('#btn-theme');
  await page.click('#btn-back');
  assert((await page.$eval('#prompt-content', (e, v) => e.value === v, draftContent)), '设置返回后内容保留');
  assert((await page.$eval('#prompt-title', (e) => e.value)) === '草稿标题', '设置返回后标题保留');
  await page.click('#btn-history');
  await page.waitForSelector('#history-list');
  await page.click('#btn-back');
  assert((await page.$eval('#prompt-content', (e, v) => e.value === v, draftContent)), '历史返回后内容保留');
  assert((await page.$eval('#status-bar', (e) => e.textContent)).includes('未保存'), '显示未保存标记');

  // 5. 首次保存不应可选升级
  await page.click('#btn-save');
  await page.waitForFunction(() => document.getElementById('save-dialog').open);
  assert(await page.$eval('#upgrade-row', (e) => e.hidden), '首次保存隐藏升级选项');
  await page.click('#save-confirm');
  await page.waitForFunction(() => !document.getElementById('save-dialog').open);
  assert((await page.$eval('#status-bar', (e) => e.textContent)).includes('v1'), '首次保存仍为 v1');

  // 6. 三次升级保存
  const contents = [
    '第一行：请润色下面这段文本。\n第二行：保持语气专业。\n第三行：输出不超过 200 字。',
    '第一行：请润色下面这段文本，使其更简洁。\n第二行：保持语气专业友好。\n第三行：输出不超过 200 字。\n第四行：列出三个改进点。',
    '第一行：请彻底重写下面这段文本。\n第二行：保持语气正式。\n第三行：输出不超过 300 字。'
  ];
  for (let i = 0; i < contents.length; i++) {
    await page.$eval('#prompt-content', (el, v) => { el.value = v; }, contents[i]);
    await page.click('#btn-save');
    await page.waitForFunction(() => document.getElementById('save-dialog').open);
    await page.$eval('#save-note', (el, v) => { el.value = v; }, `第 ${i + 1} 次升级`);
    await page.click('#save-confirm');
    await page.waitForFunction((v) => !document.getElementById('save-dialog').open &&
      document.getElementById('status-bar').textContent.includes('v' + v), {}, i + 2);
  }
  assert((await page.$eval('#status-bar', (e) => e.textContent)).includes('v4'), '升级到 v4');

  // 7. 历史面板与两版对比
  await page.click('#btn-history');
  await page.waitForSelector('#history-list .version-row');
  assert((await page.$$eval('#history-list .version-row', (els) => els.length)) === 4, '历史版本数量');
  await page.click('button[data-act="left"][data-v="2"]');
  await page.click('button[data-act="right"][data-v="4"]');
  await page.waitForFunction(() => !document.getElementById('btn-diff').disabled);
  await page.click('#btn-diff');
  await page.waitForSelector('#diff-container .diff-line');
  const stats = await page.$eval('.diff-stats', (e) => e.textContent);
  const lines = await page.$$eval('.diff-line', (els) => els.length);
  assert(/\+\d+ \/ -\d+/.test(stats), '差异统计');
  assert(lines > 0, '差异行渲染');
  assert((await page.$$eval('.diff-line.changed', (els) => els.length)) > 0, '修改行红色标记');
  const markInfo = await page.evaluate(() => {
    const col = document.querySelector('.diff-col');
    const diffRows = [...col.querySelectorAll('.diff-line')]
      .filter((e) => e.classList.contains('changed') || e.classList.contains('orphan')).length;
    return { marks: document.querySelectorAll('.diff-rail-mark').length, diffRows };
  });
  assert(markInfo.marks === markInfo.diffRows * 2 && markInfo.marks > 0, '滚动条标记线数量与差异行一致');
  await page.click('#btn-next-diff');
  const firstCounter = await page.$eval('#diff-counter', (e) => e.textContent);
  assert(firstCounter.startsWith('1 /'), '下一处定位到第一处');
  assert((await page.$$eval('.focus-line', (els) => els.length)) >= 1, '定位行高亮');
  const totalDiffs = Number(firstCounter.split('/')[1].trim());
  await page.click('#btn-prev-diff');
  assert((await page.$eval('#diff-counter', (e) => e.textContent)) === `${totalDiffs} / ${totalDiffs}`, '上一处循环到最后一处');

  await page.click('#btn-swap');
  await page.waitForFunction(() =>
    document.querySelector('#view-diff h2')?.textContent.includes('v4 ↔ v2') &&
    document.querySelectorAll('#diff-container .diff-line').length > 0);
  const swappedStats = await page.$eval('.diff-stats', (e) => e.textContent);
  assert(swappedStats === stats, '交换后统计一致');

  // 7b. 长文本升级到 v5，验证孤立行绿色与滚动联动
  await page.click('#btn-back');
  await page.$eval('#prompt-content', (el) => {
    el.value = Array.from({ length: 400 }, (_, i) => `第${i + 1}行内容`).join('\n');
  });
  await page.click('#btn-save');
  await page.waitForFunction(() => document.getElementById('save-dialog').open);
  await page.click('#save-confirm');
  await page.waitForFunction(() => {
    const dialog = document.getElementById('save-dialog');
    return !dialog.open && document.getElementById('status-bar').textContent.includes('v5');
  });
  await page.click('#btn-history');
  await page.waitForSelector('#history-list .version-row');
  await page.click('button[data-act="left"][data-v="4"]');
  await page.click('button[data-act="right"][data-v="5"]');
  await page.waitForFunction(() => !document.getElementById('btn-diff').disabled);
  const compareStart = Date.now();
  await page.click('#btn-diff');
  await page.waitForSelector('#diff-container .diff-line.orphan');
  const compareMs = Date.now() - compareStart;
  assert(compareMs < 5000, '长文本对比在 5 秒内完成');
  assert((await page.$$eval('.diff-line.orphan', (els) => els.length)) > 0, '孤立行绿色标记');
  const contentBox = await page.$eval('.diff-col', (e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  for (let i = 0; i < 3; i++) await page.mouse.click(contentBox.x, contentBox.y + i * 3);
  assert((await page.$$eval('.diff-line', (els) => els.length)) > 0, '点击内容区域后界面仍响应');
  const scroll = await page.evaluate(async () => {
    const cols = document.querySelectorAll('.diff-col');
    cols[0].scrollTop = 200;
    cols[0].dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 100));
    return { left: cols[0].scrollTop, right: cols[1].scrollTop };
  });
  assert(scroll.right > 0, '滚动条联动');

  // 8. 覆盖保存不升版
  await page.click('#btn-back');
  await page.$eval('#prompt-content', (el) => { el.value = '覆盖后的内容'; });
  await page.click('#btn-save');
  await page.waitForFunction(() => document.getElementById('save-dialog').open);
  await page.$eval('#save-upgrade', (el) => { el.checked = false; });
  await page.click('#save-confirm');
  await page.waitForFunction(() => !document.getElementById('save-dialog').open);
  assert((await page.$eval('#status-bar', (e) => e.textContent)).includes('v5'), '覆盖保存版本不变');

  // 9. 设置面板主题切换
  await page.click('#btn-settings');
  await page.waitForSelector('#btn-theme');
  assert((await page.$eval('.path', (e) => e.textContent)).length > 0, '数据目录展示');
  await page.click('#btn-theme');
  await page.waitForFunction(() => document.body.dataset.theme === 'dark');
  await page.click('#btn-theme');
  await page.waitForFunction(() => document.body.dataset.theme === 'light');

  console.log('E2E PASS | 统计:', stats, '| 差异行数:', lines);
  await browser.disconnect();
} finally {
  app.kill();
  try { require('node:child_process').execSync(`taskkill /PID ${app.pid} /T /F`, { stdio: 'ignore' }); } catch {}
  await new Promise((r) => setTimeout(r, 500));
  for (const backup of configBackups) {
    fs.mkdirSync(path.dirname(backup.cfg), { recursive: true });
    fs.writeFileSync(backup.cfg, backup.content);
  }
}
