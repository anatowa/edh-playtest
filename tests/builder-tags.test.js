// デッキ構築: タグ編集を同じカードへ反映する処理のテスト
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'builder']);
const { applyTagsToSameCards, createSafeCardObject } = app('applyTagsToSameCards', 'createSafeCardObject');

const make = (uid, name, roles) => createSafeCardObject({ uid, name, typeLine: 'Artifact', roles, manaSources: [] });
const view = (cards) => cards.map(c => c.name + ':' + Array.from(c.roles).join('+'));

test('タグ編集: 同名のカードすべてに反映する', () => {
    const cards = [make('u1', 'Island', ['land']), make('u1', 'Island', ['land']), make('u2', 'Sol Ring', ['ramp'])];
    const edited = make('u1', 'Island', ['land', 'draw']);
    assert.deepEqual(view(applyTagsToSameCards(cards, 'u1', edited)), ['Island:land+draw', 'Island:land+draw', 'Sol Ring:ramp']);
});

test('タグ編集: 表記の違う同じカード（内部 ID が同じ）は、名前を変えずにタグだけ写す', () => {
    const cards = [make('u1', '太陽の指輪（Sol Ring）', ['ramp']), make('u1', '太陽の指輪', ['ramp']), make('u2', 'Island', ['land'])];
    const edited = make('u1', '太陽の指輪（Sol Ring）', ['ramp', 'wincon']);
    assert.deepEqual(view(applyTagsToSameCards(cards, 'u1', edited)), ['太陽の指輪（Sol Ring）:ramp+wincon', '太陽の指輪:ramp+wincon', 'Island:land']);
});

test('タグ編集: マナソースも写し、元の一覧は書き換えない', () => {
    const cards = [make('u1', 'Sol Ring', ['ramp'])];
    const edited = make('u1', 'Sol Ring', ['ramp']);
    edited.manaSources = ['source_c'];
    const out = applyTagsToSameCards(cards, 'u1', edited);
    assert.deepEqual(Array.from(out[0].manaSources), ['source_c']);
    assert.deepEqual(Array.from(cards[0].manaSources), []);
});
