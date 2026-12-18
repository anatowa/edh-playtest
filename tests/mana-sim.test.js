// ターン別の出せるマナ: カードの分類とシミュレーションのテスト
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, keepOrder } = require('./helpers/load-app');
const C = require('./helpers/cards');

const app = loadApp(['core', 'card-data', 'mana-sim']);
const { classifyForManaSim, simulateManaByTurn, seededRandom, parseTapMana } =
    app('classifyForManaSim', 'simulateManaByTurn', 'seededRandom', 'parseTapMana');

// アプリと同じ手順でデッキを分類する
const describe = (cards) => cards.map(c => {
    const d = classifyForManaSim(c);
    d.basic = /basic/i.test(c.typeLine);
    return d;
});
const repeat = (c, n) => Array(n).fill(c);
// 並べた順のまま1ゲームだけ回す（先頭7枚が初手）
const playInOrder = (cards, turns) => Array.from(simulateManaByTurn(describe(cards), 1, turns, keepOrder));
const kindOf = (c) => classifyForManaSim(c).kind;
// 指定した項目だけを見比べる（vm 内で作られたオブジェクトは deepEqual で直接比べられないため取り出す）
const pick = (c, keys) => { const d = classifyForManaSim(c); return Object.fromEntries(keys.map(k => [k, d[k]])); };

test('分類: 土地', () => {
    assert.deepEqual(pick(C.forest, ['kind', 'mana', 'delayed']), { kind: 'land', mana: 1, delayed: false });
    assert.equal(classifyForManaSim(C.tapLand).delayed, true);
    assert.equal(classifyForManaSim(C.slowLand).tapBelow, 2);
    assert.equal(classifyForManaSim(C.fastLand).tapAbove, 2);
    assert.deepEqual(pick(C.bounceLand, ['mana', 'delayed', 'bounce']), { mana: 2, delayed: true, bounce: 1 });
    assert.deepEqual(pick(C.templeOfTheFalseGod, ['mana', 'boosted', 'needLands']), { mana: 0, boosted: 2, needLands: 5 });
    assert.ok(classifyForManaSim(C.checkLand).needMask > 0, 'チェックランドは必要な土地タイプを持つ');
    assert.equal(classifyForManaSim(C.checkLand).delayed, false);
});

test('分類: マナを出すカード', () => {
    assert.deepEqual(pick(C.solRing, ['kind', 'mana', 'cost', 'delayed']), { kind: 'source', mana: 2, cost: 1, delayed: false });
    assert.deepEqual(pick(C.arcaneSignet, ['kind', 'mana', 'cost']), { kind: 'source', mana: 1, cost: 2 });
    // クリーチャーは出したターンには使えない
    assert.deepEqual(pick(C.llanowarElves, ['kind', 'mana', 'delayed']), { kind: 'source', mana: 1, delayed: true });
    assert.deepEqual(pick(C.manaFlare, ['kind', 'perLand']), { kind: 'boost', perLand: 1 });
});

test('分類: 土地を持ってくるカード', () => {
    assert.deepEqual(pick(C.rampantGrowth, ['kind', 'count', 'basicOnly', 'landTapped']), { kind: 'fetch', count: 1, basicOnly: true, landTapped: true });
    assert.deepEqual(pick(C.cultivate, ['count', 'toHand']), { count: 1, toHand: 1 });
    assert.deepEqual(pick(C.threeVisits, ['kind', 'basicOnly', 'landTapped']), { kind: 'fetch', basicOnly: false, landTapped: false });
    assert.deepEqual(pick(C.harrow, ['count', 'sacLands']), { count: 2, sacLands: 1 });
    const nonbasic = C.card('Test', 'Sorcery', '{1}{G}', 2, 'Search your library for a nonbasic land card, put it onto the battlefield, then shuffle.');
    assert.equal(classifyForManaSim(nonbasic).basicOnly, false);
});

test('分類: 追加の土地プレイ', () => {
    assert.deepEqual(pick(C.exploration, ['kind', 'count', 'once']), { kind: 'extra', count: 1, once: false });
    assert.deepEqual(pick(C.explore, ['kind', 'draw', 'landNow']), { kind: 'draw', draw: 1, landNow: 1 });
});

test('分類: ドロー', () => {
    assert.deepEqual(pick(C.nightsWhisper, ['kind', 'draw']), { kind: 'draw', draw: 2 });
    assert.deepEqual(pick(C.phyrexianArena, ['kind', 'perTurn']), { kind: 'draw', perTurn: 1 });
    assert.deepEqual(pick(C.howlingMine, ['kind', 'perTurn']), { kind: 'draw', perTurn: 1 });
    assert.deepEqual(pick(C.brainstorm, ['kind', 'draw', 'putTop']), { kind: 'draw', draw: 3, putTop: 2 });
});

test('分類: 条件付きのドローや関係ないカードは数えない', () => {
    assert.equal(kindOf(C.mentorOfTheMeek), 'other');
    assert.equal(kindOf(C.garruksUprising), 'other');
    assert.equal(kindOf(C.vanilla), 'other');
});

test('分類: 壊れた入力でも例外を出さない', () => {
    for (const bad of [null, undefined, {}, { typeLine: 'Other', cmc: 'abc' }, { oracleText: null, producedMana: null }]) {
        const d = classifyForManaSim(bad);
        assert.ok(Number.isFinite(d.cost) && d.cost >= 0);
    }
});

test('parseTapMana: 条件付きの能力は、条件なしで出せる量だけ数える', () => {
    assert.equal(parseTapMana('{t}: add {c}{c}.').base, 2);
    assert.equal(parseTapMana('{t}: add {g}. ferocious — {t}: add {g}{g}{g}. activate only if you control a creature with power 4 or greater.').base, 1);
});

test('シミュレーション: 土地だけなら毎ターン1マナずつ増える', () => {
    assert.deepEqual(playInOrder(repeat(C.forest, 30), 6), [1, 2, 3, 4, 5, 6]);
});

test('シミュレーション: タップインの土地は次のターンから使える', () => {
    assert.deepEqual(playInOrder(repeat(C.tapLand, 30), 5), [0, 1, 2, 3, 4]);
});

test('シミュレーション: 土地の枚数で決まるタップイン', () => {
    // 他の土地が2枚そろうまではタップイン
    assert.deepEqual(playInOrder(repeat(C.slowLand, 30), 5), [0, 1, 3, 4, 5]);
    // 他の土地が3枚以上あるとタップイン
    assert.deepEqual(playInOrder(repeat(C.fastLand, 30), 5), [1, 2, 3, 3, 4]);
});

test('シミュレーション: チェックランドは対応する土地があればアンタップで出る', () => {
    assert.deepEqual(playInOrder(repeat(C.checkLand, 30), 4), [0, 1, 2, 3]);
    assert.deepEqual(playInOrder([C.island, ...repeat(C.checkLand, 29)], 4), [1, 2, 3, 4]);
    // 島を先に置けば同じターンから使えるので、チェックランドは後回しにする
    assert.deepEqual(playInOrder([C.checkLand, C.island, ...repeat(C.forest, 28)], 3), [1, 2, 3]);
});

test('シミュレーション: 太陽の指輪は1ターン目から2マナ増やす', () => {
    // 1ターン目: 土地1 + 指輪2 = 3、以降は土地の分だけ増える
    assert.deepEqual(playInOrder([C.solRing, ...repeat(C.forest, 29)], 4), [3, 4, 5, 6]);
});

test('シミュレーション: マナクリーチャーは次のターンから数える', () => {
    assert.deepEqual(playInOrder([C.llanowarElves, ...repeat(C.forest, 29)], 4), [1, 3, 4, 5]);
});

test('シミュレーション: タップ状態で出す土地サーチは次のターンに効く', () => {
    // 2ターン目に唱え、3ターン目から土地が1枚多い
    assert.deepEqual(playInOrder([C.rampantGrowth, ...repeat(C.forest, 29)], 4), [1, 2, 4, 5]);
});

test('シミュレーション: 追加の土地プレイ', () => {
    // 1ターン目から毎ターン土地を2枚置ける（初手の土地が尽きるまで）
    assert.deepEqual(playInOrder([C.exploration, ...repeat(C.forest, 29)], 3), [2, 4, 6]);
});

test('シミュレーション: 土地のマナを増やすカード', () => {
    // 3ターン目に唱え、4ターン目から土地1枚につき1マナ増える
    assert.deepEqual(playInOrder([C.manaFlare, ...repeat(C.forest, 29)], 5), [1, 2, 3, 8, 10]);
});

test('シミュレーション: 土地が足りると2マナ出る土地', () => {
    assert.deepEqual(playInOrder(repeat(C.templeOfTheFalseGod, 30), 6), [0, 0, 0, 0, 10, 12]);
});

test('シミュレーション: あとから2マナ出るようになった土地にも、マナを増やすカードが効く', () => {
    // 5ターン目: 土地5枚 ×（2マナ + 追加1マナ）= 15
    const deck = [...repeat(C.templeOfTheFalseGod, 6), C.freeWake, ...repeat(C.templeOfTheFalseGod, 23)];
    assert.deepEqual(playInOrder(deck, 6), [0, 0, 0, 0, 15, 18]);
});

test('シミュレーション: 山札の上に戻したカードは、次に引き直す', () => {
    // 手札に不要なカードが無い状態で渦まく知識を唱えても、土地は毎ターン置ける
    const deck = [C.forest, C.forest, C.forest, C.brainstorm, ...repeat(C.forest, 26)];
    assert.deepEqual(playInOrder(deck, 8), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('シミュレーション: 同じ乱数の種なら同じ結果になる', () => {
    const deck = describe([...repeat(C.forest, 36), C.solRing, C.arcaneSignet, C.rampantGrowth, C.nightsWhisper, ...repeat(C.vanilla, 59)]);
    const a = Array.from(simulateManaByTurn(deck, 500, 20, seededRandom('seed')));
    const b = Array.from(simulateManaByTurn(deck, 500, 20, seededRandom('seed')));
    assert.deepEqual(a, b);
});

test('シミュレーション: 99枚のデッキで値が妥当な範囲に収まる', () => {
    const deck = describe([...repeat(C.forest, 36), C.solRing, C.arcaneSignet, C.rampantGrowth, C.cultivate, C.nightsWhisper, C.phyrexianArena, ...repeat(C.vanilla, 57)]);
    const avg = Array.from(simulateManaByTurn(deck, 5000, 20, seededRandom('range')));
    assert.equal(avg.length, 20);
    avg.forEach((v, i) => {
        assert.ok(Number.isFinite(v) && v >= 0, 'ターン' + (i + 1) + 'が有限で0以上');
        if (i > 0) assert.ok(v >= avg[i - 1] - 0.01, 'ターン' + (i + 1) + 'で前のターンより減らない');
    });
    // 土地36枚なら1ターン目はほぼ1マナ、20ターン目は土地の枚数を大きく超えない
    assert.ok(avg[0] > 0.9 && avg[0] < 1.4, '1ターン目: ' + avg[0]);
    assert.ok(avg[19] > 9 && avg[19] < 16, '20ターン目: ' + avg[19]);
});

// ---------------------------------------------------------------------------
// 統率者を唱えられるターン（色の追跡）
// ---------------------------------------------------------------------------
const colorApi = app('manaColorMaskOf', 'commanderCastRequirement', 'canPayColoredPips', 'simulateManaGames');
const W = 1, U = 2, B = 4, R = 8, G = 16, CL = 32;
const mountain = C.card('Mountain', 'Basic Land — Mountain', '', 0, '({T}: Add {R}.)');
const describeWithColors = (cards) => describe(cards).map((d, i) => { d.colors = colorApi.manaColorMaskOf(cards[i]); return d; });

test('色: マナ源が出せる色を、出せるマナの情報・ルール文・土地タイプから読む', () => {
    const { manaColorMaskOf } = colorApi;
    assert.equal(manaColorMaskOf(C.island), U);
    assert.equal(manaColorMaskOf(C.tapLand), G | U);
    // 無色しか出せないものは無色のビットだけ。「好きな色」は5色で、無色は含まない
    assert.equal(manaColorMaskOf(C.solRing), CL);
    assert.equal(manaColorMaskOf(C.arcaneSignet), 31);
    assert.equal(manaColorMaskOf({ name: 'x', typeLine: 'Artifact', oracleText: '', producedMana: ['B', 'R', 'C'] }), B | R | CL);
    assert.equal(manaColorMaskOf({ name: 'Wastes', typeLine: 'Basic Land', oracleText: '({T}: Add {C}.)' }), CL);
    // 色の決まらないフェッチランドは好きな色、土地タイプを指定するものはその色
    assert.equal(manaColorMaskOf({ name: 'Evolving Wilds', typeLine: 'Land', oracleText: '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.' }), 31);
    assert.equal(manaColorMaskOf({ name: 'Scalding Tarn', typeLine: 'Land', oracleText: '{T}, Pay 1 life, Sacrifice this land: Search your library for an Island or Mountain card, put it onto the battlefield, then shuffle.' }), U | R);
});

test('色: 統率者の色マナを読み、場の色で払えるかを判定する', () => {
    const { commanderCastRequirement, canPayColoredPips } = colorApi;
    const req = commanderCastRequirement({ name: 'ビビ', typeLine: 'Legendary Creature', manaCost: '{U}{R}', cmc: 2, oracleText: '' });
    assert.equal(req.cmc, 2);
    assert.equal(req.pips.join(','), [U, R].join(','));
    // 混成は両方の色、{2/W} は白、{C} は無色。ファイレクシア・マナと数字は数えない
    assert.equal(commanderCastRequirement({ name: 'x', manaCost: '{2}{U/R}{2/W}{G/P}{C}', cmc: 6 }).pips.join(','), [U | R, W, CL].join(','));
    assert.equal(canPayColoredPips([U, R], [U, R]), true);
    assert.equal(canPayColoredPips([U, R], [U, U, U]), false);
    // 2色の土地1枚では2つの記号は払えない
    assert.equal(canPayColoredPips([U, R], [U | R]), false);
    // 割り当て方を選ぶ必要がある場合（青赤の土地を赤に回さないと払えない）
    assert.equal(canPayColoredPips([U, U], [U | R, U]), true);
    assert.equal(canPayColoredPips([R, U], [U | R, U]), true);
    assert.equal(canPayColoredPips([], []), true);
    // 無色のマナ源は色マナを払えず、{C} は無色を出せるマナ源でしか払えない
    assert.equal(canPayColoredPips([U], [CL, CL]), false);
    assert.equal(canPayColoredPips([CL], [31, 31]), false);
    assert.equal(canPayColoredPips([CL, U], [CL, U]), true);
});

test('統率者を唱えられるターン: 出せるマナの平均は変わらず、色が無ければ唱えられない', () => {
    const { simulateManaGames, commanderCastRequirement } = colorApi;
    const cmd = { name: 'ビビ', typeLine: 'Legendary Creature', manaCost: '{U}{R}', cmc: 2, oracleText: '' };
    const req = commanderCastRequirement(cmd);
    const mixed = [];
    for (let i = 0; i < 99; i++) mixed.push(i % 2 ? C.island : mountain);
    const descs = describeWithColors(mixed);
    const games = simulateManaGames(descs, 300, 10, seededRandom('x'), req);
    // 色を追っても、出せるマナの平均は simulateManaByTurn と同じ
    assert.deepEqual(Array.from(games.averages), Array.from(simulateManaByTurn(descs, 300, 10, seededRandom('x'))));
    // 1ターン目は1マナしか無いので唱えられない。ターンが進むほど増え、やがてほぼ必ず唱えられる
    assert.equal(games.castBy[0], 0);
    for (let i = 1; i < games.castBy.length; i++) assert.ok(games.castBy[i] >= games.castBy[i - 1]);
    assert.ok(games.castBy[9] > 0.95, String(games.castBy[9]));
    // 島だけでは赤が無いので、いつまでも唱えられない
    const islands = describeWithColors(Array(99).fill(C.island));
    assert.ok(simulateManaGames(islands, 100, 10, seededRandom('y'), req).castBy.every(p => p === 0));
    // 統率者を渡さなければ castBy は無い
    assert.equal(simulateManaGames(islands, 10, 5, seededRandom('y'), null).castBy, null);
});

test('統率者を唱えられるターン: 並べた順で回すと、2色そろったターンに唱えられる', () => {
    const { simulateManaGames, commanderCastRequirement } = colorApi;
    const req = commanderCastRequirement({ name: 'ビビ', manaCost: '{U}{R}', cmc: 2 });
    // 初手: 島・島・島 と土地以外4枚、山は 9枚目（2ターン目に引く）。土地が2〜5枚なのでマリガンしない
    const other = C.card('Other', 'Sorcery', '{5}', 5, 'Draw a card.');
    const order = [C.island, C.island, C.island, other, other, other, other, other, mountain].concat(Array(90).fill(other));
    const games = simulateManaGames(describeWithColors(order), 1, 5, keepOrder, req);
    // 1ターン目: 島1枚。2ターン目: 山を引いて置く → 青と赤がそろう
    assert.equal(Array.from(games.castBy).join(','), '0,1,1,1,1');
});

test('色ごとの線: そのターンにアンタップで各色を出せるマナの数を数え、出せるマナの平均は変えない', () => {
    const { simulateManaGames } = colorApi;
    const other = C.card('Other', 'Sorcery', '{5}', 5, 'Draw a card.');
    // 初手: 島・山・土地以外5枚。1ターン目に島、2ターン目に山を置く
    const order = [C.island, mountain, other, other, other, other, other].concat(Array(92).fill(other));
    const descs = describeWithColors(order);
    const games = simulateManaGames(descs, 1, 3, keepOrder, null, true);
    const at = (color) => Array.from(games.colorAverages[['W', 'U', 'B', 'R', 'G'].indexOf(color)]).join(',');
    assert.equal(at('U'), '1,1,1');
    assert.equal(at('R'), '0,1,1');
    assert.equal(at('W'), '0,0,0');
    assert.equal(Array.from(games.averages).join(','), Array.from(simulateManaByTurn(descs, 1, 3, keepOrder)).join(','));
    // 指定しなければ色ごとの集計は返さない
    assert.equal(simulateManaGames(descs, 1, 3, keepOrder, null, false).colorAverages, null);
});

test('無色: {C} を含む統率者は、無色マナを出せるマナ源が無いと唱えられない', () => {
    const { simulateManaGames, commanderCastRequirement } = colorApi;
    const wastes = C.card('Wastes', 'Basic Land', '', 0, '({T}: Add {C}.)');
    const req = commanderCastRequirement({ name: 'エルドラージ', manaCost: '{1}{C}', cmc: 2 });
    const with_ = simulateManaGames(describeWithColors(Array(99).fill(wastes)), 50, 5, seededRandom('c'), req, true);
    const without = simulateManaGames(describeWithColors(Array(99).fill(C.island)), 50, 5, seededRandom('c'), req, true);
    // 荒地だけなら2ターン目に唱えられる。島だけでは {C} を払えない
    assert.equal(with_.castBy[1], 1);
    assert.ok(without.castBy.every(p => p === 0));
    // 無色の線: 荒地は無色に数え、島は数えない
    const ci = ['W', 'U', 'B', 'R', 'G', 'C'].indexOf('C');
    assert.equal(with_.colorAverages[ci][2], 3);
    assert.equal(without.colorAverages[ci][2], 0);
});

test('基本土地のタイプ行が仮のまま（土地タイプなし）でも、名前から土地タイプを補う', () => {
    const { classifyForManaSim, manaColorMaskOf } = app('classifyForManaSim', 'manaColorMaskOf');
    const island = classifyForManaSim({ name: '島', typeLine: 'Basic Land', isLand: true });
    assert.equal(island.typeMask, 2);
    assert.equal(island.mana, 1);
    assert.equal(manaColorMaskOf({ name: 'Mountain', typeLine: 'Basic Land', isLand: true }), 8);
    // 基本土地でないカードや、土地タイプが書いてあるカードはそのまま
    assert.equal(classifyForManaSim({ name: '島', typeLine: 'Land', isLand: true }).typeMask, 0);
    assert.equal(classifyForManaSim({ name: '森', typeLine: 'Basic Land — Forest', isLand: true }).typeMask, 16);
});
