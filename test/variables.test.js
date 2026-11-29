import test from 'node:test';
import assert from 'node:assert/strict';
import { findVariables, fillVariables } from '../renderer/modules/variables.js';

test('findVariables 按出现顺序去重', () => {
  assert.deepEqual(findVariables('你好 {{姓名}}，{{城市}}，{{姓名}}！'), ['姓名', '城市']);
});

test('findVariables 无变量时返回空数组', () => {
  assert.deepEqual(findVariables('一段普通文本'), []);
  assert.deepEqual(findVariables(null), []);
});

test('fillVariables 替换已知变量，保留未知变量', () => {
  const text = '请润色 {{标题}}，目标 {{语言}}，保留 {{未知}}';
  assert.equal(fillVariables(text, { 标题: '周报', 语言: '中文' }),
    '请润色 周报，目标 中文，保留 {{未知}}');
});

test('fillVariables 忽略空值', () => {
  assert.equal(fillVariables('{{a}} {{b}}', { a: '', b: '值' }), '{{a}} 值');
});
