// 価格調査: 入力の解釈と購入プランの計算のテスト
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./helpers/load-app');

const app = loadApp(['core', 'price-search']);
const {
    parsePriceCardLines, applyPriceFilters, fillCheapest, computePricePlan,
    priceSummaryRows, priceTableText, priceStateRank, sortPriceOffers, priceShopHomeFrom, priceAgeText,
    priceCardLimitError, PRICE_MAX_CARDS, PRICE_MAX_QTY
} = app('parsePriceCardLines', 'applyPriceFilters', 'fillCheapest', 'computePricePlan', 'priceCardLimitError', 'PRICE_MAX_CARDS', 'PRICE_MAX_QTY',
    'priceSummaryRows', 'priceTableText', 'priceStateRank', 'sortPriceOffers', 'priceShopHomeFrom', 'priceAgeText');

// 出品を短く書くための補助
const offer = (shop, price, extra) => Object.assign({ shop, shopUrl: 'https://wonder.example/shop/' + shop + '/', price, stock: 1, lang: 'JPN', state: 'NM', set: 'SET', nameJa: '', nameEn: '', buyUrl: '' }, extra || {});
const entry = (name, qty, offers) => ({ req: { name, qty }, data: { total: offers.length }, offers, error: null, sort: { key: 'price', dir: 1 } });
// vm の中で作られた配列・オブジェクトは deepEqual で直接比べられないので、素の値に戻す
const plain = (v) => JSON.parse(JSON.stringify(v));

test('入力の解釈: 枚数の書き方と # 行、同名の重複は枚数の大きいほうにまとめる', () => {
    const text = [
        '4 稲妻',
        'Counterspell x2',
        '思考囲い',
        '# コメント',
        '// コメント',
        '',
        '稲妻 ×1',
        'x3 Brainstorm',
        'Ponder 2'
    ].join('\n');
    assert.deepEqual(plain(parsePriceCardLines(text)), [
        { name: '稲妻', qty: 4 },
        { name: 'Counterspell', qty: 2 },
        { name: '思考囲い', qty: 1 },
        { name: 'Brainstorm', qty: 3 },
        { name: 'Ponder', qty: 2 }
    ]);
    assert.deepEqual(plain(parsePriceCardLines('')), []);
    // 大文字小文字の違いは同じカード。枚数なしの行を重ねても 1 枚のまま
    assert.deepEqual(plain(parsePriceCardLines('Counterspell\ncounterspell\nCOUNTERSPELL')), [{ name: 'Counterspell', qty: 1 }]);
});

test('入力の解釈: 枚数は 4 枚までに丸める（0 は 1 枚）', () => {
    assert.equal(PRICE_MAX_QTY, 4);
    assert.deepEqual(plain(parsePriceCardLines('10 Forest\nSol Ring x4\n0 Ponder\n稲妻 ×99')), [
        { name: 'Forest', qty: 4 },
        { name: 'Sol Ring', qty: 4 },
        { name: 'Ponder', qty: 1 },
        { name: '稲妻', qty: 4 }
    ]);
});

test('priceCardLimitError: 120 種までは通し、超えたら種類数を添えて断る', () => {
    assert.equal(PRICE_MAX_CARDS, 120);
    // 末尾の数字は枚数と読まれるので、名前に空白と数字を続けない
    const lines = n => Array.from({ length: n }, (_, i) => 'Card' + i).join('\n');
    assert.equal(priceCardLimitError(parsePriceCardLines(lines(120))), '');
    // 同じカードを何枚書いても 1 種なので、枚数ではなく種類で数える
    assert.equal(priceCardLimitError(parsePriceCardLines('4 稲妻\n稲妻 x200')), '');
    const err = priceCardLimitError(parsePriceCardLines(lines(121)));
    assert.match(err, /120 種まで/);
    assert.match(err, /121 種/);
});

test('絞り込み: FOIL・プレイド・限定仕様・価格なしを除く', () => {
    const rows = [offer('A', 100), offer('B', 90, { foil: true }), offer('C', 80, { played: true }), offer('D', 70, { special: true }), offer('E', null)];
    assert.equal(applyPriceFilters(rows, {}).length, 4);
    assert.deepEqual(plain(applyPriceFilters(rows, { noFoil: true, noPlayed: true, noSpecial: true }).map(r => r.shop)), ['A']);
});

test('fillCheapest: 安い順に必要枚数を埋め、在庫不明は 1 枚として扱う', () => {
    const f = fillCheapest([offer('A', 300, { stock: 2 }), offer('B', 100, { stock: 0 }), offer('C', 200, { stock: 5 })], 4);
    assert.equal(f.complete, true);
    assert.equal(f.filled, 4);
    assert.deepEqual(plain(f.picks.map(p => [p.offer.shop, p.take])), [['B', 1], ['C', 3]]);
    assert.equal(f.total, 100 + 600);

    const short = fillCheapest([offer('A', 100, { stock: 1 })], 3);
    assert.equal(short.complete, false);
    assert.equal(short.filled, 1);
});

test('computePricePlan: バラ買いの合計と、1 店にまとめる場合', () => {
    const entries = [
        entry('稲妻', 2, [offer('晴れる屋', 100, { stock: 4 }), offer('ドラスタ', 120, { stock: 4 })]),
        entry('対抗呪文', 1, [offer('晴れる屋', 500), offer('ドラスタ', 300)])
    ];
    const plan = computePricePlan(entries);
    assert.equal(plan.split.total, 200 + 300);
    assert.equal(plan.split.complete, true);
    assert.deepEqual(plain(plan.plan.shopsUsed.map(s => s.shop)).sort(), ['ドラスタ', '晴れる屋']);
    // 全種そろう店は 2 店。合計の安い順
    assert.deepEqual(plain(plan.shops.map(s => [s.shop, s.total, s.complete])), [['ドラスタ', 540, true], ['晴れる屋', 700, true]]);
    assert.equal(plan.bestShop.shop, 'ドラスタ');
    assert.equal(plan.verdict.kind, 'good');
    assert.match(plan.verdict.text, /500 円（2 店）/);
    assert.match(plan.verdict.text, /ドラスタ で 540 円（\+40 円）/);
    // 次点: 稲妻は晴れる屋以外（ドラスタ）で 2 枚そろえると +40
    assert.equal(entries[0].runnerUp.diff, 40);
});

test('computePricePlan: 購入対象から外したカードは金額・店・比較に入れないが、最安は書いておく', () => {
    const entries = [
        entry('稲妻', 2, [offer('晴れる屋', 100, { stock: 4 }), offer('ドラスタ', 120, { stock: 4 })]),
        Object.assign(entry('対抗呪文', 1, [offer('晴れる屋', 500), offer('ドラスタ', 300)]), { excluded: true })
    ];
    const plan = computePricePlan(entries);
    assert.equal(plan.excluded, 1);
    assert.equal(plan.cardsCount, 1);
    assert.equal(plan.valid.length, 1);
    assert.equal(plan.split.total, 200);
    assert.deepEqual(plain(plan.plan.shopsUsed.map(s => s.shop)), ['晴れる屋']);
    // ショップ比較も対象のカードだけで判定する（対抗呪文を持たない店でも「全て揃う」）
    assert.deepEqual(plain(plan.shops.map(s => [s.shop, s.total, s.complete])), [['晴れる屋', 200, true], ['ドラスタ', 240, true]]);
    assert.match(plan.verdict.text, /購入対象から外した 1 種は金額に含みません/);
    // 外したカードにも最安を書いておく（表で灰色のまま金額を見せる）
    assert.equal(entries[1].bestFill.total, 300);
    const rows = priceSummaryRows(entries);
    assert.deepEqual(plain(rows.map(r => r.excluded)), [false, true]);
    // 全部外すと警告
    entries[0].excluded = true;
    const none = computePricePlan(entries);
    assert.equal(none.verdict.kind, 'warn');
    assert.equal(none.split.total, 0);
    assert.match(none.verdict.text, /すべてのカードを購入対象から外しています/);
    // 表データ: 購入対象の列と、合計は対象のカードだけ
    entries[0].excluded = false;
    const text = priceTableText(priceSummaryRows(entries), computePricePlan(entries), '\t');
    const lines = text.split('\n');
    assert.match(lines[0], /購入対象$/);
    assert.match(lines[1], /○$/);
    assert.match(lines[2], /対象外$/);
    assert.match(lines[3], /^合計（送料別）\t\t\t2\t\t200\t/);
});

test('computePricePlan: 同額なら店数が少なくなる組み合わせを選ぶ', () => {
    const entries = [
        entry('A', 1, [offer('店1', 100), offer('店2', 100)]),
        entry('B', 1, [offer('店2', 200), offer('店3', 200)])
    ];
    const plan = computePricePlan(entries);
    assert.equal(plan.plan.total, 300);
    assert.deepEqual(plain(plan.plan.shopsUsed.map(s => s.shop)), ['店2']);
});

test('computePricePlan: 在庫不足とエラーのカード', () => {
    const entries = [
        entry('A', 3, [offer('店1', 100, { stock: 1 })]),
        Object.assign(entry('B', 1, []), { error: 'upstream HTTP 502' })
    ];
    const plan = computePricePlan(entries);
    assert.equal(plan.valid.length, 1);
    assert.equal(plan.split.complete, false);
    assert.equal(plan.verdict.kind, 'warn');
    assert.match(plan.verdict.text, /1\/3 枚/);
    assert.equal(plan.bestShop, null);

    const rows = priceSummaryRows(entries);
    assert.deepEqual(plain(rows.map(r => r.status)), ['partial', 'error']);
});

test('priceTableText: CSV の引用と合計行', () => {
    const entries = [entry('稲妻, 赤', 1, [offer('店"1"', 100, { nameJa: '稲妻', nameEn: 'Lightning Bolt' })])];
    const plan = computePricePlan(entries);
    const csv = priceTableText(priceSummaryRows(entries), plan, ',');
    const lines = csv.split('\n');
    assert.equal(lines.length, 3);
    assert.match(lines[1], /^"稲妻, 赤",稲妻,Lightning Bolt,1,100,100,"店""1""",/);
    assert.match(lines[2], /^合計（送料別）,,,1,,100,1店/);
    const tsv = priceTableText(priceSummaryRows(entries), plan, '\t');
    assert.equal(tsv.split('\n')[1].split('\t')[0], '稲妻, 赤');
});

test('並び替え: 状態の順位と列ごとの比較', () => {
    assert.ok(priceStateRank('NM+') < priceStateRank('NM'));
    assert.ok(priceStateRank('NM') < priceStateRank('NM-'));
    assert.ok(priceStateRank('NM-') < priceStateRank('EX'));
    assert.ok(priceStateRank('') > priceStateRank('PR'));

    const offers = [offer('B', 200, { state: 'EX' }), offer('A', 300, { state: 'NM' }), offer('C', 100, { state: 'NM' })];
    assert.deepEqual(plain(sortPriceOffers(offers, { key: 'price', dir: 1 }).map(o => o.shop)), ['C', 'B', 'A']);
    assert.deepEqual(plain(sortPriceOffers(offers, { key: 'price', dir: -1 }).map(o => o.shop)), ['A', 'B', 'C']);
    // 状態が同じなら価格の安い順
    assert.deepEqual(plain(sortPriceOffers(offers, { key: 'state', dir: 1 }).map(o => o.shop)), ['C', 'A', 'B']);
    assert.deepEqual(plain(sortPriceOffers(offers, { key: 'shop', dir: 1 }).map(o => o.shop)), ['A', 'B', 'C']);
});

test('小物: ショップのトップページ推定と経過時間', () => {
    assert.equal(priceShopHomeFrom('https://www.example-shop.jp/products/detail/123?x=1'), 'https://www.example-shop.jp/');
    assert.equal(priceShopHomeFrom('https://item.rakuten.co.jp/myshop/abc/'), 'https://item.rakuten.co.jp/myshop/');
    assert.equal(priceShopHomeFrom('https://store.shopping.yahoo.co.jp/myshop/abc.html'), 'https://store.shopping.yahoo.co.jp/myshop/');
    assert.equal(priceShopHomeFrom('not a url'), '');

    const now = 10 * 24 * 60 * 60 * 1000;
    assert.equal(priceAgeText(now - 30 * 1000, now), 'たった今');
    assert.equal(priceAgeText(now - 5 * 60 * 1000, now), '5 分前');
    assert.equal(priceAgeText(now - 3 * 60 * 60 * 1000, now), '3 時間前');
    assert.equal(priceAgeText(now - 2 * 24 * 60 * 60 * 1000, now), '2 日前');
});

test('computePricePlan: skipCombo では組み合わせ探索を省き、バラ買いの内訳をそのまま使う', () => {
    const entries = [
        entry('A', 1, [offer('店1', 100), offer('店2', 100)]),
        entry('B', 1, [offer('店2', 200), offer('店3', 200)])
    ];
    const quick = computePricePlan(entries, { skipCombo: true });
    assert.equal(quick.plan.total, 300);
    assert.equal(quick.plan.shopsUsed.length, 2, 'まとめずに最安の店をそのまま使う');
    const full = computePricePlan(entries);
    assert.equal(full.plan.shopsUsed.length, 1);
});

test('isPriceHttpUrl: href に使ってよいのは http(s) だけ', () => {
    const { isPriceHttpUrl } = app('isPriceHttpUrl');
    assert.equal(isPriceHttpUrl('https://shop.example/'), true);
    assert.equal(isPriceHttpUrl('http://shop.example/'), true);
    assert.equal(isPriceHttpUrl('javascript:alert(1)'), false);
    assert.equal(isPriceHttpUrl('null/'), false);
    assert.equal(isPriceHttpUrl(''), false);
});

test('computePricePlan: 取得エラーのカードを在庫不足と混同しない', () => {
    const entries = [
        entry('A', 2, [offer('店1', 100, { stock: 4 }), offer('店2', 150, { stock: 4 })]),
        Object.assign(entry('B', 1, []), { error: 'upstream HTTP 502' })
    ];
    const plan = computePricePlan(entries);
    assert.equal(plan.split.shortage, false);
    assert.equal(plan.split.errors, 1);
    assert.equal(plan.split.complete, false);
    // 取得できたカードだけで見れば店1・店2ともそろう
    assert.deepEqual(plain(plan.shops.map(s => [s.shop, s.complete])), [['店1', true], ['店2', true]]);
    assert.equal(plan.bestShop.shop, '店1');
    assert.equal(plan.verdict.kind, 'warn');
    assert.doesNotMatch(plan.verdict.text, /在庫が足りない/);
    assert.match(plan.verdict.text, /取得できなかった 1 種/);
});

test('priceRunnerUp: 複数の店にまたがる次点は店名をすべて並べる', () => {
    const entries = [entry('A', 4, [offer('最安', 100, { stock: 4 }), offer('B', 110, { stock: 1 }), offer('C', 120, { stock: 3 })])];
    computePricePlan(entries);
    assert.equal(entries[0].runnerUp.shop, 'B・C');
    assert.equal(entries[0].runnerUp.total, 110 + 360);
});
