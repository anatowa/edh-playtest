// 初手から数ターンを進めて見せる: 山札の順番を決めて1回だけ回し、ターンごとの出来事を記録する
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');
const C = require('./helpers/cards');

const app = loadApp(['core', 'card-data', 'mana-sim']);
const { simulateManaGames, classifyForManaSim, seededRandom, manaColorMaskOf } = app('simulateManaGames', 'classifyForManaSim', 'seededRandom', 'manaColorMaskOf');

const descsOf = (cards) => cards.map(c => { const d = classifyForManaSim(c); d.colors = manaColorMaskOf(c); return d; });

test('並べた順に引き、土地を置き、マナ加速を唱え、統率者を唱えられるターンを記録する', () => {
    // 初手: 島2・タップイン土地・太陽の指輪・熊・熊・熊。山札の上から 島、熊、熊…
    const cards = [C.island, C.island, C.tapLand, C.solRing, C.vanilla, C.vanilla, C.vanilla, C.island, C.vanilla, C.vanilla, C.vanilla, C.vanilla];
    const trace = { order: cards.map((c, i) => i) };
    // 統率者: 4マナ（青を1つ）
    simulateManaGames(descsOf(cards), 1, 3, seededRandom('x'), { cmc: 4, pips: [2] }, false, trace);
    const [t1, t2, t3] = trace.turns;
    assert.equal(t1.drew.join(','), 'Island');
    // 1ターン目: 太陽の指輪に使えるアンタップの島を置き、指輪を唱える（1 + 指輪2 = 3マナ）
    assert.equal(t1.lands.map(l => l.name + (l.tapped ? '(T)' : '')).join(','), 'Island');
    assert.equal(t1.casts.join(','), 'Sol Ring');
    assert.equal(t1.mana, 3);
    assert.equal(t1.commander, '');
    // 2ターン目: 唱えるものが無いので、タップインの土地を先に置く（島 + 指輪 = 3マナ）。タップインと記録する
    assert.equal(t2.lands.map(l => l.name + (l.tapped ? '(T)' : '')).join(','), 'Thornwood Falls(T)');
    assert.equal(t2.mana, 3);
    assert.equal(t2.commander, '');
    // 3ターン目: 島を置いて 島2 + 森島 + 指輪2 = 5マナで、統率者を唱えられる（マナ加速を唱える前）
    assert.equal(t3.mana, 5);
    assert.equal(t3.commander, 'before');
    // ターン終了時の手札は、手札に残っているカードの名前
    assert.ok(t3.hand.includes('Grizzly Bears'));
    assert.equal(t3.turn, 3);
});

test('記録した出せるマナは、計算結果と一致する。上に戻したカードは後で引き直す', () => {
    const cards = [C.island, C.forest, C.tapLand, C.solRing, C.brainstorm, C.cultivate, C.vanilla, C.island, C.forest, C.explore, C.vanilla, C.island];
    const descs = descsOf(cards);
    const order = cards.map((c, i) => i);
    const traced = { order: order };
    const a = simulateManaGames(descs, 1, 5, seededRandom('y'), null, false, traced);
    // 1回だけ回すので、平均はそのゲームの値。記録した出せるマナと一致する
    assert.equal(Array.from(a.averages).join(','), traced.turns.map(t => t.mana).join(','));
    // ブレインストームで上に戻したカードは、次のターン以降に引き直す
    const backs = traced.turns.flatMap(t => t.putBack);
    const drewAfter = traced.turns.flatMap(t => t.drew);
    backs.forEach(name => assert.ok(drewAfter.includes(name), name));
});
