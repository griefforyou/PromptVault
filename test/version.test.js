import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrompt, applySave, removeVersion } from '../renderer/modules/version.js';

const T = '2026-11-29T10:00:00.000Z';

test('createPrompt 生成 v1 初始版本', () => {
  const p = createPrompt({ title: 'A', categoryId: 'cat_x', content: 'hello', now: T });
  assert.equal(p.currentVersion, 1);
  assert.equal(p.initialized, false);
  assert.equal(p.versions.length, 1);
  assert.deepEqual(p.versions[0], { version: 1, content: 'hello', note: '初始版本', updatedAt: T });
});

test('applySave 升级时版本号 +1 且保留旧版', () => {
  const p = createPrompt({ title: 'A', categoryId: 'cat_x', content: 'v1内容', now: T });
  const q = applySave(p, { content: 'v2内容', note: '改动', upgrade: true, now: '2026-11-30T10:00:00.000Z' });
  assert.equal(q.currentVersion, 2);
  assert.equal(q.initialized, true);
  assert.equal(q.versions.length, 2);
  assert.equal(q.versions[0].content, 'v1内容');
  assert.equal(q.versions[1].content, 'v2内容');
  assert.equal(q.versions[1].note, '改动');
  assert.equal(p.currentVersion, 1);
});

test('removeVersion 删除中间版本并重排版本号', () => {
  let p = createPrompt({ title: 'A', categoryId: 'cat_x', content: 'v1', now: T });
  p = applySave(p, { content: 'v2', note: '', upgrade: true, now: T });
  p = applySave(p, { content: 'v3', note: '', upgrade: true, now: T });
  const q = removeVersion(p, 2);
  assert.deepEqual(q.versions.map((v) => v.version), [1, 2]);
  assert.deepEqual(q.versions.map((v) => v.content), ['v1', 'v3']);
  assert.equal(q.currentVersion, 2);
  assert.equal(p.versions.length, 3);
});

test('removeVersion 在仅有一个版本时不改动', () => {
  const p = createPrompt({ title: 'A', categoryId: 'cat_x', content: 'v1', now: T });
  assert.equal(removeVersion(p, 1), p);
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
