// server.js: WONDER の結果ページの解析と、問い合わせ URL の組み立てのテスト
// （require しても listen はしない。実際の WONDER には接続しない）
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseResultPage, parseFailure, buildUpstreamUrl, parseSearchQuery, decodeEntities } = require('../server.js');

// WONDER のショップ価格サーチ（mode=shop）1 行分の HTML を組み立てる
function row(cls, o) {
    return `<tr class="${cls}">
        <td><span class="shopname"><a href="${o.shopUrl}">${o.shop}</a></span><br>
            <span class="cardname"><a href="${o.cardUrl}">${o.card}</a></span></td>
        <td class="price">${o.price}</td>
        <td>${o.set}</td>
        <td>${o.lang}</td>
        <td>${o.stock}</td>
        <td>${o.icons}</td>
        <td>${o.state}</td>
        <td><a href="${o.buyUrl}" target="_blank">売り場</a></td>
        <td>${o.updated}</td>
        <td>${o.checked}</td>
    </tr>`;
}

const page = `<html><body>
<h1>1,234件のデータがヒットしました</h1>
<table>
${row('col1', {
    shop: 'テスト&amp;ショップ', shopUrl: 'https://wonder.wisdom-guild.net/shop/12/', cardUrl: 'https://wonder.wisdom-guild.net/card/x/',
    card: '稲妻/Lightning Bolt', price: '&yen;1,200', set: 'M11', lang: 'JPN', stock: '3枚',
    icons: '<img src="foil.png" title="FOIL"><img src="sp.png" title="限定仕様">', state: 'NM-',
    buyUrl: 'https://link.cloud-strix.com/r/abc', updated: '2026/12/01', checked: '2026/12/04 10:00'
})}
${row('col2', {
    shop: '別の店', shopUrl: 'https://wonder.wisdom-guild.net/shop/7/', cardUrl: '',
    card: 'Lightning Bolt', price: '-', set: 'LEB', lang: 'ENG', stock: '在庫なし',
    icons: '<img src="pl.png" title="プレイド">', state: '',
    buyUrl: '', updated: '', checked: ''
})}
<tr class="other"><td>見出し行は読まない</td></tr>
</table></body></html>`;

test('parseResultPage: ヒット件数と出品の各項目', () => {
    const r = parseResultPage(page);
    assert.equal(r.total, 1234);
    assert.equal(r.rows.length, 2);

    const a = r.rows[0];
    assert.equal(a.shop, 'テスト&ショップ');
    assert.equal(a.shopId, '12');
    assert.equal(a.nameJa, '稲妻');
    assert.equal(a.nameEn, 'Lightning Bolt');
    assert.equal(a.price, 1200);
    assert.equal(a.set, 'M11');
    assert.equal(a.lang, 'JPN');
    assert.equal(a.stock, 3);
    assert.equal(a.foil, true);
    assert.equal(a.special, true);
    assert.equal(a.played, false);
    assert.equal(a.state, 'NM-');
    assert.equal(a.buyUrl, 'https://link.cloud-strix.com/r/abc');
    assert.equal(a.checkedAt, '2026/12/04 10:00');

    const b = r.rows[1];
    assert.equal(b.nameJa, '');
    assert.equal(b.nameEn, 'Lightning Bolt');
    assert.equal(b.price, null, '価格が無い出品は null');
    assert.equal(b.stock, 0);
    assert.equal(b.stockText, '在庫なし');
    assert.equal(b.played, true);
    assert.equal(b.buyUrl, '');
});

test('parseResultPage: 該当なしのページ', () => {
    const r = parseResultPage('<html><body><p>データがありません</p></body></html>');
    assert.equal(r.total, 0);
    assert.deepEqual(r.rows, []);
});

test('parseFailure: 件数があるのに出品を取り出せなければ解析失敗、それ以外は問題なし', () => {
    assert.equal(parseFailure(parseResultPage(page), 1), '', '読めたページは問題なし');
    assert.equal(parseFailure({ total: 0, rows: [] }, 1), '', '該当なしは失敗ではない');
    const broken = parseFailure(parseResultPage('<html><body><h1>57件のデータがヒットしました</h1><table><tr class="x"><td>構造が変わった</td></tr></table></body></html>'), 1);
    assert.match(broken, /読めませんでした/);
    assert.match(broken, /57 件/);
    assert.match(parseFailure({ total: 300, rows: [] }, 3), /3 ページ目/);
});

test('decodeEntities: 数値参照と名前付き参照', () => {
    assert.equal(decodeEntities('&#65;&#x42;&quot;&#039;&lt;&gt;&nbsp;&amp;'), 'AB"\'<> &');
});

test('buildUpstreamUrl: 条件をクエリに反映する', () => {
    const q = { card: '稲妻', langs: ['JPN', 'ENG'], stateGt: 'NM', stateLt: '', stateEx: true, stockOnly: true };
    const u = new URL(buildUpstreamUrl(q, 2));
    assert.equal(u.origin + u.pathname, 'https://wonder.wisdom-guild.net/search.php');
    assert.equal(u.searchParams.get('mode'), 'shop');
    assert.equal(u.searchParams.get('card'), '稲妻');
    assert.deepEqual(u.searchParams.getAll('lang[]'), ['JPN', 'ENG']);
    assert.equal(u.searchParams.get('state_gt'), 'NM');
    assert.equal(u.searchParams.has('state_lt'), false);
    assert.equal(u.searchParams.get('state_ex'), '1');
    assert.equal(u.searchParams.get('stock_gt'), '1');
    assert.equal(u.searchParams.get('sort'), 'price');
    assert.equal(u.searchParams.get('limit'), '100');
    assert.equal(u.searchParams.get('page'), '2');

    const loose = new URL(buildUpstreamUrl({ card: 'x', langs: [], stateGt: '', stateLt: '', stateEx: false, stockOnly: false }, 1));
    assert.equal(loose.searchParams.has('stock_gt'), false);
    assert.equal(loose.searchParams.has('lang[]'), false);
});

test('parseSearchQuery: 不正な値は捨てる', () => {
    const q = parseSearchQuery(new URLSearchParams('card=%20Bolt%20&lang=JPN,XXX,ENG&state_gt=NM&state_lt=ZZ&state_ex=1&stock_only=0'));
    assert.equal(q.card, 'Bolt');
    assert.deepEqual(q.langs, ['JPN', 'ENG']);
    assert.equal(q.stateGt, 'NM');
    assert.equal(q.stateLt, '');
    assert.equal(q.stateEx, true);
    assert.equal(q.stockOnly, false);
    // stock_only を省くと在庫ありのみ
    assert.equal(parseSearchQuery(new URLSearchParams('card=x')).stockOnly, true);
});

// 壊れたリクエストでサーバーが落ちないこと（一時的なポートで実際に listen する）
const http = require('node:http');
const { createServer } = require('../server.js');

function request(port, pathname, opts) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: pathname, method: (opts && opts.method) || 'GET', headers: (opts && opts.headers) || {} }, res => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', c => { body += c; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        });
        req.on('error', reject);
        if (opts && opts.body) req.write(opts.body);
        req.end();
    });
}

test('壊れた URL やボディでも 4xx を返して動き続ける', async () => {
    const server = createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
        assert.equal((await request(port, '/%')).status, 400, '壊れたパーセントエンコード');
        assert.equal((await request(port, '/.git/HEAD')).status, 403, '隠しファイル');
        assert.equal((await request(port, '/api/resolve', { method: 'POST', body: '{bad json' })).status, 400);
        assert.equal((await request(port, '/api/resolve', { method: 'POST', body: '{"urls":"x"}' })).status, 400);
        assert.equal((await request(port, '/api/search')).status, 400, 'card なし');
        // 上のリクエストのあとも普通に配信できる
        const ok = await request(port, '/package.json');
        assert.equal(ok.status, 200);
        assert.equal(JSON.parse(ok.body).name, 'edh-playtest');
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('httpUrlOnly: href に使う URL は http(s) だけ', () => {
    const { httpUrlOnly } = require('../server.js');
    assert.equal(httpUrlOnly('https://shop.example/item/1'), 'https://shop.example/item/1');
    assert.equal(httpUrlOnly('http://shop.example/'), 'http://shop.example/');
    assert.equal(httpUrlOnly('javascript:alert(1)'), '');
    assert.equal(httpUrlOnly('data:text/html,x'), '');
    assert.equal(httpUrlOnly('/relative/path'), '');
    assert.equal(httpUrlOnly(''), '');
});

test('parseResultPage: http(s) 以外のリンクは捨てる', () => {
    const html = '<table>' + row('col1', {
        shop: '店', shopUrl: 'javascript:alert(1)', cardUrl: 'data:text/html,x',
        card: '稲妻/Lightning Bolt', price: '100', set: 'M11', lang: 'JPN', stock: '1枚',
        icons: '', state: 'NM', buyUrl: 'javascript:alert(2)', updated: '', checked: ''
    }) + '</table>';
    const r = parseResultPage(html).rows[0];
    assert.equal(r.shopUrl, '');
    assert.equal(r.cardUrl, '');
    assert.equal(r.buyUrl, '');
    assert.equal(r.price, 100, '他の項目は読める');
});

test('parseResultPage: 分割カードの「//」は日本語名/英語名の区切りにしない', () => {
    const make = (card) => '<table>' + row('col1', {
        shop: '店', shopUrl: 'https://wonder.wisdom-guild.net/shop/1/', cardUrl: '',
        card, price: '100', set: 'APC', lang: 'ENG', stock: '1枚', icons: '', state: 'NM', buyUrl: '', updated: '', checked: ''
    }) + '</table>';
    const both = parseResultPage(make('火+氷/Fire // Ice')).rows[0];
    assert.equal(both.nameJa, '火+氷');
    assert.equal(both.nameEn, 'Fire // Ice');
    const enOnly = parseResultPage(make('Fire // Ice')).rows[0];
    assert.equal(enOnly.nameJa, '');
    assert.equal(enOnly.nameEn, 'Fire // Ice');
});
