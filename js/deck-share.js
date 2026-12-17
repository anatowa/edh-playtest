// デッキの共有。
// デッキ名・メインデッキ・候補カードのリストを圧縮して URL の「#deck=...」に入れる。
// 「#」以降はサーバーに送られないので、静的配信（GitHub Pages など）だけで動く。
// 共有 URL で開いたときは「見るだけ」の表示にする: 左の操作欄を隠し、デッキは localStorage に保存しない。
// タグや画像の選択は入れない（URL が長くなるため。受け取った側で自動判定・自動取得される）。
// 長くて貼れないときのために、利用者が選んだ場合だけ短縮サービス（is.gd）で短くする。

const DECK_SHARE_PARAM = 'deck';
const DECK_SHARE_VERSION = 1;
const DECK_SHARE_MAX_CODE = 20000;        // 受け取る符号の長さの上限（文字数）
const DECK_SHARE_MAX_BYTES = 200 * 1024;  // 展開後の大きさの上限（細工された URL で固まらないように）
// メインデッキと候補を合わせた行数の上限。開いただけでカード情報を自動取得するので、
// 細工された URL で Scryfall に大量の問い合わせを出させないようにする（統率者戦は 100 枚）
const DECK_SHARE_MAX_LINES = 300;
// 枚数の合計の上限（「99 島」のような行を並べて、開いた人の画面を固まらせないように）
const DECK_SHARE_MAX_CARDS = 600;
const DECK_SHARE_SHORTEN_TIMEOUT_MS = 15000;
// 公開ページの URL。手元（localhost など）で開いているときは、共有 URL をこちらに向ける
// （手元の URL は他の人が開けず、短縮サービスにも断られるため）
const DECK_SHARE_PUBLIC_URL = 'https://anatowa.github.io/edh-playtest/';
// 短縮サービス。鍵なしで、ブラウザから直接呼べる（CORS を許可している）ものを使う
const DECK_SHARE_SHORTENER = 'https://is.gd/create.php';
const DECK_SHARE_SHORT_URL_RE = /^https:\/\/is\.gd\/[A-Za-z0-9_-]+$/;

function deckShareToBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function deckShareFromBase64Url(code) {
    const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}

// 圧縮・展開の流れを通し、結果を1つのバイト列にまとめる。limit を超えたら打ち切る
async function deckSharePipe(bytes, transform, limit) {
    const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (limit && size > limit) {
            await reader.cancel();
            throw new Error('共有データが大きすぎます');
        }
        chunks.push(value);
    }
    const out = new Uint8Array(size);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
}

// メインデッキと候補の、空行を除いた行数
function countDeckShareLines(list, candidate) {
    return (String(list || '') + '\n' + String(candidate || '')).split(/\r?\n/).filter(l => l.trim()).length;
}

// メインデッキと候補の、枚数の合計（行頭の数字。無ければ 1 枚）
function countDeckShareCards(list, candidate) {
    return (String(list || '') + '\n' + String(candidate || '')).split(/\r?\n/).filter(l => l.trim())
        .reduce((n, l) => n + Math.max(1, Number((l.trim().match(/^(\d+)\s/) || [])[1]) || 1), 0);
}

// 共有できる大きさか（行数と枚数の上限以内か）
function isDeckShareSizeOk(list, candidate) {
    return countDeckShareLines(list, candidate) <= DECK_SHARE_MAX_LINES && countDeckShareCards(list, candidate) <= DECK_SHARE_MAX_CARDS;
}

// deck: { name, list, candidate } → URL に入れる符号
async function encodeDeckShare(deck) {
    const json = JSON.stringify({
        v: DECK_SHARE_VERSION,
        n: String(deck.name || ''),
        d: String(deck.list || ''),
        c: String(deck.candidate || '')
    });
    const packed = await deckSharePipe(new TextEncoder().encode(json), new CompressionStream('deflate-raw'));
    return deckShareToBase64Url(packed);
}

// 符号 → { name, list, candidate }。壊れている・対応していない場合は例外を投げる
async function decodeDeckShare(code) {
    if (typeof code !== 'string' || !code || code.length > DECK_SHARE_MAX_CODE || !/^[A-Za-z0-9_-]+$/.test(code)) {
        throw new Error('共有 URL が壊れています');
    }
    let obj;
    try {
        const raw = await deckSharePipe(deckShareFromBase64Url(code), new DecompressionStream('deflate-raw'), DECK_SHARE_MAX_BYTES);
        obj = JSON.parse(new TextDecoder().decode(raw));
    } catch (e) {
        if (e && e.message === '共有データが大きすぎます') throw e;
        throw new Error('共有 URL が壊れています');
    }
    if (!obj || typeof obj !== 'object' || typeof obj.d !== 'string') throw new Error('共有 URL が壊れています');
    if (obj.v !== DECK_SHARE_VERSION) throw new Error('この共有 URL は新しい形式のため読み込めません');
    const list = obj.d.trim();
    if (!list) throw new Error('共有 URL にデッキリストがありません');
    const candidate = typeof obj.c === 'string' ? obj.c.trim() : '';
    if (!isDeckShareSizeOk(list, candidate)) throw new Error('共有データが大きすぎます');
    return {
        name: (typeof obj.n === 'string' ? obj.n.trim() : '').slice(0, 100) || '共有デッキ',
        list,
        candidate
    };
}

// 今のページの URL（「#」以降を除く）に符号を付ける
function buildDeckShareUrl(pageUrl, code) {
    return String(pageUrl).split('#')[0] + '#' + DECK_SHARE_PARAM + '=' + code;
}

// location.hash から符号を取り出す。無ければ空文字
function readDeckShareCode(hash) {
    const m = String(hash || '').match(new RegExp('^#' + DECK_SHARE_PARAM + '=([^&]+)'));
    return m ? m[1] : '';
}

// 手元でしか開けない URL か（file: や localhost）
function isDeckShareLocalUrl(pageUrl) {
    try {
        const u = new URL(pageUrl);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
        const h = u.hostname;
        return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
    } catch (e) {
        return true;
    }
}

// 共有 URL の土台にするページの URL。手元で開いているときは公開ページにする
function deckSharePageUrl(pageUrl) {
    return isDeckShareLocalUrl(pageUrl) ? DECK_SHARE_PUBLIC_URL : pageUrl;
}

// 短縮サービスの応答から短縮 URL を取り出す。失敗の応答や想定外の形なら例外を投げる
function parseDeckShareShortenResponse(json) {
    const short = json && typeof json.shorturl === 'string' ? json.shorturl : '';
    if (DECK_SHARE_SHORT_URL_RE.test(short)) return short;
    throw new Error((json && typeof json.errormessage === 'string' && json.errormessage) || '短縮 URL を作れませんでした');
}

// 共有 URL を短縮サービスに送り、短縮 URL を返す
async function shortenDeckShareUrl(url) {
    // 応答が無いまま待ち続けないよう、時間切れを付ける
    const res = await fetch(DECK_SHARE_SHORTENER + '?format=json&url=' + encodeURIComponent(url), { signal: AbortSignal.timeout(DECK_SHARE_SHORTEN_TIMEOUT_MS) });
    return parseDeckShareShortenResponse(await res.json());
}

// ---------- 画面の操作 ----------

// クリップボードに入れる。入れられなかったとき（権限が無いなど）は、手でコピーできるよう小窓に出す
async function copyDeckShareText(text, doneMessage, title, toastType) {
    try {
        await navigator.clipboard.writeText(text);
        showToast(doneMessage, toastType);
    } catch (e) {
        await uiPrompt(title || '共有 URL', '自動でコピーできませんでした。下の内容をコピーしてください。', text);
    }
}

// 選択中のデッキの共有 URL を作り、クリップボードに入れる。利用者が選べば短縮する
async function copyDeckShareUrl() {
    saveDecksToStorage();
    const deck = currentDeckId && decksData[currentDeckId];
    if (!deck || !String(deck.list || '').trim()) { showToast('共有するデッキリストがありません', 'warn'); return; }
    if (typeof CompressionStream === 'undefined') { showToast('このブラウザでは共有 URL を作れません', 'warn'); return; }
    // 上限を超えるデッキは、作っても相手が開けない
    if (!isDeckShareSizeOk(deck.list, deck.candidate)) {
        showToast('デッキが大きすぎて共有できません（メインと候補を合わせて ' + DECK_SHARE_MAX_LINES + ' 行・' + DECK_SHARE_MAX_CARDS + ' 枚まで）', 'warn');
        return;
    }

    let url;
    try {
        url = buildDeckShareUrl(deckSharePageUrl(location.href), await encodeDeckShare({ name: deck.name, list: deck.list, candidate: deck.candidate }));
    } catch (e) {
        console.warn('共有 URL の作成に失敗:', e);
        showToast('共有 URL を作れませんでした', 'warn');
        return;
    }
    const longMessage = '共有 URL をコピーしました（' + url.length + ' 文字）';

    // 外部のサービスに送るので、必ず利用者に選んでもらう
    const shorten = await openDialog({
        title: '共有 URL',
        message: '共有 URL は ' + url.length + ' 文字です。短縮サービス（is.gd）で短くしますか？\n'
            + '短縮すると、デッキ名とリストを含む URL が is.gd に送られます。\n'
            // is.gd の説明（FAQ・API リファレンス）による: 短縮 URL は恒久的で、作った本人も削除・変更できない
            + '短縮 URL に有効期限はなく、ずっと使えます（is.gd の規約に反すると止められることがあります）。一度作ると削除や変更はできません。'
            + (isDeckShareLocalUrl(location.href) ? '\n※ 手元（このPC）で開いているので、共有 URL は公開ページ（' + DECK_SHARE_PUBLIC_URL + '）のものにしています。' : ''),
        okLabel: '短縮してコピー',
        cancelLabel: 'そのままコピー'
    });
    // Esc や枠外クリックで閉じたときは、何もコピーしない
    if (shorten === null) return;
    if (!shorten) { await copyDeckShareText(url, longMessage); return; }

    try {
        showToast('短縮しています…');
        const short = await shortenDeckShareUrl(url);
        await copyDeckShareText(short, '短縮した共有 URL をコピーしました（' + short + '）');
    } catch (e) {
        console.warn('共有 URL の短縮に失敗:', e);
        // 通知は1つにまとめる（続けて出すと、短縮できなかったことが上書きされて見えない）
        await copyDeckShareText(url, '短縮できなかったので、長い URL のままコピーしました（' + url.length + ' 文字）', null, 'warn');
    }
}

const SHARED_DECK_ID = 'deck_shared_view';

// URL に共有デッキが付いていたら、見るだけの表示で開く。開けたら true。
// 自分のデッキ一覧には足さず、localStorage にも保存しない（persistDecksData が止める）。
async function openSharedDeckFromUrl() {
    const code = readDeckShareCode(location.hash);
    if (!code) return false;
    let shared;
    try {
        if (typeof DecompressionStream === 'undefined') throw new Error('このブラウザでは共有 URL を読み込めません');
        // 保存を止める仕組みが無い古いファイルがブラウザに残っているときは開かない（共有デッキが保存されてしまうため）
        if (typeof persistDecksData !== 'function') throw new Error('ページが古いままです。再読み込みしてからもう一度開いてください');
        shared = await decodeDeckShare(code);
    } catch (e) {
        // 開けない共有 URL は外して、ふだんの画面に戻す
        history.replaceState(null, '', location.pathname + location.search);
        showToast(e.message, 'warn');
        return false;
    }

    sharedDeckViewActive = true;
    resetLoadedDeckState();
    decksData[SHARED_DECK_ID] = { name: shared.name, list: shared.list, candidate: shared.candidate };
    currentDeckId = SHARED_DECK_ID;
    loadCurrentDeckIntoTextarea();

    document.body.classList.add('shared-view');
    updateDeckCompareButton();
    const bar = document.getElementById('sharedDeckBar');
    if (bar) bar.style.display = '';
    const nameEl = document.getElementById('sharedDeckName');
    if (nameEl) nameEl.textContent = shared.name;

    switchTab('builder');
    loadDeckData({ silent: true });
    return true;
}

// 共有表示中のデッキリスト（メインデッキ）をクリップボードに入れる
async function copySharedDeckList() {
    const deck = decksData[SHARED_DECK_ID];
    if (!deck) return;
    await copyDeckShareText(deck.list, 'デッキリストをコピーしました', 'デッキリスト');
}

// 共有表示をやめて、自分のデッキの画面に戻る（URL から共有デッキを外して読み込み直す）
function closeSharedDeckView() {
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
}
