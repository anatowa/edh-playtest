// デッキの比較: 開いていないデッキを、保存済みの設定とキャッシュから組み立てる
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'mana-sim', 'mana-sim-ui']);
const { buildSavedDeckCards, getManaSimResultFor, ROLE_RULE_VERSION, markBestValues } = app('buildSavedDeckCards', 'getManaSimResultFor', 'ROLE_RULE_VERSION', 'markBestValues');

const cache = {
    'ビビ': { name: 'ビビ', typeLine: 'Legendary Creature — Wizard', manaCost: '{U}{R}', cmc: 3, oracleText: '', producedMana: [], imageUrl: 'https://example.com/v.jpg' },
    '稲妻': { name: '稲妻', typeLine: 'Instant', manaCost: '{R}', cmc: 1, oracleText: 'Lightning Bolt deals 3 damage to any target.', producedMana: [] }
};

test('保存済みのデッキ: リストの枚数どおりに展開し、1行目を統率者にする', () => {
    const r = buildSavedDeckCards({ list: '1 ビビ\n3 稲妻\n2 島\n見たことのないカード', customCardData: {}, rolesRuleVersion: ROLE_RULE_VERSION }, cache);
    assert.equal(r.commander.name, 'ビビ');
    assert.equal(r.commander.isCommander, true);
    assert.equal(r.commander.imageUrl, 'https://example.com/v.jpg');
    assert.equal(r.cards.map(c => c.name).join(','), '稲妻,稲妻,稲妻,島,島,見たことのないカード');
    // 基本土地はカード情報が無くても土地として数える
    assert.ok(r.cards[3].roles.includes('land'));
    // 同じ名前のカードでも、別々のカードとして持つ（片方を書き換えても、もう片方やキャッシュに及ばない）
    r.cards[0].roles.push('wincon');
    assert.ok(!r.cards[1].roles.includes('wincon'));
    assert.equal(cache['稲妻'].roles, undefined);
});

test('保存済みのデッキ: デッキごとのタグと、統率者戦での扱いを反映する', () => {
    const r = buildSavedDeckCards({
        list: 'ビビ\n1 稲妻',
        customCardData: { '稲妻': { roles: ['removal_single', 'wincon'], typeLine: 'Instant', commanderLegality: 'legal' } },
        rolesRuleVersion: ROLE_RULE_VERSION
    }, cache);
    assert.equal(r.cards[0].roles.join(','), 'removal_single,wincon');
    assert.equal(r.cards[0].commanderLegality, 'legal');
});

test('保存済みのデッキ: リストが空なら統率者なし、キャッシュが無くても名前だけで組み立てる', () => {
    assert.equal(buildSavedDeckCards({ list: '' }, cache).commander, null);
    assert.equal(buildSavedDeckCards(null, null).cards.length, 0);
    const r = buildSavedDeckCards({ list: 'ビビ\n稲妻' }, null);
    assert.equal(r.cards[0].name, '稲妻');
});

test('ターン別の出せるマナ: 指定したデッキで計算でき、100枚でないときやカード情報が無いときは理由を返す', () => {
    const r = buildSavedDeckCards({ list: '1 ビビ\n3 稲妻' }, cache);
    assert.match(getManaSimResultFor(r.commander, r.cards).reason, /100枚/);
    const full = buildSavedDeckCards({ list: '1 ビビ\n61 稲妻\n38 Island' }, Object.assign({ Island: { name: 'Island', typeLine: 'Basic Land — Island', oracleText: '({T}: Add {U}.)', producedMana: ['U'], isLand: true } }, cache));
    const result = getManaSimResultFor(full.commander, full.cards);
    assert.equal(result.reason, undefined);
    assert.equal(result.averages.length, 20);
    // 同じデッキはもう一度計算しない
    assert.equal(getManaSimResultFor(full.commander, full.cards), result);
    const unknown = buildSavedDeckCards({ list: '1 ビビ\n99 なぞのカード' }, cache);
    assert.match(getManaSimResultFor(unknown.commander, unknown.cards).reason, /未取得 99枚/);
});

test('比較表: いちばん良い値と悪い値に印を付け、同じ値や比べられない値には付けない', () => {
    assert.equal(markBestValues([72, 75, 60], 'high').join(','), ',best,worst');
    assert.equal(markBestValues([24, 19, 30], 'low').join(','), ',best,worst');
    // 同点はどちらにも付ける
    assert.equal(markBestValues([5, 5, 3], 'high').join(','), 'best,best,worst');
    // 全部同じ、1つしか無い、計算前（null）が混ざる
    assert.equal(markBestValues([5, 5], 'high').join(','), ',');
    assert.equal(markBestValues([5], 'high').join(','), '');
    assert.equal(markBestValues([null, 3.6, 3.8], 'high').join(','), ',worst,best');
    assert.equal(markBestValues([null, 3.6], 'high').join(','), ',');
});

test('入れ替え: 1枚だけ外して入れ、変わる枠と確率を並べる', () => {
    const { swapDeckCard, buildSwapPreview } = app('swapDeckCard', 'buildSwapPreview');
    const mk = (name, roles, cmc, typeLine) => ({ name, roles, cmc: cmc || 0, typeLine: typeLine || 'Sorcery' });
    const deck = [];
    for (let i = 0; i < 36; i++) deck.push(mk('島', ['land'], 0, 'Basic Land — Island'));
    for (let i = 0; i < 63; i++) deck.push(mk('呪文' + i, ['synergy'], 3));
    const ramp = mk('印鑑', ['ramp'], 2, 'Artifact');
    // 見つからない名前や、入れるカードが無いときは null
    assert.equal(swapDeckCard(deck, '無いカード', ramp), null);
    assert.equal(swapDeckCard(deck, '島', null), null);
    const after = swapDeckCard(deck, '島', ramp);
    assert.equal(after.length, 99);
    assert.equal(after.filter(c => c.name === '島').length, 35);
    assert.equal(deck.length, 99, '元のデッキは変えない');

    const rows = buildSwapPreview(null, deck, after);
    const labels = rows.map(r => r.label.replace(/ <small>.*<\/small>/, ''));
    // 土地が減りマナ加速が増える。シナジー枠は変わらないので出さない
    assert.equal(labels.join(','), ['土地の枚数', '土地を4ターン目までに引ける', 'マナ加速の枚数', 'マナ加速を4ターン目までに引ける', '初手の土地が 2〜4枚', '初手の土地が 0〜1枚', '平均マナ総量'].join(','));
    const ramps = rows.find(r => r.label.startsWith('マナ加速の枚数'));
    assert.equal(ramps.before + '→' + ramps.after, '0→1');
    assert.equal(ramps.status, 'under');
    const odds = rows.find(r => r.label === 'マナ加速を4ターン目までに引ける');
    assert.equal(odds.before, 0);
    assert.ok(Math.abs(odds.after - 11 / 99) < 1e-9);
    // 同じ枠どうしの入れ替えでは、枠の行は出ない
    const same = buildSwapPreview(null, deck, swapDeckCard(deck, '呪文0', mk('別の呪文', ['synergy'], 5)));
    assert.equal(same.length, 1);
    assert.ok(same[0].after > same[0].before);
});
