import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, diffWords } from 'diff';
import { alignLines, renderInlineWords, escapeHtml } from '../renderer/modules/diff-view.js';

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
