// カード情報のキャッシュ: 読み込みは1回、まとめて書くあいだの書き込みは最後の1回
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

// 読み書きの回数を数える localStorage の代わり
function setup(initial) {
    const app = loadApp(['core', 'card-data', 'scryfall']);
    const store = Object.assign({}, initial);
    const counts = { get: 0, set: 0 };
    app('globalThis').globalThis.localStorage = {
        getItem: (k) => { counts.get++; return k in store ? store[k] : null; },
        setItem: (k, v) => { counts.set++; store[k] = String(v); },
        removeItem: (k) => { delete store[k]; }
    };
    return { app, store, counts };
}

const KEY = 'edh_card_data_cache_v1';

test('キャッシュは最初の1回だけ読み、あとは覚えている内容を使う', () => {
    const { app, counts } = setup({ [KEY]: JSON.stringify({ '島': { name: '島', typeLine: 'Basic Land — Island', isLand: true } }) });
    const { fetchCardData } = app('fetchCardData');
    for (let i = 0; i < 5; i++) assert.strictEqual(fetchCardData('島').typeLine, 'Basic Land — Island');
    assert.strictEqual(counts.get, 1);
    assert.strictEqual(counts.set, 0);
});

test('まとめて書くあいだは、初めて見るカードが何枚あっても書き込みは1回', () => {
    const { app, store, counts } = setup({});
    const { fetchCardData, withCardCacheBatch } = app('fetchCardData', 'withCardCacheBatch');
    withCardCacheBatch(() => { ['A', 'B', 'C'].forEach(n => fetchCardData(n)); });
    assert.strictEqual(counts.set, 1);
    assert.deepStrictEqual(Object.keys(JSON.parse(store[KEY])).sort(), ['A', 'B', 'C']);
    // まとめの外では、そのつど書く
    fetchCardData('D');
    assert.strictEqual(counts.set, 2);
});

test('返したカードを書き換えても、キャッシュの中身は変わらない', () => {
    const { app } = setup({});
    const { fetchCardData, getCardCache } = app('fetchCardData', 'getCardCache');
    const card = fetchCardData('新しいカード');
    card.isCommander = true;
    card.roles.push('wincon');
    const cached = getCardCache()['新しいカード'];
    assert.strictEqual(cached.isCommander, false);
    assert.ok(!cached.roles.includes('wincon'));
    assert.strictEqual(cached.uid, card.uid);
});

test('覚えている内容を捨てると、次は読み直す（別のタブが書き換えたとき）', () => {
    const { app, store, counts } = setup({ [KEY]: JSON.stringify({}) });
    const { getCardCache, dropCardCacheMemo } = app('getCardCache', 'dropCardCacheMemo');
    getCardCache();
    store[KEY] = JSON.stringify({ '山': { name: '山' } });
    assert.strictEqual(getCardCache()['山'], undefined);
    dropCardCacheMemo();
    assert.strictEqual(getCardCache()['山'].name, '山');
    assert.strictEqual(counts.get, 2);
});

test('保存データが壊れていても、空のキャッシュとして扱う', () => {
    const { app } = setup({ [KEY]: '{こわれた' });
    const { getCardCache } = app('getCardCache');
    assert.strictEqual(Object.keys(getCardCache()).length, 0);
});
