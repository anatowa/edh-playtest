// 一人回し: 1手戻すための控えの列と、マリガンで山札の下に置く枚数
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'play']);
const { pushPlayHistory, mulliganBottomCount, isBeforeMain1, stepsOrder, openingPromptMode } = app('pushPlayHistory', 'mulliganBottomCount', 'isBeforeMain1', 'stepsOrder', 'openingPromptMode');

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

test('初手の案内: 第1ターンの開始時だけ出し、操作を始めたら消す', () => {
    const start = { bottomPending: 0, turnNumber: 1, kept: false, beforeMain1: true, battlefieldCount: 0 };
    assert.equal(openingPromptMode(start), 'decide');
    assert.equal(openingPromptMode({ ...start, kept: true }), 'none');
    assert.equal(openingPromptMode({ ...start, beforeMain1: false }), 'none');
    assert.equal(openingPromptMode({ ...start, battlefieldCount: 1 }), 'none');
    assert.equal(openingPromptMode({ ...start, turnNumber: 2 }), 'none');
});

test('初手の案内: 山札の下に置く枚数が残っている間は、その案内を出す', () => {
    assert.equal(openingPromptMode({ bottomPending: 2, turnNumber: 1, kept: true, beforeMain1: true, battlefieldCount: 0 }), 'bottom');
});

test('キー操作: 大文字でも同じ操作になり、割り当ての無いキーは何もしない', () => {
    const { findPlayShortcut } = app('findPlayShortcut');
    assert.equal(findPlayShortcut('T').action, 'nextTurn');
    assert.equal(findPlayShortcut(' ').action, 'nextStep');
    assert.equal(findPlayShortcut('g').action, 'graveyard');
    assert.equal(findPlayShortcut('?').action, 'help');
    assert.equal(findPlayShortcut('q'), null);
});
