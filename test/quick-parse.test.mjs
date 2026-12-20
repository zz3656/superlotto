import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickNumbers } from '../public/js/pages/home.js';
import { gameConfig } from '../server/games.mjs';

const ssq = gameConfig('ssq');
const dlt = gameConfig('dlt');

test('快捷验票：空格和加号可省略，兼容连续数字与全角标点', () => {
  const expectedSsq = { front: [4, 9, 10, 14, 22, 32], back: [10] };
  assert.deepEqual(parseQuickNumbers('04091014223210', ssq), expectedSsq);
  assert.deepEqual(parseQuickNumbers('04 09 10 14 22 32 10', ssq), expectedSsq);
  assert.deepEqual(parseQuickNumbers('04,09,10,14,22,32,10', ssq), expectedSsq);
  assert.deepEqual(parseQuickNumbers('040910142232+10', ssq), expectedSsq);
  assert.deepEqual(parseQuickNumbers('０４、０９，１０ １４ ２２ ３２＋１０', ssq), expectedSsq);
  assert.deepEqual(parseQuickNumbers('4 9 10 14 22 32 10', ssq), expectedSsq);

  assert.deepEqual(parseQuickNumbers('01020304050102', dlt), { front: [1, 2, 3, 4, 5], back: [1, 2] });
  assert.deepEqual(parseQuickNumbers('01 02 03 04 05 06 07', dlt), { front: [1, 2, 3, 4, 5], back: [6, 7] });
  assert.deepEqual(parseQuickNumbers('0102030405+0102', dlt), { front: [1, 2, 3, 4, 5], back: [1, 2] });
});

test('快捷验票：重复、越界和格式错误给出明确提示', () => {
  assert.match(parseQuickNumbers('04 10 10 14 22 32 10', ssq).error, /红球不能有重复号码：10/);
  assert.match(parseQuickNumbers('04091014223217', ssq).error, /蓝球号码需在 01–16 之间：17/);
  assert.match(parseQuickNumbers('01020304050606', dlt).error, /后区不能有重复号码：06/);
  assert.match(parseQuickNumbers('0409101422321', ssq).error, /没识别出一注完整号码/);
  assert.match(parseQuickNumbers('04 09 10 14 22 32 + 10 + 1', ssq).error, /没识别出一注完整号码/);
  assert.equal(parseQuickNumbers('', ssq).error, '请输入一注号码');
});
