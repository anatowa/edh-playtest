const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app.js');

const app = loadApp(['core', 'card-data', 'play-board']);
const { groupCardStacks } = app('groupCardStacks');

const land = (uid, name, extra = {}) => ({ uid, name, isLand: true, tapped: false, counters: 0, ...extra });
const none = () => false;
// 読み込んだスクリプト側で作られた配列は deepEqual で一致しないので、文字列にして比べる
const uids = (groups) => JSON.stringify(groups.map(g => g.map(c => c.uid)));

test('同じ名前の土地は、最初に出た位置で1つの山になる', () => {
    const groups = groupCardStacks([land(1, '島'), land(2, '山'), land(3, '島'), land(4, '島')], none);
    assert.equal(uids(groups), JSON.stringify([[1, 3, 4], [2]]));
});

test('タップ中とアンタップ中は別の山になる', () => {
    const groups = groupCardStacks([land(1, '島'), land(2, '島', { tapped: true }), land(3, '島', { tapped: true })], none);
    assert.equal(uids(groups), JSON.stringify([[1], [2, 3]]));
});

test('カウンター・装着・裏返しのある土地と、土地以外はまとめない', () => {
    const cards = [
        land(1, '島'), land(2, '島', { counters: 1 }), land(3, '島'), land(4, '島', { isFlipped: true }), land(5, '島'),
        { uid: 6, name: '太陽の指輪', isLand: false }, { uid: 7, name: '太陽の指輪', isLand: false }
    ];
    const groups = groupCardStacks(cards, c => c.uid === 3);
    assert.equal(uids(groups), JSON.stringify([[1, 5], [2], [3], [4], [6], [7]]));
});

test('同じトークンも山になる。カウンターの数が違うものは別の山', () => {
    const tok = (uid, extra = {}) => ({ uid, name: '兵士', isToken: true, isLand: false, tapped: false, counters: 0, ...extra });
    const groups = groupCardStacks([tok(1), tok(2), tok(3, { counters: 2 }), tok(4, { counters: 2 }), tok(5, { tapped: true })], none);
    assert.equal(uids(groups), JSON.stringify([[1, 2], [3, 4], [5]]));
});
