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

test('検索語: タイプ・ルール文・マナ総量・色で絞り込め、何も付けない語は今までどおりカード名で探す', () => {
    const { filterDeckCards: filter } = app('filterDeckCards');
    const list = deck.map(c => ({ ...c }));
    list[1].oracleText = 'Lightning Bolt deals 3 damage to any target.';
    list[3].oracleText = 'Flash\nWhen this enters, draw a card.';
    const q = (text) => names(filter(list, { name: text }));
    assert.equal(q('稲'), '稲妻');
    assert.equal(q('t:creature'), '瞬唱の魔道士,双対の声');
    assert.equal(q('t:クリーチャー mv<=2'), '瞬唱の魔道士');
    assert.equal(q('o:"draw a card"'), '瞬唱の魔道士');
    assert.equal(q('mv>=3 -t:land'), '双対の声,大技');
    assert.equal(q('mv:1'), '稲妻,太陽の指輪');
    assert.equal(q('c:r'), '稲妻,双対の声,大技');
    assert.equal(q('c=r'), '稲妻');
    assert.equal(q('c:c -t:land'), '太陽の指輪');
    assert.equal(q('id<=u'), '島,太陽の指輪,瞬唱の魔道士');
    assert.equal(q('-t:land -t:creature mv<2'), '稲妻,太陽の指輪');
    // 入力の途中の語（値がまだ無い）は無視する
    assert.equal(q('t:').split(',').length, 6);
    assert.equal(q('mv>= 稲'), '稲妻');
});

test('出し入れ: リストの枚数を1枚ずつ増減し、統率者の行は減らさない', () => {
    const { changeDeckListCount } = app('changeDeckListCount');
    const list = '1 ビビ\n2 稲妻\n1 島\n対抗呪文';
    assert.equal(changeDeckListCount(list, '稲妻', -1, true).text, '1 ビビ\n1 稲妻\n1 島\n対抗呪文');
    assert.equal(changeDeckListCount(list, '島', -1, true).text, '1 ビビ\n2 稲妻\n対抗呪文');
    assert.equal(changeDeckListCount(list, '対抗呪文', -1, true).text, '1 ビビ\n2 稲妻\n1 島');
    assert.equal(changeDeckListCount(list, 'ビビ', -1, true).changed, false);
    assert.equal(changeDeckListCount(list, '無いカード', -1, true).changed, false);
    assert.equal(changeDeckListCount(list, '島', 1, true).text, '1 ビビ\n2 稲妻\n2 島\n対抗呪文');
    assert.equal(changeDeckListCount(list, '思案', 1, true).text, list + '\n1 思案');
    assert.equal(changeDeckListCount('', '思案', 1, false).text, '1 思案');
});

test('決まりごとの確認: 禁止カードと使えないカードを見つける（統率者も調べ、未取得は数えない）', () => {
    const { findDeckRuleIssues } = app('findDeckRuleIssues');
    const commander = Object.assign(card('禁止の統率者', 'Legendary Creature', 3, '{U}'), { commanderLegality: 'banned' });
    const list = [
        Object.assign(card('使えるカード', 'Instant', 1, '{U}'), { commanderLegality: 'legal' }),
        Object.assign(card('禁止カード', 'Artifact', 0, ''), { commanderLegality: 'banned' }),
        Object.assign(card('銀枠のカード', 'Creature', 2, '{U}'), { commanderLegality: 'not_legal' }),
        card('未取得のカード', 'Other', 0, '')
    ];
    const issues = findDeckRuleIssues(commander, list);
    assert.equal(issues.banned.join(','), '禁止カード,禁止の統率者');
    assert.equal(issues.notLegal.join(','), '銀枠のカード');
    assert.equal(findDeckRuleIssues(null, [list[0], list[3]]).banned.length, 0);
});

test('統率者戦での扱い: Scryfall のデータから取り出し、カードに持たせる', () => {
    const { commanderLegalityOf, createSafeCardObject } = app('commanderLegalityOf', 'createSafeCardObject');
    assert.equal(commanderLegalityOf({ legalities: { commander: 'banned', modern: 'legal' } }), 'banned');
    assert.equal(commanderLegalityOf({ legalities: {} }), '');
    assert.equal(commanderLegalityOf(null), '');
    assert.equal(createSafeCardObject({ name: 'A', commanderLegality: 'legal' }).commanderLegality, 'legal');
    assert.equal(createSafeCardObject({ name: 'A' }).commanderLegality, '');
});

test('引ける確率: 超幾何分布で、何枚以上・何枚から何枚までの確率を出す', () => {
    const { drawOdds, combinations } = app('drawOdds', 'combinations');
    const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' != ' + b);
    assert.equal(combinations(5, 2), 10);
    assert.equal(combinations(5, 6), 0);
    // 10枚中3枚が当たり。2枚見て1枚以上: 1 - C(7,2)/C(10,2) = 1 - 21/45
    near(drawOdds(10, 3, 2, 1), 1 - 21 / 45);
    // ちょうど1枚: 3*7/45
    near(drawOdds(10, 3, 2, 1, 1), 21 / 45);
    near(drawOdds(10, 3, 2, 0), 1);
    // 当たりが無ければ 0、全部見れば必ず引く
    near(drawOdds(99, 0, 7, 1), 0);
    near(drawOdds(99, 5, 99, 5), 1);
    // 外れが見る枚数より少ないとき（必ず何枚かは当たる）
    near(drawOdds(10, 8, 5, 3), 1);
    near(drawOdds(0, 0, 7, 1), 0);
    // 99枚中37枚の土地で、初手7枚に2〜4枚ある確率（各枚数の確率の和と一致する）
    let sum = 0;
    for (let i = 2; i <= 4; i++) sum += combinations(37, i) * combinations(62, 7 - i) / combinations(99, 7);
    near(drawOdds(99, 37, 7, 2, 4), sum);
    assert.ok(sum > 0.7 && sum < 0.8);
});

test('引ける確率: 枠ごとの枚数と、初手・ターンごとの確率を表にする', () => {
    const { buildDrawOddsTable, drawOdds, DRAW_ODDS_TURNS } = app('buildDrawOddsTable', 'drawOdds', 'DRAW_ODDS_TURNS');
    const deck = [];
    for (let i = 0; i < 99; i++) deck.push({ name: 'c' + i, roles: i < 36 ? ['land'] : (i < 46 ? ['ramp', 'draw'] : ['synergy']) });
    const rows = buildDrawOddsTable(deck, 1);
    const ramp = rows.find(r => r.key === 'ramp');
    assert.equal(rows.find(r => r.key === 'land').count, 36);
    assert.equal(ramp.count, 10);
    assert.equal(rows.find(r => r.key === 'draw').count, 10);
    assert.equal(ramp.odds.length, DRAW_ODDS_TURNS.length);
    // 初手は7枚、2ターン目までは 7 + 2 枚を見る
    assert.equal(ramp.odds[0], drawOdds(99, 10, 7, 1));
    assert.equal(ramp.odds[1], drawOdds(99, 10, 9, 1));
    // ターンが進むほど確率は上がり、「2枚以上」は「1枚以上」より低い
    for (let i = 1; i < ramp.odds.length; i++) assert.ok(ramp.odds[i] > ramp.odds[i - 1]);
    assert.ok(buildDrawOddsTable(deck, 2).find(r => r.key === 'ramp').odds[0] < ramp.odds[0]);
    assert.equal(buildDrawOddsTable([], 1)[0].odds[0], 0);
});

test('引ける確率: 初手の土地の枚数ごとの確率は、合計が1になる', () => {
    const { buildHitDistribution, drawOdds } = app('buildHitDistribution', 'drawOdds');
    const dist = buildHitDistribution(99, 36, 7);
    assert.equal(dist.length, 8);
    assert.ok(Math.abs(dist.reduce((a, b) => a + b, 0) - 1) < 1e-9);
    assert.ok(Math.abs(dist[2] + dist[3] + dist[4] - drawOdds(99, 36, 7, 2, 4)) < 1e-9);
    // 7枚より少ないデッキは、全部引いた枚数で決まる
    assert.equal(buildHitDistribution(3, 2, 7).join(','), '0,0,1,0');
});

test('引ける確率: 種別ごとに分けると、第1面のタイプで数え、行数は枠ごとと同じ7行にする', () => {
    const { buildDrawOddsTable, drawOdds } = app('buildDrawOddsTable', 'drawOdds');
    const deck = [];
    for (let i = 0; i < 99; i++) deck.push({ name: 'c' + i, roles: [], typeLine: i < 33 ? 'Land' : (i < 45 ? 'Artifact Creature — Golem' : (i < 46 ? 'Sorcery // Land' : 'Instant')) });
    const rows = buildDrawOddsTable(deck, 1, 'type');
    // 0枚の種別も出す（「その他」だけは、あるときに出す）
    assert.equal(rows.map(r => r.key + r.count).join(','), 'land33,creature12,instant53,sorcery1,artifact0,enchantment0,planeswalker0');
    assert.equal(rows.length, buildDrawOddsTable(deck, 1).length);
    assert.equal(buildDrawOddsTable(deck.concat([{ name: 'x', roles: [], typeLine: 'Other' }]), 1, 'type').length, 8);
    assert.equal(rows[1].odds[0], drawOdds(99, 12, 7, 1));
});

test('共通の集計: 枠ごとの枚数（統率者も数える）と、推奨の範囲に対する状態', () => {
    const { countRole, countDeckRoles, archetypeStatus } = app('countRole', 'countDeckRoles', 'archetypeStatus');
    const commander = card('ビビ', 'Legendary Creature', 3, '{U}{R}', ['wincon']);
    const list = [card('島', 'Basic Land', 0, '', ['land']), card('印鑑', 'Artifact', 2, '{2}', ['ramp']), card('謎', 'Other', 0, '', null)];
    assert.equal(countRole(list, 'land'), 1);
    // roles が無いカードは数えない
    assert.equal(countRole([{ name: 'x' }], 'land'), 0);
    const counts = countDeckRoles(commander, list);
    assert.equal(counts.land + ',' + counts.ramp + ',' + counts.wincon + ',' + counts.draw, '1,1,1,0');
    assert.equal(countDeckRoles(null, list).wincon, 0);
    const conf = { min: 2, max: 4 };
    assert.equal([1, 2, 4, 5].map(n => archetypeStatus(n, conf)).join(','), 'under,ok,ok,over');
});

test('共通の集計: 土地以外の枚数・クリーチャー・平均マナ総量', () => {
    const { summarizeNonLands } = app('summarizeNonLands');
    const s = summarizeNonLands(deck);
    // 島を除く5枚: 稲妻1・指輪1・瞬唱2・双対の声3・大技7 → 平均 14/5
    assert.equal(s.count, 5);
    assert.equal(s.creatures, 2);
    assert.ok(Math.abs(s.averageCmc - 14 / 5) < 1e-9);
    assert.equal(summarizeNonLands([]).averageCmc, 0);
});

test('百分率の表示: 99.5% 以上でも 100% でなければ 99%、10% 未満は小数1桁', () => {
    const { percentOf, percentText, finePercentText } = app('percentOf', 'percentText', 'finePercentText');
    assert.equal(percentOf(0.996), 99);
    assert.equal(percentOf(1), 100);
    assert.equal(percentOf(0.724), 72);
    assert.equal(percentText(0.5), '50%');
    assert.equal(finePercentText(0.047), '4.7%');
    assert.equal(finePercentText(0.0004), '0.0%');
    assert.equal(finePercentText(0.19), '19%');
});

test('決まりごとの表示: カードごとの呼び名と、種類ごとの数', () => {
    const { ruleIssueLabelOf, summarizeRuleIssues } = app('ruleIssueLabelOf', 'summarizeRuleIssues');
    const issues = { banned: ['A'], notLegal: [], offColor: ['A', 'B'], duplicates: ['C'] };
    assert.equal(ruleIssueLabelOf(issues, 'A'), '禁止カード・固有色外');
    assert.equal(ruleIssueLabelOf(issues, 'Z'), '');
    assert.equal(summarizeRuleIssues(issues, '種').join(' ／ '), '禁止カード 1種 ／ 固有色外 2種 ／ 同名が複数 1種');
    assert.equal(summarizeRuleIssues(issues).join(','), '禁止カード 1,固有色外 2,同名が複数 1');
});

test('列表示用に、同じ名前のカードを 1 つにまとめて枚数を数える', () => {
    const { stackSameNameCards } = app('stackSameNameCards');
    const cards = [{ name: '森' }, { name: 'Sol Ring' }, { name: '森' }, { name: 'sol ring' }, { name: '島' }, { name: '森' }];
    const out = stackSameNameCards(cards).map(e => e.card.name + ':' + e.count).join(',');
    assert.equal(out, '森:3,Sol Ring:2,島:1');
    assert.equal(stackSameNameCards(null).length, 0);
});

test('列表示の列の中は、色マナ・シンボルの少ない順に並べる（同じ数なら元の順）', () => {
    const { countColoredManaSymbols, sortByColoredSymbols } = app('countColoredManaSymbols', 'sortByColoredSymbols');
    assert.equal(countColoredManaSymbols('{1}{U}{R}'), 2);
    assert.equal(countColoredManaSymbols('{X}{2}{C}'), 0);
    assert.equal(countColoredManaSymbols('{U/R}{2/U}{U/P}'), 3);
    assert.equal(countColoredManaSymbols(''), 0);
    const cards = [card('a', 'Instant', 3, '{U}{U}{U}'), card('b', 'Instant', 3, '{2}{U}'), card('c', 'Artifact', 3, '{3}'), card('d', 'Instant', 3, '{1}{U}{R}'), card('e', 'Instant', 3, '{2}{R}')];
    assert.equal(names(sortByColoredSymbols(cards)), 'c,b,e,d,a');
    assert.equal(names(cards), 'a,b,c,d,e');
});

test('そのカードが出すトークンだけを、一覧から選ぶ（未取得なら空）', () => {
    const { tokensForCard } = app('tokensForCard');
    const list = [{ name: 'Monk', imageUrl: 'm.jpg', sources: ['短刀', '僧院'] }, { name: 'Treasure', imageUrl: 't.jpg', sources: ['僧院'] }, { name: 'Emblem', imageUrl: '', sources: ['短刀'] }];
    assert.equal(tokensForCard(list, '短刀').map(t => t.name).join(','), 'Monk');
    assert.equal(tokensForCard(list, '僧院').map(t => t.name).join(','), 'Monk,Treasure');
    assert.equal(tokensForCard(null, '短刀').length, 0);
});

test('右のリストは、マナ総量 → 色（白青黒赤緑 → 多色 → 無色）→ 名前の順に並べる', () => {
    const { sortByManaCost, manaCostColorRank } = app('sortByManaCost', 'manaCostColorRank');
    const cards = [
        card('無色2', 'Artifact', 2, '{2}'), card('緑1', 'Instant', 1, '{G}'), card('青赤2', 'Instant', 2, '{U}{R}'),
        card('赤2', 'Instant', 2, '{1}{R}'), card('白1', 'Instant', 1, '{W}'), card('青2', 'Instant', 2, '{U}{U}'),
        card('白青2', 'Instant', 2, '{W}{U}'), card('三色3', 'Instant', 3, '{U}{R}{W}'), card('黒3', 'Instant', 3, '{2}{B}')
    ];
    assert.equal(names(sortByManaCost(cards)), '白1,緑1,青2,赤2,白青2,青赤2,無色2,黒3,三色3');
    assert.equal(names(cards).slice(0, 3), '無色2');
    // 2 色は公式の並び（白青・青黒・黒赤・赤緑・緑白・白黒・青赤・黒緑・赤白・緑青）
    const pairs = ['{W}{U}', '{U}{B}', '{B}{R}', '{R}{G}', '{G}{W}', '{W}{B}', '{U}{R}', '{B}{G}', '{R}{W}', '{G}{U}'].map(manaCostColorRank);
    assert.deepEqual(pairs, pairs.slice().sort((a, b) => a - b));
    assert.ok(manaCostColorRank('{G}') < manaCostColorRank('{W}{U}'));
    assert.ok(manaCostColorRank('{W}{U}{B}{R}{G}') < manaCostColorRank('{3}'));
    assert.ok(manaCostColorRank('{W/U}') === manaCostColorRank('{U}{W}'));
});
