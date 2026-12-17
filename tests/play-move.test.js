// 一人回し: カードを領域から取り出す・別の領域へ移すときの共通処理
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'play']);
const { takeCardByUid, resetCardState } = app('takeCardByUid', 'resetCardState');

test('uid のカードを取り出し、一覧からは消す', () => {
    const list = [{ uid: '1', name: '島' }, null, { uid: 2, name: '山' }];
    const taken = takeCardByUid(list, '2');
    assert.strictEqual(taken.name, '山');
    assert.strictEqual(list.length, 2);
    assert.strictEqual(takeCardByUid(list, '9'), null);
    assert.strictEqual(takeCardByUid(null, '1'), null);
    assert.strictEqual(list.length, 2);
});

test('領域を移すカードは、戦場での状態を持ち越さない', () => {
    const src = { uid: 'a', name: '剣', tapped: true, isFlipped: true, counters: 3, attachedToUid: 'b', isCommander: true, backFace: { name: '裏' } };
    const moved = resetCardState(src);
    assert.strictEqual(moved.tapped, false);
    assert.strictEqual(moved.isFlipped, false);
    assert.strictEqual(moved.counters, 0);
    assert.strictEqual(moved.attachedToUid, null);
    // カードそのものの情報は残す
    assert.strictEqual(moved.uid, 'a');
    assert.strictEqual(moved.isCommander, true);
    assert.strictEqual(moved.backFace.name, '裏');
    // 元のカードは書き換えない
    assert.strictEqual(src.tapped, true);
});
