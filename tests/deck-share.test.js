// デッキ共有 URL の符号化と復元のテスト。
const test = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('./helpers/load-app.js');

const app = loadApp(['core', 'deck-share'])(
    'encodeDeckShare', 'decodeDeckShare', 'buildDeckShareUrl', 'readDeckShareCode',
    'deckShareToBase64Url', 'deckSharePipe', 'isDeckShareLocalUrl', 'parseDeckShareShortenResponse', 'deckSharePageUrl', 'countDeckShareLines', 'countDeckShareCards'
);

const pick = (d) => ({ name: d.name, list: d.list, candidate: d.candidate });

test('デッキを符号にして元に戻せる（日本語・記号・候補つき）', async () => {
    const deck = {
        name: 'ヤ・シュトラ #1 & "テスト"',
        list: '1 魔女、ヤ・シュトラ・ルル\n1 太陽の指輪\n8 島\n1 Fire // Ice\n1 召喚：蛮神善王モグル・モグXII世',
        candidate: '1 思考の器'
    };
    const code = await app.encodeDeckShare(deck);
    assert.match(code, /^[A-Za-z0-9_-]+$/);
    assert.deepStrictEqual(pick(await app.decodeDeckShare(code)), deck);
});

test('100 枚の日本語デッキでも URL は 2000 文字に収まる', async () => {
    const names = ['太陽の指輪', '秘儀の印鑑', '魔女、ヤ・シュトラ・ルル', '時空を渡りし者、グ・ラハ・ティア', '致命的なはしゃぎ回り', '統率の塔', '風変わりな果樹園', '召喚：蛮神善王モグル・モグXII世'];
    const list = Array.from({ length: 94 }, (_, i) => '1 ' + names[i % names.length] + String.fromCharCode(0x3041 + i)).join('\n');
    const code = await app.encodeDeckShare({ name: 'テスト', list, candidate: '' });
    const url = app.buildDeckShareUrl('https://example.github.io/edh-playtest/', code);
    assert.ok(url.length < 2000, 'URL は ' + url.length + ' 文字');
    assert.strictEqual((await app.decodeDeckShare(code)).list, list);
});

test('URL の組み立てと取り出し', () => {
    assert.strictEqual(app.buildDeckShareUrl('http://x/index.html?a=1#deck=old', 'abc'), 'http://x/index.html?a=1#deck=abc');
    assert.strictEqual(app.readDeckShareCode('#deck=abc_-1'), 'abc_-1');
    assert.strictEqual(app.readDeckShareCode('#other=1'), '');
    assert.strictEqual(app.readDeckShareCode(''), '');
});

test('名前や候補が無くても読める。前後の空白は落とす', async () => {
    const packed = await app.deckSharePipe(new TextEncoder().encode(JSON.stringify({ v: 1, d: '\n1 島\n' })), new CompressionStream('deflate-raw'));
    assert.deepStrictEqual(pick(await app.decodeDeckShare(app.deckShareToBase64Url(packed))), { name: '共有デッキ', list: '1 島', candidate: '' });
});

test('壊れた符号・空のリスト・未対応の版は読み込まない', async () => {
    const pack = async (obj) => app.deckShareToBase64Url(await app.deckSharePipe(new TextEncoder().encode(JSON.stringify(obj)), new CompressionStream('deflate-raw')));
    const good = await app.encodeDeckShare({ name: 'a', list: '1 島', candidate: '' });
    await assert.rejects(app.decodeDeckShare(''), /壊れています/);
    await assert.rejects(app.decodeDeckShare('!!!'), /壊れています/);
    await assert.rejects(app.decodeDeckShare('AAAA'), /壊れています/);
    await assert.rejects(app.decodeDeckShare(good.slice(0, -4)), /壊れています/);
    await assert.rejects(app.decodeDeckShare('a'.repeat(20001)), /壊れています/);
    await assert.rejects(app.decodeDeckShare(await pack({ v: 1, d: '   ' })), /デッキリストがありません/);
    await assert.rejects(app.decodeDeckShare(await pack({ v: 1, d: 5 })), /壊れています/);
    await assert.rejects(app.decodeDeckShare(await pack([1, 2])), /壊れています/);
    await assert.rejects(app.decodeDeckShare(await pack({ v: 2, d: '1 島' })), /新しい形式/);
});

test('展開すると巨大になる符号は途中で打ち切る', async () => {
    const pack = async (obj) => app.deckShareToBase64Url(await app.deckSharePipe(new TextEncoder().encode(JSON.stringify(obj)), new CompressionStream('deflate-raw')));
    const bomb = await pack({ v: 1, d: 'a'.repeat(5 * 1024 * 1024) });
    assert.ok(bomb.length < 20000, '符号は ' + bomb.length + ' 文字');
    await assert.rejects(app.decodeDeckShare(bomb), /大きすぎます/);
});

test('手元でしか開けない URL を見分ける', () => {
    for (const u of ['http://127.0.0.1:8765/index.html', 'http://localhost/', 'http://app.localhost:3000/', 'http://[::1]:8765/', 'file:///Users/x/index.html', 'こわれた URL']) {
        assert.strictEqual(app.isDeckShareLocalUrl(u), true, u);
    }
    for (const u of ['https://example.github.io/edh-playtest/', 'http://example.com/index.html#deck=abc']) {
        assert.strictEqual(app.isDeckShareLocalUrl(u), false, u);
    }
});

test('短縮サービスの応答は、想定した形の短縮 URL だけを受け取る', () => {
    assert.strictEqual(app.parseDeckShareShortenResponse({ shorturl: 'https://is.gd/AbC_12' }), 'https://is.gd/AbC_12');
    assert.throws(() => app.parseDeckShareShortenResponse({ errorcode: 1, errormessage: 'Please specify a URL to shorten.' }), /Please specify/);
    assert.throws(() => app.parseDeckShareShortenResponse({ shorturl: 'https://evil.example/x' }), /作れませんでした/);
    assert.throws(() => app.parseDeckShareShortenResponse({ shorturl: 'javascript:alert(1)' }), /作れませんでした/);
    assert.throws(() => app.parseDeckShareShortenResponse(null), /作れませんでした/);
});

test('手元で開いているときの共有 URL は公開ページに向ける', () => {
    assert.strictEqual(app.deckSharePageUrl('http://127.0.0.1:8765/index.html'), 'https://anatowa.github.io/edh-playtest/');
    assert.strictEqual(app.deckSharePageUrl('file:///Users/x/index.html'), 'https://anatowa.github.io/edh-playtest/');
    assert.strictEqual(app.deckSharePageUrl('https://example.github.io/edh-playtest/'), 'https://example.github.io/edh-playtest/');
});

test('行数が上限を超える共有デッキは開かない（開いただけで大量の問い合わせを出させない）', async () => {
    const lines = (n) => Array.from({ length: n }, (_, i) => '1 Card ' + i).join('\n');
    assert.strictEqual(app.countDeckShareLines('1 a\n\n 1 b \r\n', '1 c\n'), 3);
    const ok = await app.encodeDeckShare({ name: 'a', list: lines(200), candidate: lines(100) });
    assert.strictEqual((await app.decodeDeckShare(ok)).list.split('\n').length, 200);
    await assert.rejects(app.decodeDeckShare(await app.encodeDeckShare({ name: 'a', list: lines(301), candidate: '' })), /大きすぎます/);
    await assert.rejects(app.decodeDeckShare(await app.encodeDeckShare({ name: 'a', list: lines(200), candidate: lines(101) })), /大きすぎます/);
    // 行数は少なくても、枚数の合計が多すぎるものは開かない
    assert.strictEqual(app.countDeckShareCards('99 島\n1 沼\n平地', '2 森'), 103);
    await assert.rejects(app.decodeDeckShare(await app.encodeDeckShare({ name: 'a', list: Array.from({ length: 10 }, (_, i) => '99 Card ' + i).join('\n'), candidate: '' })), /大きすぎます/);
});
