// ブラケットの目安と、デッキの版の差分
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data']);
const { estimateBracket, isExtraTurnCard, isMassLandDenialCard, bracketLabelOf, diffDeckCards, buildSwapPreview, createSafeCardObject, deckListChangeCount } =
    app('estimateBracket', 'isExtraTurnCard', 'isMassLandDenialCard', 'bracketLabelOf', 'diffDeckCards', 'buildSwapPreview', 'createSafeCardObject', 'deckListChangeCount');

// ルール文は Scryfall のもの
const ORACLE = {
    'Armageddon': 'Destroy all lands.',
    'Back to Basics': "Nonbasic lands don't untap during their controllers' untap steps.",
    'Blood Moon': 'Nonbasic lands are Mountains.',
    'Catastrophe': "Destroy all lands or all creatures. Creatures destroyed this way can't be regenerated.",
    'Decree of Annihilation': 'Exile all artifacts, creatures, and lands from the battlefield, all cards from all graveyards, and all cards from all hands.',
    'Jokulhaups': "Destroy all artifacts, creatures, and lands. They can't be regenerated.",
    'Ruination': 'Destroy all nonbasic lands.',
    'Rising Waters': "Lands don't untap during their controllers' untap steps.\nAt the beginning of each player's upkeep, that player untaps a land they control.",
    'Stasis': 'Players skip their untap steps.',
    'Sunder': "Return all lands to their owners' hands.",
    'Tectonic Break': 'Each player sacrifices X lands of their choice.',
    'Wildfire': 'Each player sacrifices four lands of their choice. Wildfire deals 4 damage to each creature.',
    'Winter Orb': "As long as this artifact is untapped, players can't untap more than one land during their untap steps.",
    'Static Orb': "As long as this artifact is untapped, players can't untap more than two permanents during their untap steps.",
    'Global Ruin': 'Each player chooses from the lands they control a land of each basic land type, then sacrifices the rest.',
    'Planetary Annihilation': 'Each player chooses six lands they control, then sacrifices the rest. Planetary Annihilation deals 6 damage to each creature.',
    'Death Cloud': 'Each player loses X life, discards X cards, sacrifices X creatures of their choice, then sacrifices X lands of their choice.',
    'Wave of Vitriol': 'Each player sacrifices all artifacts, enchantments, and nonbasic lands they control.',
    'Damping Field': "Players can't untap more than one artifact during their untap steps.",
    'Smoke': "Players can't untap more than one creature during their untap steps.",
    'Mungha Wurm': "You can't untap more than one land during your untap step.",
    'Time Warp': 'Target player takes an extra turn after this one.',
    'Nexus of Fate': 'Take an extra turn after this one.',
    'Expropriate': "Council's dilemma — Starting with you, each player votes for time or money. For each time vote, take an extra turn after this one.",
    'Stranglehold': "Your opponents can't search libraries.\nIf an opponent would begin an extra turn, that player skips that turn instead.",
    'Wrath of God': "Destroy all creatures. They can't be regenerated.",
    'Fell the Mighty': "Destroy all creatures with power greater than target creature's power.",
    'Strip Mine': '{T}: Add {C}.\n{T}, Sacrifice this land: Destroy target land.',
    'Cyclonic Rift': "Return target nonland permanent you don't control to its owner's hand.",
    'Mana Vault': "This artifact doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.",
    'Rhystic Study': 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.',
    'Ancient Tomb': '{T}: Add {C}{C}. This land deals 2 damage to you.',
    'Smothering Tithe': 'Whenever an opponent draws a card, that player may pay {2}. If they don\'t, you create a Treasure token.'
};
const card = (name, extra) => createSafeCardObject(Object.assign({ name: name, typeLine: 'Sorcery', oracleText: ORACLE[name] || 'Draw a card.' }, extra || {}), name);
const GC_LIST = ['Mana Vault', 'Rhystic Study', 'Ancient Tomb', 'Smothering Tithe', 'Cyclonic Rift'].map(n => ({ name: n, oracleText: ORACLE[n], typeLine: 'Sorcery' }));

test('大量の土地破壊・土地を縛るカードを見分ける', () => {
    ['Armageddon', 'Back to Basics', 'Blood Moon', 'Catastrophe', 'Decree of Annihilation', 'Jokulhaups', 'Ruination', 'Rising Waters', 'Stasis',
        'Sunder', 'Tectonic Break', 'Wildfire', 'Winter Orb', 'Static Orb', 'Global Ruin', 'Planetary Annihilation', 'Death Cloud', 'Wave of Vitriol'
    ].forEach(n => assert.ok(isMassLandDenialCard(card(n)), n));
    ['Wrath of God', 'Fell the Mighty', 'Strip Mine', 'Cyclonic Rift', 'Mana Vault', 'Damping Field', 'Smoke', 'Mungha Wurm'].forEach(n => assert.ok(!isMassLandDenialCard(card(n)), n));
});

test('追加ターンを得るカードを見分ける（相手の追加ターンを飛ばすカードは除く）', () => {
    ['Time Warp', 'Nexus of Fate', 'Expropriate'].forEach(n => assert.ok(isExtraTurnCard(card(n)), n));
    ['Stranglehold', 'Wrath of God'].forEach(n => assert.ok(!isExtraTurnCard(card(n)), n));
});

test('ブラケット: Game Changer が無く、気になるカードも無ければ 1〜2', () => {
    const r = estimateBracket(card('統率者'), [card('Wrath of God'), card('Time Warp'), card('島', { typeLine: 'Basic Land — Island', oracleText: '' })], GC_LIST);
    assert.equal(r.min, 2);
    assert.equal(bracketLabelOf(r.min), '1〜2');
    // 追加ターンのカードは1枚なら上げない。基本土地はルール文が無くても「判定できない」に数えない
    assert.equal(r.extraTurns.length, 1);
    assert.equal(r.unknown, 0);
});

test('ブラケット: Game Changer は日本語名でもルール文で見つけ、枚数で 3・4・5 に分ける', () => {
    // 日本語名のカード（ルール文は英語のオラクル）
    const jp = card('リスティックの研究', { oracleText: ORACLE['Rhystic Study'] });
    let r = estimateBracket(card('統率者'), [jp, card('Smothering Tithe')], GC_LIST);
    assert.equal(r.min, 3);
    assert.equal(r.gameChangers.join(','), 'リスティックの研究,Smothering Tithe');
    // 同じ名前のカードは1枚として数える
    r = estimateBracket(null, [jp, jp, card('Smothering Tithe'), card('Cyclonic Rift'), card('Rhystic Study')], GC_LIST);
    assert.equal(r.gameChangers.length, 4);
    assert.equal(r.min, 4);
    const many = Array.from({ length: 7 }, (_, i) => ({ name: 'GC' + i, oracleText: 'gc ' + i }));
    r = estimateBracket(null, many.map(g => card(g.name, { oracleText: g.oracleText })), many.map(g => Object.assign({ typeLine: 'Sorcery' }, g)));
    assert.equal(r.min, 5);
});

test('ブラケット: ルール文が同じでもタイプが違うカードは Game Changer にしない', () => {
    const list = [{ name: "Gaea's Cradle", oracleText: '{T}: Add {G} for each creature you control.', typeLine: 'Legendary Land' }];
    const cradle = card('ガイアの揺籃の地', { typeLine: 'Legendary Land', oracleText: '{T}: Add {G} for each creature you control.' });
    const druid = card('夢の円環のドルイド', { typeLine: 'Creature — Elf Druid', oracleText: '{T}: Add {G} for each creature you control.' });
    assert.equal(estimateBracket(null, [cradle, druid], list).gameChangers.join(','), 'ガイアの揺籃の地');
    // 両面カードは第1面のタイプで比べる
    const mdfc = [{ name: 'A // B', oracleText: 'front text back text', typeLine: 'Instant // Land' }];
    assert.equal(estimateBracket(null, [card('両面', { typeLine: 'Instant // Land', oracleText: 'front text back text' })], mdfc).gameChangers.length, 1);
});

test('ブラケット: Permanent Fast Mana は 1枚でも 4、4枚以上で 5。統率者も数える', () => {
    const r = estimateBracket(card('Mana Vault'), [card('Ancient Tomb')], GC_LIST);
    assert.equal(r.fastMana.join(','), 'Mana Vault,Ancient Tomb');
    assert.equal(r.min, 4);
    assert.equal(r.reasons.map(x => x.level).join(','), '3,4');
});

test('ブラケット: 追加ターン2枚以上は 4、大量の土地破壊は 5', () => {
    assert.equal(estimateBracket(null, [card('Time Warp'), card('Nexus of Fate')], GC_LIST).min, 4);
    assert.equal(estimateBracket(null, [card('Armageddon')], GC_LIST).min, 5);
    assert.equal(bracketLabelOf(5), '5');
    assert.equal(bracketLabelOf(4), '4 以上');
});

test('ブラケット: 一覧が未取得なら Game Changer を数えず、ルール文の無いカードは判定できない数に入れる', () => {
    const r = estimateBracket(null, [card('Rhystic Study'), card('謎のカード', { oracleText: '' })], null);
    assert.equal(r.listReady, false);
    assert.equal(r.gameChangers.length, 0);
    assert.equal(r.unknown, 1);
});

test('デッキの差分: 入れたカードと抜いたカードを枚数つきで出す', () => {
    const names = (s) => s.split(',').map(n => ({ name: n }));
    const d = diffDeckCards(names('A,B,島,島,島'), names('A,C,島,島,D'));
    assert.equal(d.added.map(x => x.name + x.count).join(','), 'C1,D1');
    assert.equal(d.removed.map(x => x.name + x.count).join(','), 'B1,島1');
});

test('入れ替え前後の比較: 後の統率者を別に渡すと、枠の枚数はそれぞれの統率者で数える', () => {
    const land = (n) => createSafeCardObject({ name: n, typeLine: 'Basic Land — Island', isLand: true }, n);
    const deck = [land('島'), land('島')];
    const cmdLand = createSafeCardObject({ name: '土地の統率者', typeLine: 'Land', isLand: true }, '土地の統率者');
    const rows = buildSwapPreview(null, deck, deck, cmdLand);
    assert.ok(rows.some(r => r.format === 'count' && r.before === 2 && r.after === 3));
    // 省略すると前と同じ統率者で数えるので、枚数の行は出ない
    assert.ok(!buildSwapPreview(null, deck, deck).some(r => r.format === 'count'));
});

test('リストの違いの大きさ: 入れた枚数と抜いた枚数の多いほう。枚数の書き方や行の順番の違いは数えない', () => {
    const base = '1 ビビ\n1 稲妻\n1 対抗呪文\n30 島';
    assert.equal(deckListChangeCount(base, '1 ビビ\n30 島\n対抗呪文\n1 稲妻'), 0);
    // 1枚の入れ替え
    assert.equal(deckListChangeCount(base, '1 ビビ\n1 稲妻\n1 渦まく知識\n30 島'), 1);
    // 島を5枚減らして2枚足す
    assert.equal(deckListChangeCount(base, '1 ビビ\n1 稲妻\n1 対抗呪文\n25 島\n1 山\n1 森'), 5);
    // 統率者の交代も数える
    assert.equal(deckListChangeCount(base, '1 ジェイス\n1 稲妻\n1 対抗呪文\n30 島'), 1);
    assert.equal(deckListChangeCount('', base), 33);
});
