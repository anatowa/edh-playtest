// 一人回し: ドラッグしたカードの置き先（カードの真ん中の位置で決める）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data', 'play']);
const { resolveDropTarget } = app('resolveDropTarget');

const rect = (left, top, right, bottom) => ({ left, top, right, bottom });
// 上から 戦場の段(100-400)、見出しのすき間、土地の段(440-700)、その下に手札(720-1000)。左下に墓地
const layout = {
    battlefield: rect(0, 80, 2000, 710),
    nonLand: rect(10, 100, 1990, 400),
    land: rect(10, 440, 1990, 700),
    graveyard: rect(150, 760, 330, 1000),
    hand: rect(350, 720, 1700, 1000),
    cards: [
        { uid: 'a', isLand: false, rect: rect(900, 110, 1090, 380) },
        { uid: 'b', isLand: true, rect: rect(900, 450, 1090, 690) }
    ]
};
const zone = (x, y) => resolveDropTarget(x, y, layout).zone;

test('真ん中が手札の中にあるうちは手札のまま', () => {
    assert.equal(zone(800, 721), 'hand');
    assert.equal(zone(800, 900), 'hand');
});

test('真ん中が土地の段・戦場の段に入ったら、その段に置く', () => {
    assert.equal(zone(500, 699), 'land');
    assert.equal(zone(500, 300), 'nonland');
});

test('段と段のすき間では近いほうの段に置く', () => {
    assert.equal(zone(500, 705), 'land');     // 土地の段のすぐ下
    assert.equal(zone(500, 715), 'land');     // 戦場と手札の境目の余白
    assert.equal(zone(500, 430), 'land');     // すき間の、土地寄り
    assert.equal(zone(500, 405), 'nonland');  // すき間の、戦場寄り
    assert.equal(zone(500, 90), 'nonland');   // 戦場の段のすぐ上
});

test('戦場のカードの上なら、そのカードの手前に入れる', () => {
    const onCard = resolveDropTarget(1000, 200, layout);
    assert.equal(onCard.zone, 'nonland');
    assert.equal(onCard.cardUid, 'a');
    const onLand = resolveDropTarget(1000, 500, layout);
    assert.equal(onLand.zone, 'land');
    assert.equal(onLand.cardUid, 'b');
    assert.equal(onLand.isLand, true);
});

test('追放領域の上なら追放', () => {
    const withExile = { ...layout, exile: rect(10, 760, 140, 1000) };
    assert.equal(resolveDropTarget(60, 800, withExile).zone, 'exile');
    assert.equal(resolveDropTarget(200, 800, withExile).zone, 'graveyard');
});

test('墓地・追放領域は、カーソルが上にあれば真ん中が外れていても置ける', () => {
    const withExile = { ...layout, exile: rect(10, 760, 140, 1000) };
    // カードの真ん中は手札の上だが、カーソルは追放領域の上
    assert.equal(resolveDropTarget(500, 800, withExile, { x: 60, y: 800 }).zone, 'exile');
    assert.equal(resolveDropTarget(500, 800, withExile, { x: 200, y: 800 }).zone, 'graveyard');
    // カーソルがどちらの上にもなければ、今までどおり真ん中で決める
    assert.equal(resolveDropTarget(500, 800, withExile, { x: 500, y: 800 }).zone, 'hand');
});

test('墓地の上なら墓地、どこでもなければ置かない', () => {
    assert.equal(zone(200, 800), 'graveyard');
    assert.equal(zone(1900, 900), null);  // 右下のボタンの上
    assert.equal(zone(500, 20), null);    // 盤面より上
});
