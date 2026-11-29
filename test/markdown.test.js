import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../renderer/modules/markdown.js';

test('标题与段落', () => {
  const html = renderMarkdown('# 标题\n正文一行\n第二行');
  assert.match(html, /<h1>标题<\/h1>/);
  assert.match(html, /<p>正文一行<br>第二行<\/p>/);
});

test('行内格式与代码', () => {
  const html = renderMarkdown('**粗体** 和 *斜体* 以及 `code`');
  assert.match(html, /<strong>粗体<\/strong>/);
  assert.match(html, /<em>斜体<\/em>/);
  assert.match(html, /<code>code<\/code>/);
});

test('列表与引用', () => {
  const html = renderMarkdown('- 甲\n- 乙\n\n> 引用');
  assert.match(html, /<ul><li>甲<\/li><li>乙<\/li><\/ul>/);
  assert.match(html, /<blockquote>引用<\/blockquote>/);
});

test('代码块保留换行并转义', () => {
  const html = renderMarkdown('```js\nconst a = "<x>";\n```');
  assert.match(html, /<pre><code class="language-js">const a = &quot;&lt;x&gt;&quot;;<\/code><\/pre>/);
});

test('原始 HTML 被转义', () => {
  assert.match(renderMarkdown('<script>alert(1)</script>'), /&lt;script&gt;/);
  assert.doesNotMatch(renderMarkdown('<script>alert(1)</script>'), /<script>/);
});

test('链接只保留安全协议', () => {
  assert.match(renderMarkdown('[站点](https://example.com)'), /href="https:\/\/example.com"/);
  assert.doesNotMatch(renderMarkdown('[坏链](javascript:alert(1))'), /href="javascript:/);
});
