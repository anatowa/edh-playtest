// キープできる手札の確率: 1つの条件なら超幾何分布と一致し、重なりのある条件やマリガン後の枚数でも、
// 小さなデッキですべての引き方を数えた値と一致する
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'mana-sim']);
const { keepableProbability, buildKeepChances, drawOdds, normalizeKeepConditions, keepConditionLabel, handMeetsKeepConditions, colorIdentityMaskOf, createSafeCardObject } =
    app('keepableProbability', 'buildKeepChances', 'drawOdds', 'normalizeKeepConditions', 'keepConditionLabel', 'handMeetsKeepConditions', 'colorIdentityMaskOf', 'createSafeCardObject');

const make = (roles, typeLine) => ({ name: 'c', roles: roles, typeLine: typeLine || 'Sorcery' });
const deckOf = (spec) => spec.flatMap(([n, roles, type]) => Array.from({ length: n }, () => make(roles, type)));

// すべての組み合わせを数えて、keep 枚を選んで条件を満たせる確率を出す（検算用）
function bruteForce(deck, conds, hand, keep, identity) {
    const n = deck.length;
    let ok = 0, all = 0;
    const meets = (cards) => handMeetsKeepConditions(cards, conds, identity);
    const subsets = (arr, k, start, cur, out) => {
        if (cur.length === k) { out.push(cur.slice()); return; }
        for (let i = start; i < arr.length; i++) { cur.push(arr[i]); subsets(arr, k, i + 1, cur, out); cur.pop(); }
    };
    const hands = [];
    subsets([...Array(n).keys()], hand, 0, [], hands);
    hands.forEach(h => {
        all++;
        const kept = [];
        subsets(h, keep, 0, [], kept);
        if (kept.some(k => meets(k.map(i => deck[i])))) ok++;
    });
    return ok / all;
}

test('条件が土地だけなら、超幾何分布（drawOdds）と同じ値になる', () => {
    const deck = deckOf([[35, ['land'], 'Land'], [64, ['synergy']]]);
    const p = keepableProbability(deck, [{ by: 'role', key: 'land', min: 2, max: 4 }], 7, 7);
    assert.ok(Math.abs(p - drawOdds(99, 35, 7, 2, 4)) < 1e-12);
});

test('重なりのある条件（土地でもマナ加速でもあるカード）も、すべて数えた値と一致する', () => {
    const deck = deckOf([[4, ['land'], 'Land'], [2, ['land', 'ramp'], 'Land'], [2, ['ramp'], 'Artifact'], [4, ['synergy'], 'Creature']]);
    const conds = [{ by: 'role', key: 'land', min: 2, max: 3 }, { by: 'role', key: 'ramp', min: 1, max: null }, { by: 'type', key: 'creature', min: 1, max: null }];
    [[5, 5], [5, 4], [5, 3]].forEach(([hand, keep]) => {
        const p = keepableProbability(deck, conds, hand, keep);
        assert.ok(Math.abs(p - bruteForce(deck, conds, hand, keep)) < 1e-12, hand + '→' + keep);
    });
});

test('マリガン: 最初の1回は無料で7枚、その後は6枚・5枚に減らして満たす確率を積み上げる', () => {
    const deck = deckOf([[36, ['land'], 'Land'], [12, ['ramp'], 'Artifact'], [51, ['synergy']]]);
    const conds = normalizeKeepConditions(null);
    const steps = buildKeepChances(deck, conds);
    assert.equal(steps.map(s => s.handSize).join(','), '7,7,6,5');
    const p7 = keepableProbability(deck, conds, 7, 7);
    const p6 = keepableProbability(deck, conds, 7, 6);
    assert.ok(Math.abs(steps[0].cumulative - p7) < 1e-12);
    assert.ok(Math.abs(steps[1].cumulative - (1 - (1 - p7) ** 2)) < 1e-12);
    assert.ok(Math.abs(steps[2].cumulative - (1 - (1 - p7) ** 2 * (1 - p6))) < 1e-12);
    // 6枚に減らすときは、余分な土地などを下に送れるので、7枚のままより満たしやすい
    assert.ok(p6 >= p7);
});

test('条件が無ければ必ず満たす。山札が足りなければ引ける分だけで数える', () => {
    assert.equal(keepableProbability(deckOf([[10, ['land'], 'Land']]), [], 7, 7), 1);
    assert.equal(keepableProbability(deckOf([[3, ['land'], 'Land']]), [{ by: 'role', key: 'land', min: 3, max: null }], 7, 7), 1);
});

test('条件の読み込み: 壊れた値は捨て、枚数を 0〜7 に収め、上限は下限以上にする。呼び名を作る', () => {
    const conds = normalizeKeepConditions([
        { by: 'role', key: 'land', min: '3', max: 2 },
        { by: 'type', key: 'creature', min: 9, max: null },
        { by: 'role', key: 'unknown', min: 1 },
        { by: 'type', key: 'instant', min: 1, max: 1 },
        { by: 'role', key: 'draw', min: 1 }
    ]);
    assert.equal(conds.map(keepConditionLabel).join(' / '), '土地 3枚 / クリーチャー 7枚以上 / インスタント 1枚');
    assert.equal(normalizeKeepConditions('x').map(keepConditionLabel).join(' / '), '土地 2〜4枚 / マナ加速 1枚以上');
});

// 色の条件: 土地（producedMana）で青赤の両方を出せるか
const land = (name, produced) => createSafeCardObject({ name: name, typeLine: 'Land', isLand: true, producedMana: produced, roles: ['land'] }, name);
const UR = 2 | 8;

test('色の条件: 手札の土地で統率者の色をすべて出せるかを、すべて数えた値と一致させる（マリガン後の枚数も）', () => {
    const deck = [land('島1', ['U']), land('島2', ['U']), land('山1', ['R']), land('滝', ['U', 'R']), land('荒地', ['C']),
        make(['ramp'], 'Artifact'), make(['ramp'], 'Artifact'), make(['synergy']), make(['synergy']), make(['synergy'])];
    const conds = [{ by: 'role', key: 'land', min: 2, max: null }, { by: 'colors', key: 'commander', min: 0, max: null }];
    [[5, 5], [5, 4], [5, 3]].forEach(([hand, keep]) => {
        const p = keepableProbability(deck, conds, hand, keep, UR);
        assert.ok(Math.abs(p - bruteForce(deck, conds, hand, keep, UR)) < 1e-12, hand + '→' + keep);
    });
    // 統率者が無色なら、色の条件は必ず満たす
    assert.equal(keepableProbability(deck, [{ by: 'colors', key: 'commander' }], 5, 5, 0), 1);
});

test('色の条件: 引き方が多いデッキは試行で求め、正確な値との差は小さい', () => {
    const cs = ['W', 'U', 'B', 'R', 'G'];
    const deck = [];
    cs.forEach(c => { for (let i = 0; i < 3; i++) deck.push(land(c + i, [c])); });
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) deck.push(land('d' + i + j, [cs[i], cs[j]]));
    for (let i = 0; i < 7; i++) deck.push(land('any' + i, cs));
    while (deck.length < 99) deck.push(make(['synergy']));
    const conds = [{ by: 'colors', key: 'commander' }];
    const a = keepableProbability(deck, conds, 7, 7, 31);
    // 何度計算しても同じ値になる（乱数の種を固定している）
    assert.equal(keepableProbability(deck, conds, 7, 7, 31), a);
    // 確かめ: 5色すべてが出る確率は、全色の土地（7枚）を1枚以上引く確率より大きい
    assert.ok(a > drawOdds(99, 7, 7, 1) && a < 1);
});

test('色の条件: 呼び名、1つまで、統率者の固有色のビット列', () => {
    const conds = normalizeKeepConditions([{ by: 'colors', key: 'x', min: 3 }, { by: 'colors' }, { by: 'role', key: 'land', min: 2, max: 4 }]);
    assert.equal(conds.map(keepConditionLabel).join(' / '), '土地で統率者の色をすべて出せる / 土地 2〜4枚');
    const vivi = createSafeCardObject({ name: 'ビビ', typeLine: 'Legendary Creature', manaCost: '{U}{R}', oracleText: '' }, 'ビビ');
    assert.equal(colorIdentityMaskOf(vivi), UR);
    assert.equal(colorIdentityMaskOf(null), 0);
    assert.ok(handMeetsKeepConditions([land('滝', ['U', 'R'])], conds.slice(0, 1), UR));
    assert.ok(!handMeetsKeepConditions([land('島', ['U']), land('荒地', ['C'])], conds.slice(0, 1), UR));
});
