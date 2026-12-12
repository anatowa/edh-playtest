// デッキ一覧: マナカーブの集計、絞り込み、並べ替え
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'card-data']);
const { cardCostColors, buildManaCurve, filterDeckCards, sortDeckCards } = app('cardCostColors', 'buildManaCurve', 'filterDeckCards', 'sortDeckCards');

const card = (name, typeLine, cmc, manaCost, roles) => ({ name, typeLine, cmc, manaCost, roles: roles || [] });
const deck = [
    card('島', 'Basic Land — Island', 0, ''),
    card('稲妻', 'Instant', 1, '{R}'),
    card('太陽の指輪', 'Artifact', 1, '{1}'),
    card('瞬唱の魔道士', 'Creature — Human Wizard', 2, '{1}{U}', ['draw']),
    card('双対の声', 'Legendary Creature', 3, '{1}{U}{R}'),
    card('大技', 'Sorcery', 7, '{5}{U/R}{U/R}')
];
const names = (cards) => cards.map(c => c.name).join(',');

test('マナ・コストの色: 混成マナは両方の色を数え、無色は空になる', () => {
    assert.equal(cardCostColors('{1}{U}{R}').join(''), 'UR');
    assert.equal(cardCostColors('{5}{U/R}{U/R}').join(''), 'UR');
    assert.equal(cardCostColors('{1}').join(''), '');
    assert.equal(cardCostColors('').join(''), '');
});

test('マナカーブ: 土地を除き、クリーチャーとそれ以外に分ける', () => {
    const curve = buildManaCurve(deck);
    assert.equal(curve['0'].creature + curve['0'].other, 0);
    assert.equal(curve['1'].other, 2);
    assert.equal(curve['2'].creature, 1);
    assert.equal(curve['3'].creature, 1);
    assert.equal(curve['6+'].other, 1);
});

test('絞り込み: カード名・マナ総量・色・枠を組み合わせられる', () => {
    const all = { type: 'all', tag: 'all', name: '', cmc: 'all', color: 'all' };
    assert.equal(filterDeckCards(deck, all).length, 6);
    assert.equal(names(filterDeckCards(deck, { ...all, name: '魔道' })), '瞬唱の魔道士');
    assert.equal(names(filterDeckCards(deck, { ...all, cmc: '1' })), '稲妻,太陽の指輪');
    assert.equal(names(filterDeckCards(deck, { ...all, cmc: '0' })), '');
    assert.equal(names(filterDeckCards(deck, { ...all, color: 'R' })), '稲妻,双対の声,大技');
    assert.equal(names(filterDeckCards(deck, { ...all, color: 'C' })), '太陽の指輪');
    assert.equal(names(filterDeckCards(deck, { ...all, color: 'U', tag: 'draw' })), '瞬唱の魔道士');
});

test('並べ替え: マナ総量順は土地を最後にし、リスト順は元のまま。元の配列は変えない', () => {
    assert.equal(names(sortDeckCards(deck, 'list')), names(deck));
    // 同じマナ総量の中の順（名前順）は環境の照合順序によるので、マナ総量の並びだけを確かめる
    assert.equal(sortDeckCards(deck, 'cmc').map(c => c.typeLine.includes('Land') ? 'L' : c.cmc).join(','), '1,1,2,3,7,L');
    assert.equal(names(sortDeckCards(deck, 'type')).split(',')[0], '瞬唱の魔道士');
    assert.equal(names(sortDeckCards(deck, 'type')).split(',').pop(), '島');
    assert.equal(deck[0].name, '島');
});

test('固有色: 注釈文のシンボルは数えず、基本土地タイプと裏面は数える', () => {
    const { cardColorIdentity } = app('cardColorIdentity');
    assert.equal(cardColorIdentity({ manaCost: '{1}{U}', oracleText: '{R}, {T}: Deal 1 damage.', typeLine: 'Creature' }).join(''), 'UR');
    assert.equal(cardColorIdentity({ manaCost: '{1}{W}', oracleText: 'Extort (Pay {W/B}.)', typeLine: 'Creature' }).join(''), 'W');
    assert.equal(cardColorIdentity({ manaCost: '', oracleText: '({T}: Add {U} or {R}.)', typeLine: 'Land — Island Mountain' }).join(''), 'UR');
    assert.equal(cardColorIdentity({ manaCost: '{2}', oracleText: '{T}: Add {C}.', typeLine: 'Artifact' }).join(''), '');
    assert.equal(cardColorIdentity({ manaCost: '{G}', oracleText: '', typeLine: 'Creature', backFace: { manaCost: '', oracleText: '{B}: Regenerate.', typeLine: 'Creature' } }).join(''), 'BG');
});

test('決まりごとの確認: 固有色外と同名の重複を見つけ、基本土地は重複にしない', () => {
    const { findDeckRuleIssues } = app('findDeckRuleIssues');
    const commander = card('ビビ', 'Legendary Creature', 3, '{U}{R}');
    commander.oracleText = '';
    const list = [
        card('島', 'Basic Land — Island', 0, ''), card('島', 'Basic Land — Island', 0, ''),
        card('稲妻', 'Instant', 1, '{R}'), card('稲妻', 'Instant', 1, '{R}'),
        card('剣を鍬に', 'Instant', 1, '{W}'),
        card('未取得のカード', 'Other', 0, '{G}')
    ];
    const issues = findDeckRuleIssues(commander, list);
    assert.equal(issues.offColor.join(','), '剣を鍬に');
    assert.equal(issues.duplicates.join(','), '稲妻');
    // 統率者のカード情報が無いときは、固有色は確かめない
    assert.equal(findDeckRuleIssues(null, list).offColor.length, 0);
});

test('リスト表示: マナ・コストをアイコン名の並びにする', () => {
    const { manaCostSymbols } = app('manaCostSymbols');
    assert.equal(manaCostSymbols('{1}{U}{R}').join(','), '1,u,r');
    assert.equal(manaCostSymbols('{X}{U/R}{2/W}').join(','), 'x,ur,2w');
    assert.equal(manaCostSymbols('').length, 0);
});

test('リスト表示: マナ総量順はマナ総量ごと（土地は別）、それ以外はタイプごとに分ける', () => {
    const { groupDeckCards } = app('groupDeckCards');
    const label = (groups) => groups.map(g => g.label + ':' + g.cards.length).join(',');
    assert.equal(label(groupDeckCards(deck, 'cmc')), 'マナ総量 1:2,マナ総量 2:1,マナ総量 3:1,マナ総量 6+:1,土地:1');
    assert.equal(label(groupDeckCards(deck, 'list')), 'クリーチャー:2,インスタント:1,ソーサリー:1,アーティファクト:1,土地:1');
    assert.equal(label(groupDeckCards(deck, 'name')), 'すべて:6');
});

test('デッキの一覧: リストと保存済みのカード情報から、統率者・枚数・固有色を出す', () => {
    const { summarizeSavedDeck } = app('summarizeSavedDeck');
    const info = summarizeSavedDeck({
        list: '1 ビビ\n\n10 島\n1 稲妻\n対抗呪文\n',
        customCardData: { 'ビビ': { typeLine: 'Legendary Creature', manaCost: '{U}{R}', oracleText: '', imageUrl: 'https://example.com/v.jpg' } }
    });
    assert.equal(info.commander, 'ビビ');
    assert.equal(info.count, 13);
    assert.equal(info.colors.join(''), 'UR');
    assert.equal(info.imageUrl, 'https://example.com/v.jpg');
    // カード情報が無いデッキは、固有色を出さない（無色と区別する）
    const bare = summarizeSavedDeck({ list: '1 統率者の名前\n1 平地' });
    assert.equal(bare.colors, null);
    assert.equal(bare.count, 2);
    assert.equal(summarizeSavedDeck({ list: '' }).commander, '');
});
