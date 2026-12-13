// 一人回し: 戦場のカードが1行に収まるように縮める幅の計算
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'play-board']);
const { fitRowCardWidth } = app('fitRowCardWidth');

test('収まるときは元の幅のまま', () => {
    assert.equal(fitRowCardWidth(2000, 5, 100, 189, 84), 189);
});

test('収まらないときは、すき間を引いた幅を枚数で割る', () => {
    // (2000 - 200) / 12 = 150
    assert.equal(fitRowCardWidth(2000, 12, 200, 189, 84), 150);
});

test('タップ中のカードは横向きのぶん広く数える', () => {
    // 10枚のうち5枚がタップ中: 5 + 5 * 1.391 = 11.955 枚ぶん
    assert.equal(fitRowCardWidth(2000, 5 + 5 * 1.391, 200, 189, 84), Math.floor(1800 / 11.955));
});

test('縮めすぎない（下限で止める）', () => {
    assert.equal(fitRowCardWidth(2000, 40, 400, 189, 84), 84);
    assert.equal(fitRowCardWidth(2000, 0, 0, 189, 84), 189);
});
