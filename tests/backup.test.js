// 全データのバックアップと復元、足りない枠の検索語
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data']);
const { buildBackupObject, parseBackupText, mergeBackupDecks, mergeBackupVersions, mergeBackupCardCache, buildRoleSearchQuery, BACKUP_KEYS } =
    app('buildBackupObject', 'parseBackupText', 'mergeBackupDecks', 'mergeBackupVersions', 'mergeBackupCardCache', 'buildRoleSearchQuery', 'BACKUP_KEYS');

const json = (v) => JSON.parse(JSON.stringify(v));

test('バックアップ: 決めたキーだけを入れ、書き出したものを読み戻せる。価格調査のデータは入れない', () => {
    const stored = { edh_decks_data: JSON.stringify({ d1: { name: 'A', list: '1 X' } }), edh_card_search_mode: 'text', edh_price_relay: '{"token":"secret"}', edh_game_changers: '{}' };
    const obj = json(buildBackupObject(stored, 1000));
    assert.equal(Object.keys(obj.data).join(','), 'edh_decks_data,edh_card_search_mode');
    assert.ok(!Array.from(BACKUP_KEYS).some(k => k.includes('price')));
    const back = parseBackupText(JSON.stringify(obj));
    assert.equal(back.ok, true);
    assert.equal(back.savedAt, 1000);
    assert.equal(back.data.edh_decks_data.d1.name, 'A');
    // JSON でない値（検索モード）は文字列のまま
    assert.equal(back.data.edh_card_search_mode, 'text');
});

test('バックアップ: 別のファイルや、新しい形式のファイルは読まない', () => {
    assert.equal(parseBackupText('1 ビビ\n1 島').ok, false);
    assert.equal(parseBackupText('{"app":"other","kind":"backup","version":1,"data":{}}').ok, false);
    assert.equal(parseBackupText('{"app":"edh-playtest","kind":"backup","version":99,"data":{}}').ok, false);
    assert.equal(parseBackupText('{"app":"edh-playtest","kind":"backup","version":1}').ok, false);
});

test('復元: 今のデッキは消さず、無いデッキを足し、内容が違う同じ id のデッキは「（復元）」として足す', () => {
    const current = { d1: { name: 'ビビ', list: '1 ビビ\n1 島', candidate: '' }, d2: { name: 'エルフ', list: '1 エズーリ', candidate: '' } };
    const incoming = {
        d1: { name: 'ビビ', list: '1 ビビ\n1 山', candidate: '', customCardData: { '山': { roles: ['land'] } } },
        d2: { name: 'エルフ', list: '1 エズーリ', candidate: '' },
        d3: { name: '新しい', list: '1 ジェイス' },
        bad: { name: '壊れた' }
    };
    const r = json(mergeBackupDecks(current, incoming));
    assert.equal(r.added + ',' + r.same, '2,1');
    assert.equal(r.decks.d1.list, '1 ビビ\n1 島');
    assert.equal(r.decks.d1_r1.name, 'ビビ（復元）');
    assert.equal(r.decks.d1_r1.customCardData['山'].roles[0], 'land');
    assert.equal(r.decks.d3.candidate, '');
    assert.equal(r.decks.bad, undefined);
    assert.equal(JSON.stringify(r.idMap), '{"d1":"d1_r1","d2":"d2","d3":"d3"}');
    // 同じバックアップをもう一度復元しても、デッキは増えない
    const again = json(mergeBackupDecks(r.decks, incoming));
    assert.equal(again.added, 0);
    assert.equal(Object.keys(again.decks).length, 4);
    assert.equal(again.idMap.d1, 'd1_r1');
});

test('復元: 版は取り込んだ先のデッキに足し、同じ版は増やさず、新しい順に上限まで残す', () => {
    const current = { d2: [{ id: 'v1', list: 'a', savedAt: 10 }] };
    const incoming = { d1: [{ id: 'v9', list: 'x', savedAt: 5 }], d2: [{ id: 'v1', list: 'a', savedAt: 10 }, { id: 'v2', list: 'b', savedAt: 20 }, { id: 'v3', list: 'c', savedAt: 1 }], gone: [{ id: 'v0', list: 'z' }] };
    const r = json(mergeBackupVersions(current, incoming, { d1: 'd1_r1', d2: 'd2' }, 2));
    assert.equal(r.versions.d1_r1[0].id, 'v9');
    assert.equal(r.versions.d2.map(v => v.id).join(','), 'v2,v1');
    assert.equal(r.versions.gone, undefined);
    assert.equal(r.added, 3);
});

test('復元: カード情報は、無いカードだけ足す', () => {
    const r = json(mergeBackupCardCache({ '島': { name: '島', typeLine: 'Basic Land — Island' } }, { '島': { name: '島', typeLine: 'x' }, '山': { name: '山' }, bad: 3 }));
    assert.equal(r.cache['島'].typeLine, 'Basic Land — Island');
    assert.equal(r.added, 1);
    assert.equal(r.cache.bad, undefined);
});

test('枠の検索語: 固有色に収まる統率者戦のカードを、採用の多い順に探す。シナジー枠や固有色が不明なら探さない', () => {
    assert.equal(buildRoleSearchQuery('removal_single', 'ur'), 'otag:removal -otag:board-wipe id<=ur f:commander order:edhrec');
    assert.equal(buildRoleSearchQuery('land', 'c', true), 't:land -t:basic lang:ja id<=c f:commander order:edhrec');
    assert.equal(buildRoleSearchQuery('synergy', 'ur'), '');
    assert.equal(buildRoleSearchQuery('draw', ''), '');
});
