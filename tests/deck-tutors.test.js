// デッキのサーチカードと、その対象
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data']);
const { createSafeCardObject, tutorClausesOf, tutorSpecLabel, buildDeckTutorList, deckTutorListText } =
    app('createSafeCardObject', 'tutorClausesOf', 'tutorSpecLabel', 'buildDeckTutorList', 'deckTutorListText');

const json = (v) => JSON.parse(JSON.stringify(v));
const card = (name, typeLine, oracleText, extra) => createSafeCardObject({ name, typeLine, oracleText, ...(extra || {}) }, name);
const labels = (text, extra) => json(tutorClausesOf(card('X', 'Instant', text, extra)).map(cl => cl.specs.map(tutorSpecLabel).join(' | ') + ' → ' + cl.dest));

test('サーチ: 条件と行き先を読む', () => {
    assert.deepEqual(labels('Search your library for a card, put that card into your hand, then shuffle.'), ['カード → 手札']);
    assert.deepEqual(labels('Search your library for a card, then shuffle and put that card on top.'), ['カード → 山札の上']);
    assert.deepEqual(labels('Search your library for an artifact or enchantment card, reveal it, then shuffle and put that card on top.'), ['アーティファクトかエンチャント → 山札の上']);
    assert.deepEqual(labels('Search your library for a Plains, Island, Swamp, or Mountain card, put it onto the battlefield tapped, then shuffle.'), ['平地か島か沼か山 → 戦場（タップ状態）']);
    assert.deepEqual(labels('you may search your library for an artifact card with mana value 1 or less, reveal that card, put it into your hand'), ['アーティファクト（マナ総量1以下） → 手札']);
    assert.deepEqual(labels('Search your library for a card, put that card into your graveyard, then shuffle.'), ['カード → 墓地']);
    assert.deepEqual(labels('search your library for a noncreature, nonland card, reveal it, put it into your hand'), ['クリーチャーでも土地でもないカード → 手札']);
    assert.deepEqual(labels("Search your library for a creature or land card and reveal it. Put it onto the battlefield tapped if it's a land card. Otherwise, put it into your hand."), ['クリーチャーか土地 → 土地は戦場（タップ状態）、それ以外は手札']);
    assert.deepEqual(labels('Search your library for a Forest card and a Plains card, put them onto the battlefield tapped.'), ['森 | 平地 → 戦場（タップ状態）']);
});

test('サーチ: 墓地からも探せること、X の決まり方、タップ状態かどうかを読む', () => {
    const finale = tutorClausesOf(card('X', 'Sorcery', 'Search your library and/or graveyard for a creature card with mana value X or less and put it onto the battlefield. If you searched your library this way, shuffle.'))[0];
    assert.equal(finale.from, 'ライブラリーか墓地');
    assert.equal(finale.dest, '戦場');
    const evolution = tutorClausesOf(card('X', 'Sorcery', "As an additional cost to cast this spell, sacrifice a creature.\nSearch your library for a creature card with mana value X or less, where X is 2 plus the sacrificed creature's mana value. Put that card onto the battlefield, then shuffle. Exile Eldritch Evolution."))[0];
    assert.equal(evolution.xHint, '生け贄にしたクリーチャーのマナ総量＋2');
    assert.equal(evolution.specs[0].mvVar, 'le');
    assert.equal(evolution.dest, '戦場');
    assert.equal(evolution.from, '');
    assert.deepEqual(labels('Search your library for a land card, put that card onto the battlefield, then shuffle.'), ['土地 → 戦場']);
    assert.deepEqual(labels('{2}, {T}, Sacrifice a land: Search your library for a land card, put it onto the battlefield tapped, then shuffle.'), ['土地 → 戦場（タップ状態）']);
});

test('サーチ: 相手に探させる効果は数えず、全員が探す効果は数える', () => {
    assert.deepEqual(labels('Exile target creature. Its controller may search their library for a basic land card, put that card onto the battlefield tapped, then shuffle.'), []);
    assert.deepEqual(labels('Each player searches their library for a basic land card, puts it onto the battlefield, then shuffles.'), ['基本土地 → 戦場']);
});

test('サーチ: 1枚に2つの効果があれば両方、同じ条件の繰り返しは1つにする', () => {
    assert.deepEqual(labels('Search your library for a creature card, reveal it, put it into your hand.\n• Search your library for a creature card with mana value 1 or less, put it onto the battlefield.'),
        ['クリーチャー → 手札', 'クリーチャー（マナ総量1以下） → 戦場']);
    assert.equal(labels('Search your library for a card. Search your library for a card.').length, 1);
});

test('サーチ: 変成は自分と同じマナ総量、注釈文の無い土地サイクリングも読む', () => {
    assert.deepEqual(labels('Transmute {1}{U}{U} ({1}{U}{U}, Discard this card: Search your library for a card with the same mana value as this card, reveal it, put it into your hand, then shuffle.)', { cmc: 3 }), ['カード（マナ総量3） → 手札']);
    assert.deepEqual(labels('Swampcycling {2}'), ['沼 → 手札']);
    assert.deepEqual(labels('Basic landcycling {1}'), ['基本土地 → 手札']);
    assert.deepEqual(labels('Cycling {2}'), []);
});

test('サーチ: 読めない条件は原文のまま返し、X などは注記にする', () => {
    const historic = tutorClausesOf(card('X', 'Instant', 'search your library for a historic card, reveal it'))[0].specs[0];
    assert.equal(historic.unparsed, true);
    assert.equal(tutorSpecLabel(historic), 'a historic card');
    const zenith = tutorClausesOf(card('X', 'Sorcery', 'Search your library for a green creature card with mana value X or less, put it onto the battlefield'))[0].specs[0];
    assert.equal(tutorSpecLabel(zenith), '緑のクリーチャー（マナ総量X以下）');
    assert.equal(zenith.mvVar, 'le');
    assert.equal(zenith.mv, null);
});

const deckOf = () => [
    card('吸血の教示者', 'Instant', 'Search your library for a card, then shuffle and put that card on top.', { manaCost: '{B}', cmc: 1 }),
    card('粗石の魔道士', 'Creature — Human Wizard', 'When this creature enters, you may search your library for an artifact card with mana value 1 or less, reveal that card, put it into your hand, then shuffle.', { manaCost: '{2}{U}', cmc: 3 }),
    card('太陽の指輪', 'Artifact', '{T}: Add {C}{C}.', { manaCost: '{1}', cmc: 1 }),
    card('秘儀の印鑑', 'Artifact', '{T}: Add one mana of any color in your commander\'s color identity.', { manaCost: '{2}', cmc: 2 }),
    card('溢れかえる岸辺', 'Land', '{T}, Pay 1 life, Sacrifice this land: Search your library for a Plains or Island card, put it onto the battlefield, then shuffle.', { isLand: true }),
    card('島', 'Basic Land — Island', '({T}: Add {U}.)', { isLand: true }),
    card('島', 'Basic Land — Island', '({T}: Add {U}.)', { isLand: true }),
    card('神聖なる泉', 'Land — Plains Island', '({T}: Add {W} or {U}.)', { isLand: true }),
    card('沼', 'Basic Land — Swamp', '({T}: Add {B}.)', { isLand: true }),
    card('緑の太陽の頂点', 'Sorcery', 'Search your library for a green creature card with mana value X or less, put it onto the battlefield, then shuffle.', { manaCost: '{X}{G}', cmc: 1 }),
    card('ラノワールのエルフ', 'Creature — Elf Druid', '{T}: Add {G}.', { manaCost: '{G}', cmc: 1 }),
    createSafeCardObject({ name: 'なぞのカード' }, 'なぞのカード')
];

test('サーチ一覧: サーチごとに、デッキの中の対象を並べる', () => {
    const commander = card('統率者', 'Legendary Creature — Human', 'When this creature enters, search your library for an Island card, reveal it, put it into your hand.', { isCommander: true, cmc: 4 });
    const res = json(buildDeckTutorList(commander, deckOf()));
    const by = (name) => res.tutors.find(t => t.card.name === name);
    assert.equal(by('吸血の教示者').clauses[0].any, true);
    assert.deepEqual(by('吸血の教示者').clauses[0].targets.length, 0);
    assert.deepEqual(by('粗石の魔道士').clauses[0].targets.map(x => x.card.name), ['太陽の指輪']);
    // 土地タイプで探すものは、そのタイプを持つ基本でない土地も対象。同名の基本土地は枚数でまとめる
    assert.deepEqual(by('溢れかえる岸辺').clauses[0].targets.map(x => x.card.name + '×' + x.count).sort(), ['島×2', '神聖なる泉×1'].sort());
    assert.equal(by('溢れかえる岸辺').landOnly, true);
    // X の条件では絞り込まないが、色とタイプでは絞る
    assert.deepEqual(by('緑の太陽の頂点').clauses[0].targets.map(x => x.card.name), ['ラノワールのエルフ']);
    assert.equal(by('緑の太陽の頂点').clauses[0].mvVar, 'le');
    assert.equal(by('粗石の魔道士').clauses[0].mvVar, '');
    assert.equal(by('統率者').landOnly, true);
    assert.deepEqual(res.unknown, ['なぞのカード']);
    // 土地だけを探すものは後ろに並べる
    const order = res.tutors.map(t => t.landOnly);
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('サーチ一覧: 統率者は探される側に入れず、サーチが無ければ空', () => {
    const commander = card('アーティファクトの統率者', 'Legendary Artifact Creature — Golem', '', { isCommander: true, manaCost: '{1}', cmc: 1 });
    const res = json(buildDeckTutorList(commander, deckOf()));
    assert.deepEqual(res.tutors.find(t => t.card.name === '粗石の魔道士').clauses[0].targets.map(x => x.card.name), ['太陽の指輪']);
    assert.deepEqual(json(buildDeckTutorList(null, [card('稲妻', 'Instant', 'Lightning Bolt deals 3 damage to any target.')]).tutors), []);
});

test('サーチ一覧: コピー用の文面', () => {
    const text = deckTutorListText(buildDeckTutorList(null, deckOf()));
    assert.match(text, /吸血の教示者\n {2}カード → 山札の上: デッキのどのカードでも/);
    assert.match(text, /粗石の魔道士\n {2}アーティファクト（マナ総量1以下） → 手札: 太陽の指輪/);
    assert.match(text, /島 ×2/);
});
