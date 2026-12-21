// デッキが出すトークンなどの一覧
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data']);
const { createSafeCardObject, tokenSourceNames, relatedTokenPartsOf, tokenInfoFromScryfall, tokenLabelOf, tokenNameJa, deckTokenPresets, buildDeckTokenList, deckTokenListText } =
    app('createSafeCardObject', 'tokenSourceNames', 'relatedTokenPartsOf', 'tokenInfoFromScryfall', 'tokenLabelOf', 'tokenNameJa', 'deckTokenPresets', 'buildDeckTokenList', 'deckTokenListText');

const json = (v) => JSON.parse(JSON.stringify(v));
const card = (name, typeLine, oracleText, extra) => createSafeCardObject({ name, typeLine, oracleText, ...(extra || {}) }, name);

test('トークン一覧: ルール文にトークンなどの語があるカードだけを調べる', () => {
    const commander = card('統率者', 'Legendary Planeswalker', '−7: You get an emblem with "..."');
    const deck = [
        card('若き紅蓮術士', 'Creature — Human Shaman', 'Whenever you cast an instant or sorcery spell, create a 1/1 red Elemental creature token.'),
        card('稲妻', 'Instant', 'Lightning Bolt deals 3 damage to any target.'),
        card('宮殿の看守', 'Creature — Human Soldier', 'When this creature enters, you become the monarch.'),
        card('島', 'Basic Land — Island', ''),
        card('島', 'Basic Land — Island', ''),
        card('若き紅蓮術士', 'Creature — Human Shaman', 'create a 1/1 red Elemental creature token.')
    ];
    const res = json(tokenSourceNames(commander, deck));
    assert.deepEqual(res.names, ['統率者', '若き紅蓮術士', '宮殿の看守']);
    assert.deepEqual(res.unknown, []);
});

test('トークン一覧: カード情報が未取得のカードは unknown に分け、基本土地は数えない', () => {
    const deck = [createSafeCardObject({ name: 'なぞのカード' }, 'なぞのカード'), createSafeCardObject({ name: '森', isLand: true }, '森')];
    const res = json(tokenSourceNames(null, deck));
    assert.deepEqual(res.names, []);
    assert.deepEqual(res.unknown, ['なぞのカード']);
});

test('トークン一覧: 関連カードからトークン・紋章・補助カードだけを取り出す（自分自身と普通のカードは除く）', () => {
    const parts = json(relatedTokenPartsOf({
        id: 'self',
        all_parts: [
            { id: 'self', component: 'combo_piece', name: 'Self', type_line: 'Creature — Human' },
            { id: 't1', component: 'token', name: 'Elemental', type_line: 'Token Creature — Elemental' },
            { id: 'e1', component: 'combo_piece', name: 'Emblem', type_line: 'Emblem — Elspeth' },
            { id: 'm1', component: 'combo_piece', name: 'The Monarch', type_line: 'Card' },
            { id: 'p1', component: 'combo_piece', name: 'Partner', type_line: 'Legendary Creature — Elf' },
            { id: 'x1', component: 'meld_part', name: 'Meld', type_line: 'Creature' }
        ]
    }));
    assert.deepEqual(parts.map(p => p.id), ['t1', 'e1', 'm1']);
    assert.deepEqual(json(relatedTokenPartsOf({ id: 'a' })), []);
});

test('トークン一覧: トークンの情報を読む。両面のトークンは名前の合う面を使う', () => {
    const single = tokenInfoFromScryfall({ name: 'Elemental', type_line: 'Token Creature — Elemental', power: '1', toughness: '1', colors: ['R'], oracle_text: '', image_uris: { normal: 'n.jpg', small: 's.jpg' } }, 'Elemental');
    assert.equal(tokenLabelOf(single), '1/1 エレメンタル');
    assert.equal(single.imageUrl, 'n.jpg');
    const dfc = tokenInfoFromScryfall({
        name: 'Dinosaur // Treasure', type_line: 'Token Creature — Dinosaur // Token Artifact — Treasure',
        card_faces: [
            { name: 'Dinosaur', type_line: 'Token Creature — Dinosaur', power: '3', toughness: '3', colors: ['G'], image_uris: { normal: 'd.jpg' } },
            { name: 'Treasure', type_line: 'Token Artifact — Treasure', colors: [], oracle_text: '{T}, Sacrifice this token: Add one mana of any color.', image_uris: { normal: 't.jpg' } }
        ]
    }, 'Treasure');
    assert.equal(tokenLabelOf(dfc), '宝物');
    assert.equal(dfc.typeLine, 'Token Artifact — Treasure');
    assert.equal(dfc.imageUrl, 't.jpg');
});

test('トークン一覧: 同じトークンは1つにまとめ、サイズが違えば別に並べる。クリーチャー → その他 → 紋章などの順', () => {
    const tok = (name, typeLine, pt) => ({ name, typeLine, pt: pt || '', colors: [], text: '', imageUrl: '' });
    const tokensById = {
        a: tok('Treasure', 'Token Artifact — Treasure'),
        b: tok('Treasure', 'Token Artifact — Treasure'),
        c: tok('Soldier', 'Token Creature — Soldier', '1/1'),
        d: tok('Soldier', 'Token Creature — Soldier', '2/2'),
        e: tok('The Monarch', 'Card')
    };
    const list = json(buildDeckTokenList([
        { name: 'カードA', partIds: ['a', 'e'] },
        { name: 'カードB', partIds: ['b', 'c', 'zzz'] },
        { name: 'カードC', partIds: ['d'] }
    ], tokensById));
    assert.deepEqual(list.map(t => tokenLabelOf(t)), ['1/1 兵士', '2/2 兵士', '宝物', '統治者']);
    assert.deepEqual(list[2].sources, ['カードA', 'カードB']);
    assert.equal(deckTokenListText(list).split('\n')[2], '宝物（Token Artifact — Treasure）: カードA、カードB');
});

test('トークン一覧: 名前は対応表にあるものだけ日本語にし、一部だけ訳した名前にはしない', () => {
    assert.equal(tokenNameJa('Treasure'), '宝物');
    assert.equal(tokenNameJa('Frog Lizard'), 'カエル・トカゲ');
    assert.equal(tokenNameJa('Elf Zzzunknown'), 'Elf Zzzunknown');
    assert.equal(tokenNameJa("Elspeth, Sun's Champion Emblem"), "Elspeth, Sun's Champion の紋章");
    assert.equal(tokenNameJa('constructor'), 'constructor');
    assert.equal(tokenNameJa(''), '');
});

test('トークン一覧: 一人回しの候補は紋章などを除き、呼び名が重なるものは色で見分ける', () => {
    const tok = (name, typeLine, pt, colors, imageUrl) => ({ name, typeLine, pt: pt || '', colors: colors || [], text: '', imageUrl: imageUrl || '' });
    const presets = json(deckTokenPresets([
        tok('Soldier', 'Token Creature — Soldier', '1/1', ['W'], 'w.jpg'),
        tok('Soldier', 'Token Creature — Soldier', '1/1', ['R'], 'r.jpg'),
        tok('Soldier', 'Token Artifact Creature — Soldier', '1/1', [], 'c.jpg'),
        tok('Treasure', 'Token Artifact — Treasure', '', [], 't.jpg'),
        tok('The Monarch', 'Card')
    ]));
    assert.deepEqual(presets.map(p => p.name), ['1/1 兵士（白）', '1/1 兵士（赤）', '1/1 兵士（無色）', '宝物']);
    assert.equal(presets[1].imageUrl, 'r.jpg');
    assert.equal(presets[3].typeLine, 'Token Artifact — Treasure');
});
