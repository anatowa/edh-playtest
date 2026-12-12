// 一人回し: 1手戻すための控えの列と、マリガンで山札の下に置く枚数
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'play']);
const { pushPlayHistory, mulliganBottomCount, isBeforeMain1, stepsOrder } = app('pushPlayHistory', 'mulliganBottomCount', 'isBeforeMain1', 'stepsOrder');

test('盤面が変わったら、ひとつ前の控えを足す', () => {
    assert.deepEqual(Array.from(pushPlayHistory(['a'], 'b', 'c', 40)), ['a', 'b']);
});

test('変わっていないとき・最初の1回は足さない', () => {
    assert.deepEqual(Array.from(pushPlayHistory(['a'], 'b', 'b', 40)), ['a']);
    assert.deepEqual(Array.from(pushPlayHistory([], null, 'a', 40)), []);
});

test('上限を超えたら古い控えから捨てる', () => {
    assert.deepEqual(Array.from(pushPlayHistory(['a', 'b', 'c'], 'd', 'e', 3)), ['b', 'c', 'd']);
});

test('マリガンは1回目が無料で、2回目から1枚ずつ山札の下に置く', () => {
    assert.equal(mulliganBottomCount(1), 0);
    assert.equal(mulliganBottomCount(2), 1);
    assert.equal(mulliganBottomCount(4), 3);
});

test('メイン1より前のステップだけ「同じターンのメイン1へ」になる', () => {
    assert.equal(isBeforeMain1(stepsOrder.indexOf('untap')), true);
    assert.equal(isBeforeMain1(stepsOrder.indexOf('draw')), true);
    assert.equal(isBeforeMain1(stepsOrder.indexOf('main1')), false);
    assert.equal(isBeforeMain1(stepsOrder.indexOf('cleanup')), false);
});
