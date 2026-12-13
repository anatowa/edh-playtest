// 山札サーチの絞り込みと並び順
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'play-modals']);
const { listLibraryForSearch } = app('listLibraryForSearch');

const cards = [
    { name: '島', typeLine: 'Basic Land — Island', isLand: true, cmc: 0 },
    { name: '吸心', typeLine: 'Instant', isLand: false, cmc: 3 },
    { name: '太陽の指輪', typeLine: 'Artifact', isLand: false, cmc: 1 },
    { name: '秘儀の印鑑', typeLine: 'Artifact', isLand: false, cmc: 2 },
    { name: '表の顔', typeLine: 'Creature', isLand: false, cmc: 2, backFace: { name: '裏の顔' } }
];

test('絞り込みなしでは全部を、土地以外をマナ総量順・土地を最後に並べる', () => {
    const names = listLibraryForSearch(cards, '').map(c => c.name);
    assert.equal(names.length, 5);
    assert.equal(names[0], '太陽の指輪');
    assert.equal(names[3], '吸心');
    assert.equal(names[4], '島');
});

test('カード名・タイプ・裏面の名前で絞り込める（大文字小文字は区別しない）', () => {
    assert.deepEqual(listLibraryForSearch(cards, '指輪').map(c => c.name), ['太陽の指輪']);
    assert.deepEqual(listLibraryForSearch(cards, 'artifact').map(c => c.name), ['太陽の指輪', '秘儀の印鑑']);
    assert.deepEqual(listLibraryForSearch(cards, ' 裏の ').map(c => c.name), ['表の顔']);
    assert.deepEqual(listLibraryForSearch(cards, 'どこにもない'), []);
});

test('元の山札の並びは変えない', () => {
    const before = cards.map(c => c.name);
    listLibraryForSearch(cards, '');
    assert.deepEqual(cards.map(c => c.name), before);
});
