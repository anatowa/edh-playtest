// 入れ替え相手のおすすめ: 足りない枠を埋め、多すぎる枠を減らす入れ替えを上にする
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'mana-sim']);
const { rankSwapTargets, archetypePenalty, createSafeCardObject } = app('rankSwapTargets', 'archetypePenalty', 'createSafeCardObject');

const card = (name, roles, extra) => createSafeCardObject(Object.assign({ name: name, typeLine: 'Sorcery', oracleText: 'x', cmc: 2, roles: roles }, extra || {}), name);
const land = (name) => createSafeCardObject({ name: name, typeLine: 'Basic Land — Island', isLand: true, roles: ['land'], producedMana: ['U'] }, name);

// 土地 37・マナ加速 12・ドロー 9（不足）・単体除去 7・全体除去 3・勝ち手段 4・シナジー 27（ここまでで 99枚）
function baseDeck() {
    const deck = [];
    for (let i = 0; i < 37; i++) deck.push(land('島' + i));
    for (let i = 0; i < 12; i++) deck.push(card('加速' + i, ['ramp']));
    for (let i = 0; i < 9; i++) deck.push(card('ドロー' + i, ['draw']));
    for (let i = 0; i < 7; i++) deck.push(card('除去' + i, ['removal_single']));
    for (let i = 0; i < 3; i++) deck.push(card('全体' + i, ['removal_board']));
    for (let i = 0; i < 4; i++) deck.push(card('勝ち' + i, ['wincon']));
    for (let i = 0; i < 27; i++) deck.push(card('シナジー' + i, ['synergy'], { cmc: i === 5 ? 6 : 2 }));
    return deck;
}

test('枠のずれ: 足りない分は2倍、多すぎる分は1倍で数える', () => {
    assert.equal(archetypePenalty({ land: 37, ramp: 12, draw: 9, removal_single: 7, removal_board: 3, wincon: 4, synergy: 27 }), 2);
    assert.equal(archetypePenalty({ land: 40, ramp: 12, draw: 12, removal_single: 7, removal_board: 3, wincon: 4, synergy: 27 }), 2);
});

test('ドローが足りないデッキにドローを入れるなら、シナジー枠のうちマナ総量の重いカードを外すのがいちばん上', () => {
    const deck = baseDeck();
    const ranked = rankSwapTargets(null, deck, card('新しいドロー', ['draw']), { keepConditions: [] });
    assert.equal(ranked[0].name, 'シナジー5');
    // 同じ名前のカードは1回だけ並べる
    assert.equal(ranked.length, new Set(deck.map(c => c.name)).size);
    const draw = ranked[0].changes.find(c => c.label === 'ドロー');
    assert.equal(draw.before + '→' + draw.after + ':' + draw.good, '9→10:true');
    // ドローを外して入れても枠は変わらないので、ドロー不足を埋める入れ替えより下
    const swapDraw = ranked.findIndex(r => r.name === 'ドロー0');
    const swapSynergy = ranked.findIndex(r => r.name === 'シナジー0');
    assert.ok(swapSynergy < swapDraw);
});

test('キープの条件があれば、その確率の変化も点数と変化の一覧に入れる（土地を抜くと初手の土地が減る）', () => {
    const deck = baseDeck();
    const conds = [{ by: 'role', key: 'land', min: 3, max: null }];
    const ranked = rankSwapTargets(null, deck, card('新しいシナジー', ['synergy']), { keepConditions: conds });
    const landSwap = ranked.find(r => r.name === '島0');
    const keep = landSwap.changes.find(c => c.label === 'キープ');
    assert.ok(keep && keep.good === false && keep.after < keep.before);
    // 土地を抜く入れ替えは、シナジー枠どうしの入れ替えより下
    assert.ok(ranked.indexOf(landSwap) > ranked.findIndex(r => r.name === 'シナジー0'));
});

test('ブラケットの目安が上がる入れ替えは減点し、変化の一覧に出す', () => {
    const deck = baseDeck();
    const gcList = [{ name: 'Mana Vault', oracleText: 'GC text', typeLine: 'Artifact' }];
    const gc = card('魔力の櫃', ['ramp'], { typeLine: 'Artifact', oracleText: 'GC text' });
    const withList = rankSwapTargets(null, deck, gc, { keepConditions: [], gameChangerList: gcList });
    const without = rankSwapTargets(null, deck, gc, { keepConditions: [] });
    const a = withList.find(r => r.name === 'シナジー0');
    const b = without.find(r => r.name === 'シナジー0');
    assert.ok(a.score < b.score);
    const br = a.changes.find(c => c.label === 'ブラケット');
    assert.equal(br.before + '→' + br.after + ':' + br.good, '2→4:false');
});
