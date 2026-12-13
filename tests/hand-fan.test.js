// 一人回し: 手札を扇形に並べる計算
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'play-board']);
const { computeHandFan } = app('computeHandFan');

// 並べたときの全体の幅（重ねた状態）
const totalWidth = (fan, cardWidth) => fan.cards.reduce((sum, c) => sum + c.gap + cardWidth, 0);

test('手札0枚では何も返さない', () => {
    assert.equal(computeHandFan(0, 1000, 150).cards.length, 0);
});

test('幅に収まる枚数なら重ねずに並べる', () => {
    const fan = computeHandFan(7, 1400, 150);
    assert.equal(fan.tight, false);
    assert.equal(fan.cards[0].gap, 0);
    assert.ok(fan.cards.slice(1).every(c => c.gap > 0));
});

test('収まらないときは重ね、1枚を全部見せても幅からはみ出さない', () => {
    const fan = computeHandFan(20, 1000, 150);
    assert.equal(fan.tight, true);
    assert.ok(fan.cards[1].gap < 0);
    // カーソルを置いたカードの右隣は 8px 空けてずれる
    const expanded = totalWidth(fan, 150) - fan.cards[1].gap + 8;
    assert.ok(expanded <= 1000.001, '広げた幅 ' + expanded);
});

test('左右対称に傾き、端ほど下がる。1枚だけなら傾けない', () => {
    const fan = computeHandFan(7, 1400, 150);
    assert.ok(fan.cards[0].rot < 0 && fan.cards[6].rot > 0);
    assert.equal(fan.cards[0].rot, -fan.cards[6].rot);
    assert.equal(fan.cards[3].rot, 0);
    assert.equal(fan.cards[3].drop, 0);
    assert.ok(fan.cards[0].drop > fan.cards[1].drop);
    const one = computeHandFan(1, 1400, 150);
    assert.equal(one.cards[0].rot, 0);
    assert.equal(one.cards[0].drop, 0);
});

test('極端に狭くても、重なりの幅は下限より小さくしない', () => {
    const fan = computeHandFan(40, 300, 150);
    assert.equal(fan.cards[1].gap, 14 - 150);
});
