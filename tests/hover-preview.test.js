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
