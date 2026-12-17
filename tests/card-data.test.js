// カードデータの変換と判定のテスト
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data']);
const { createSafeCardObject, classifyCardType, normalizeCardNameKey, escapeHtml } =
    app('createSafeCardObject', 'classifyCardType', 'normalizeCardNameKey', 'escapeHtml');

test('createSafeCardObject: 欠けた項目を既定値で埋める', () => {
    const c = createSafeCardObject({ name: 'Sol Ring' });
    assert.equal(c.name, 'Sol Ring');
    assert.equal(c.typeLine, 'Other');
    assert.equal(c.oracleText, '');
    assert.equal(c.cmc, 0);
    assert.equal(c.tapped, false);
    assert.ok(Array.isArray(c.roles) && c.roles.length > 0);
    assert.ok(Array.isArray(c.manaSources));
});

test('createSafeCardObject: オブジェクト以外を渡しても壊れない', () => {
    for (const bad of [null, undefined, 'x', 42]) {
        const c = createSafeCardObject(bad, '名無し');
        assert.equal(c.name, '名無し');
    }
});

test('createSafeCardObject: 数値でないマナ総量は 0 にする', () => {
    assert.equal(createSafeCardObject({ name: 'x', cmc: 'abc' }).cmc, 0);
    assert.equal(createSafeCardObject({ name: 'x', cmc: 3 }).cmc, 3);
});

test('createSafeCardObject: 保存済みの役割はそのまま使う', () => {
    const c = createSafeCardObject({ name: 'x', roles: ['draw'] });
    assert.deepEqual(Array.from(c.roles), ['draw']);
});

test('classifyCardType: 両面カードは第1面で判定する', () => {
    assert.equal(classifyCardType('Basic Land — Forest'), 'land');
    assert.equal(classifyCardType('Artifact Creature — Golem'), 'creature');
    assert.equal(classifyCardType('Legendary Planeswalker — Jace'), 'planeswalker');
    assert.equal(classifyCardType('Sorcery // Land'), 'sorcery');
    assert.equal(classifyCardType(''), 'other');
    assert.equal(classifyCardType(null), 'other');
});

test('escapeHtml: HTML として解釈される文字を置き換える', () => {
    assert.equal(escapeHtml('<img src=x onerror="a()">&'), '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;');
    assert.equal(escapeHtml(null), '');
});

test('normalizeCardNameKey: 大文字小文字や前後の空白の違いを吸収する', () => {
    assert.equal(normalizeCardNameKey('  Sol Ring '), 'sol ring');
    // 日本語名のあとに付けた注記（かっこ書き）は無視する
    assert.equal(normalizeCardNameKey('太陽の指輪（Sol Ring）'), '太陽の指輪');
});

test('手札から出すとき、裏返してある両面カードは裏面のタイプで土地かどうかを決める', () => {
    const { entersAsLand } = app('entersAsLand');
    const back = { name: '裏', imageUrl: 'b', typeLine: 'Land' };
    assert.strictEqual(entersAsLand({ isLand: false, isFlipped: true, backFace: back }), true);
    assert.strictEqual(entersAsLand({ isLand: false, isFlipped: false, backFace: back }), false);
    assert.strictEqual(entersAsLand({ isLand: true, isFlipped: true, backFace: { name: '裏', typeLine: 'Legendary Creature — Demon' } }), false);
    // 裏面のタイプが分からないとき・片面のカードは、元の判定のまま
    assert.strictEqual(entersAsLand({ isLand: true, isFlipped: true, backFace: { name: '裏', typeLine: '' } }), true);
    assert.strictEqual(entersAsLand({ isLand: true, isFlipped: true, backFace: null }), true);
    assert.strictEqual(entersAsLand(null), false);
});
