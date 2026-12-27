// カーソルを置いたときの拡大プレビューの大きさと位置
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'ui-common']);
const { computeHoverPreviewBox } = app('computeHoverPreviewBox');

const rect = (left, top, w, h) => ({ left, top, right: left + w, width: w, height: h });

test('大きいプレビューは画面の高さの 82% で、カードの右に出す', () => {
    const b = computeHoverPreviewBox(rect(200, 300, 150, 209), 2000, 1000, true);
    assert.strictEqual(b.height, 820);
    assert.ok(Math.abs(b.width - 820 * 300 / 418) < 0.001);
    assert.strictEqual(b.left, 366);
    assert.ok(b.top >= 8 && b.top + b.height <= 992);
});

test('右に収まらないときはカードの左に出す', () => {
    const b = computeHoverPreviewBox(rect(1700, 300, 150, 209), 2000, 1000, true);
    assert.ok(b.left + b.width <= 1700 - 16 + 0.001);
});

test('高解像度の画像より大きくはしない・画面からはみ出さない', () => {
    assert.strictEqual(computeHoverPreviewBox(rect(100, 100, 150, 209), 3000, 2000, true).height, 936);
    const b = computeHoverPreviewBox(rect(100, 100, 150, 209), 400, 740, true);
    assert.ok(b.left >= 8 - 0.001 && b.left + b.width <= 392 + 0.001);
    assert.ok(b.top >= 8 - 0.001 && b.top + b.height <= 732 + 0.001);
});

test('小さいプレビュー（デッキのリスト表示）は 300x418 のまま', () => {
    const b = computeHoverPreviewBox(rect(100, 300, 400, 30), 2000, 1000, false);
    assert.strictEqual(b.width, 300);
    assert.strictEqual(b.height, 418);
});

test('横に並べる絵は、プレビューの外側に置く。置けなければ要素の反対側、それも無理なら出さない', () => {
    const { computeHoverExtrasBox } = app('computeHoverExtrasBox');
    const pos = { left: 366, top: 90, width: 588, height: 820 };
    const right = computeHoverExtrasBox(pos, rect(200, 300, 150, 209), 2000, 2);
    assert.strictEqual(right.left, 366 + 588 + 8);
    assert.strictEqual(right.top, 90);
    assert.ok(right.itemHeight * 2 + 8 <= 820);
    // 3 枚でも高さの合計はプレビューを超えない
    assert.ok(computeHoverExtrasBox(pos, rect(200, 300, 150, 209), 2000, 3).itemHeight * 3 + 16 <= 820 + 0.001);
    // プレビューが要素の左にあるときは、さらに左
    const leftPos = { left: 1096, top: 90, width: 588, height: 820 };
    const left = computeHoverExtrasBox(leftPos, rect(1700, 300, 150, 209), 2000, 1);
    assert.ok(left.left + left.width <= 1096 - 8 + 0.001);
    // 右の外側に収まらないときは、要素の左側
    const tight = computeHoverExtrasBox({ left: 700, top: 90, width: 588, height: 820 }, rect(534, 300, 150, 209), 1400, 1);
    assert.ok(tight.left + tight.width <= 534 - 16 + 0.001);
    assert.strictEqual(computeHoverExtrasBox(pos, rect(200, 300, 150, 209), 1000, 1), null);
    assert.strictEqual(computeHoverExtrasBox(pos, rect(200, 300, 150, 209), 2000, 0), null);
});
