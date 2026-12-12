// 一人回し: 統率者がいまどこにあるか（手札や山札へ動かしたあとの、統率者領域の表示に使う）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'play']);
const { locateCommander } = app('locateCommander');

const cmd = { name: '統率者', isCommander: true };
const other = { name: '島' };

test('統率者領域にあるときは zone を返す', () => {
    assert.strictEqual(locateCommander(true, { hand: [cmd] }), 'zone');
});

test('領域にないときは、置かれている場所を返す', () => {
    assert.strictEqual(locateCommander(false, { battlefield: [other, cmd], hand: [other] }), 'battlefield');
    assert.strictEqual(locateCommander(false, { battlefield: [other], hand: [other, cmd] }), 'hand');
    assert.strictEqual(locateCommander(false, { graveyard: [cmd] }), 'graveyard');
    assert.strictEqual(locateCommander(false, { exile: [cmd] }), 'exile');
    assert.strictEqual(locateCommander(false, { library: [other, cmd] }), 'library');
    assert.strictEqual(locateCommander(false, { peek: [cmd] }), 'peek');
});

test('どこにも見つからないときは none を返す', () => {
    assert.strictEqual(locateCommander(false, { battlefield: [other], hand: [null] }), 'none');
    assert.strictEqual(locateCommander(false, null), 'none');
});
