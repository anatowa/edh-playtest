// 所持チェック（持っているカードの印）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data']);
const { createSafeCardObject, ownedCardKey, normalizeOwnedCards, summarizeOwnedCards, missingCardListText, mergeBackupDecks } =
    app('createSafeCardObject', 'ownedCardKey', 'normalizeOwnedCards', 'summarizeOwnedCards', 'missingCardListText', 'mergeBackupDecks');

const json = (v) => JSON.parse(JSON.stringify(v));
const card = (name) => createSafeCardObject({ name }, name);

test('所持チェック: かっこ書きと大文字小文字の違いは同じカードとして扱う', () => {
    assert.equal(ownedCardKey('太陽の指輪（Sol Ring）'), ownedCardKey('太陽の指輪'));
    assert.equal(ownedCardKey('Sol Ring'), ownedCardKey('sol ring'));
    assert.notEqual(ownedCardKey('太陽の指輪'), ownedCardKey('Sol Ring'));
});

test('所持チェック: 保存してあった値をそろえる（壊れた値は空、重複は1つ）', () => {
    assert.deepEqual(json(normalizeOwnedCards(['森', '森', 'Sol Ring', 3, null, ''])), ['森', 'sol ring']);
    assert.deepEqual(json(normalizeOwnedCards('森')), []);
    assert.deepEqual(json(normalizeOwnedCards(null)), []);
});

test('所持チェック: 枚数と、持っていないカードを数える', () => {
    const deck = [card('エズーリ'), card('森'), card('森'), card('森'), card('ラノワールのエルフ'), card('遺産のドルイド（Heritage Druid）'), card('島'), card('島')];
    const r = json(summarizeOwnedCards(deck, normalizeOwnedCards(['森', '遺産のドルイド'])));
    assert.equal(r.total, 8);
    assert.equal(r.owned, 4);
    assert.deepEqual(r.missing, [{ name: 'エズーリ', count: 1 }, { name: 'ラノワールのエルフ', count: 1 }, { name: '島', count: 2 }]);
    assert.equal(missingCardListText(r.missing), '1 エズーリ\n1 ラノワールのエルフ\n2 島');
    assert.deepEqual(json(summarizeOwnedCards([], [])), { total: 0, owned: 0, missing: [] });
});

test('所持チェック: 印はデッキと一緒にバックアップから戻る', () => {
    const r = json(mergeBackupDecks({}, { d1: { name: 'A', list: '1 X', ownedCards: ['森', '森', 3] }, d2: { name: 'B', list: '1 Y' } }));
    assert.deepEqual(r.decks.d1.ownedCards, ['森']);
    assert.equal(r.decks.d2.ownedCards, undefined);
});
