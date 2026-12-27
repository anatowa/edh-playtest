// カード1枚分のデータの扱い。
// Scryfall の応答をアプリ内の形（createSafeCardObject）へ変換し、キャッシュ・役割やマナ源の推定・タイプ判定を行う。
// 画面（DOM）には触らない。

const CARD_CACHE_KEY = 'edh_card_data_cache_v1';

// 基本土地の名前。カード情報が未取得でも土地として扱うために使う
const BASIC_LAND_NAMES = ['平地', '島', '沼', '山', '森', 'Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];

// 一度読んだキャッシュは覚えておく。カード1枚ごとに localStorage を読んで解釈し直すと、
// デッキの読み込みが枚数ぶん遅くなるため。別のタブが書き換えたら dropCardCacheMemo で捨てる（main.js）
let cardCacheMemo = null;
// デッキの読み込み中など、まとめて書くあいだは書き込みを最後の1回にする
let cardCacheBatchDepth = 0;
let cardCacheDirty = false;

function getCardCache() {
    if (cardCacheMemo) return cardCacheMemo;
    let parsed = null;
    try {
        const saved = localStorage.getItem(CARD_CACHE_KEY);
        parsed = saved ? JSON.parse(saved) : null;
    } catch (e) {
        parsed = null;
    }
    cardCacheMemo = parsed && typeof parsed === 'object' ? parsed : {};
    return cardCacheMemo;
}

function writeCardCache() {
    cardCacheDirty = false;
    try {
        localStorage.setItem(CARD_CACHE_KEY, JSON.stringify(cardCacheMemo || {}));
    } catch (e) {}
}

function saveCardCache(cache) {
    cardCacheMemo = cache;
    if (cardCacheBatchDepth > 0) { cardCacheDirty = true; return; }
    writeCardCache();
}

// fn の中で何度 saveCardCache を呼んでも、localStorage へ書くのは終わりの1回にする
function withCardCacheBatch(fn) {
    cardCacheBatchDepth++;
    try {
        return fn();
    } finally {
        cardCacheBatchDepth--;
        if (cardCacheBatchDepth === 0 && cardCacheDirty) writeCardCache();
    }
}

function dropCardCacheMemo() {
    cardCacheMemo = null;
}

async function clearCardCache() {
    const ok = await uiConfirm('カードキャッシュの消去', '保存されているカードデータのキャッシュを消去します。\n（デッキごとに設定した画像・タグは残ります）', '消去する', true);
    if (!ok) return;
    localStorage.removeItem(CARD_CACHE_KEY);
    dropCardCacheMemo();
    showToast("カードデータのキャッシュをクリアしました！");
    loadDeckData({ silent: true });
}

function extractFacesFromScryfall(cardData) {
    if (!cardData || typeof cardData !== 'object') {
        return { frontImageUrl: '', backFace: null };
    }
    if (Array.isArray(cardData.card_faces) && cardData.card_faces.length >= 2) {
        const f0 = cardData.card_faces[0] || {};
        const f1 = cardData.card_faces[1] || {};
        const frontImg = (f0.image_uris && (f0.image_uris.normal || f0.image_uris.small)) ||
                         (cardData.image_uris && (cardData.image_uris.normal || cardData.image_uris.small)) || '';
        const backImg = (f1.image_uris && (f1.image_uris.normal || f1.image_uris.small)) || '';
        const backName = f1.printed_name || f1.name || '';
        if (backImg || backName) {
            return {
                frontImageUrl: frontImg,
                backFace: {
                    name: backName || '裏面',
                    imageUrl: backImg,
                    typeLine: f1.type_line || ''
                }
            };
        }
        return { frontImageUrl: frontImg, backFace: null };
    }

    const singleImg = (cardData.image_uris && (cardData.image_uris.normal || cardData.image_uris.small)) ||
                      (cardData.card_faces && cardData.card_faces[0] && cardData.card_faces[0].image_uris && (cardData.card_faces[0].image_uris.normal || cardData.card_faces[0].image_uris.small)) || '';
    return { frontImageUrl: singleImg, backFace: null };
}

function createSafeCardObject(rawCard, defaultName = "不明なカード") {
    if (!rawCard || typeof rawCard !== 'object') {
        rawCard = { name: defaultName };
    }
    let backFace = null;
    if (rawCard.backFace && typeof rawCard.backFace === 'object' && (rawCard.backFace.imageUrl || rawCard.backFace.name)) {
        backFace = {
            name: rawCard.backFace.name || '裏面',
            imageUrl: rawCard.backFace.imageUrl || '',
            typeLine: rawCard.backFace.typeLine || ''
        };
    }

    let card = {
        uid: rawCard.uid || ('card_' + Math.random().toString(36).substr(2, 9)),
        name: rawCard.name || defaultName,
        imageUrl: rawCard.imageUrl || '',
        backFace: backFace,
        isFlipped: !!rawCard.isFlipped,
        typeLine: rawCard.typeLine || 'Other',
        oracleText: rawCard.oracleText || '',
        manaCost: rawCard.manaCost || '',
        cmc: typeof rawCard.cmc === 'number' ? rawCard.cmc : 0,
        isLand: !!rawCard.isLand,
        isCommander: !!rawCard.isCommander,
        isToken: !!rawCard.isToken,
        counters: typeof rawCard.counters === 'number' ? Math.max(0, rawCard.counters) : 0,
        attachedToUid: rawCard.attachedToUid ? String(rawCard.attachedToUid) : null,
        tapped: !!rawCard.tapped,
        // Scryfall の「出せるマナの色」。null は未取得
        producedMana: Array.isArray(rawCard.producedMana) ? [...rawCard.producedMana] : null,
        // Scryfall の統率者戦での扱い（'legal' / 'banned' / 'not_legal' など）。空文字は未取得
        commanderLegality: typeof rawCard.commanderLegality === 'string' ? rawCard.commanderLegality : '',
        roles: null,
        manaSources: []
    };

    if (Array.isArray(rawCard.roles) && rawCard.roles.length > 0) {
        card.roles = [...rawCard.roles];
    } else {
        card.roles = inferDefaultRoles(card);
    }

    if (!card.roles || !Array.isArray(card.roles) || card.roles.length === 0) {
        card.roles = ['synergy'];
    }

    if (Array.isArray(rawCard.manaSources)) {
        card.manaSources = [...rawCard.manaSources];
    } else if (card.producedMana) {
        card.manaSources = manaSourcesFromProduced(card.producedMana);
    } else if (!card.isLand && !card.isToken) {
        card.manaSources = inferDefaultManaSources(card);
    } else {
        card.manaSources = [];
    }
    return card;
}

// Scryfall の produced_mana（例: ["W","U"]）をマナソースのタグに変換する
function manaSourcesFromProduced(produced) {
    const map = { W: 'source_w', U: 'source_u', B: 'source_b', R: 'source_r', G: 'source_g' };
    const sources = [];
    (produced || []).forEach(sym => {
        const key = map[String(sym).toUpperCase()];
        if (key && !sources.includes(key)) sources.push(key);
    });
    return sources;
}

// マナソースのタグが自動推定のまま（手で変更されていない）かどうか
function hasDefaultManaSources(c) {
    if (!c || typeof c !== 'object') return true;
    const current = Array.isArray(c.manaSources) ? c.manaSources : [];
    const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
    if (Array.isArray(c.producedMana) && sameSet(current, manaSourcesFromProduced(c.producedMana))) return true;
    return sameSet(current, c.isLand ? [] : inferDefaultManaSources(c));
}

function getDisplayCardFace(safeCard) {
    if (safeCard && safeCard.isFlipped && safeCard.backFace) {
        return {
            name: safeCard.backFace.name || safeCard.name,
            imageUrl: safeCard.backFace.imageUrl || safeCard.imageUrl
        };
    }
    return {
        name: safeCard ? safeCard.name : '',
        imageUrl: safeCard ? safeCard.imageUrl : ''
    };
}

// 手札から戦場に出すとき、土地の段に置くかどうか。
// 裏返してある両面カードは裏面のタイプで決める（裏面だけが土地のカードを、土地として出せるように）
function entersAsLand(safeCard) {
    if (!safeCard) return false;
    const backType = safeCard.isFlipped && safeCard.backFace ? String(safeCard.backFace.typeLine || '') : '';
    if (backType) return backType.toLowerCase().includes('land');
    return !!safeCard.isLand;
}

// タイプやマナコストなどのカード情報を取得済みかどうか（名前だけの仮データは false）
function hasCardData(c) {
    return !!(c && c.typeLine && c.typeLine !== 'Other');
}

function sanitizeSearchKeyword(raw) {
    return String(raw || '')
        .replace(/（[^）]*）/g, '')
        .replace(/\([^)]*\)/g, '')
        .replace(/[：:＝=‐-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function inferDefaultRoles(card) {
    if (!card) return ['synergy'];
    const t = (card.typeLine || '').toLowerCase();
    const n = (card.name || '').toLowerCase();
    const text = (card.oracleText || '').toLowerCase();
    const isLandCard = t.includes('land');
    let roles = [];

    if (isLandCard) roles.push('land');

    // 全体除去: 「すべて破壊/追放」「各クリーチャーにダメージ」「全体マイナス修整」「すべて手札に戻す」
    const isBoardWipe = /(destroy|exile) (all|each) /.test(text) ||
        /damage to each (other )?creature/.test(text) ||
        /(all|each) (other )?creatures? gets? [-−]/.test(text) ||
        /return all (creatures|nonland permanents|permanents|artifacts)/.test(text) ||
        n.includes('サイクロンの裂け目');
    // 単体除去: 対象を破壊/追放（墓地のカードを追放するものは除く）、マイナス修整、格闘
    const isSingleRemoval = /(destroy|exile) (up to \w+ )?(another |other )?target (?!card)/.test(text) ||
        /target creature gets [-−]/.test(text) ||
        text.includes('fight ') || n.includes('剣を鍬に') || n.includes('致命的な一押し') || n.includes('摩耗');
    if (isBoardWipe) roles.push('removal_board');
    else if (isSingleRemoval) roles.push('removal_single');

    // マナ加速: 土地以外でマナを出せるカード、または土地をサーチ・戦場に出すカード
    const produced = Array.isArray(card.producedMana) ? card.producedMana : null;
    const isRampByName = ['太陽の指輪', '魔力の櫃', '秘儀の印鑑', '極楽鳥', '暗黒の儀式', '水蓮の花びら'].some(x => n.includes(x));
    const fetchesLand = /search your library for .{0,80}\bland/.test(text) || /put .{0,60}\bland cards? .{0,60}onto the battlefield/.test(text);
    const producesMana = produced
        ? produced.length > 0
        : ((text.includes('add {') && text.includes('mana')) || (t.includes('creature') && text.includes('add {')));
    if (!isLandCard && (isRampByName || fetchesLand || producesMana)) roles.push('ramp');

    if (text.includes('draw ') || text.includes('card into your hand') || n.includes('宝船の巡航') || n.includes('思案') || n.includes('渦まく知識')) {
        roles.push('draw');
    }

    if (text.includes('win the game') || text.includes('extra turn') || n.includes('むかつき') || n.includes('タッサの神託者')) {
        roles.push('wincon');
    }

    if (roles.length === 0) roles.push('synergy');
    return roles;
}

// 旧ルールでの推定。自動推定のままのタグを新ルールへ移行する判定にだけ使う
function inferDefaultRolesLegacy(card) {
    if (!card) return ['synergy'];
    const t = (card.typeLine || '').toLowerCase();
    const n = (card.name || '').toLowerCase();
    const text = (card.oracleText || '').toLowerCase();
    let roles = [];

    if (t.includes('land')) roles.push('land');

    if (text.includes('destroy all') || text.includes('exile all') || text.includes('each creature') || text.includes('all creatures') || n.includes('サイクロンの裂け目')) {
        roles.push('removal_board');
    } else if (text.includes('destroy target') || text.includes('exile target') || text.includes('fight ') || n.includes('剣を鍬に') || n.includes('致命的な一押し') || n.includes('摩耗')) {
        roles.push('removal_single');
    }

    if (n.includes('太陽の指輪') || n.includes('魔力の櫃') || n.includes('秘儀の印鑑') || n.includes('極楽鳥') || n.includes('暗黒の儀式') || n.includes('水蓮の花びら') ||
        (text.includes('add {') && (text.includes('mana') || text.includes('gererate'))) || 
        (t.includes('creature') && text.includes('add {'))) {
        roles.push('ramp');
    }

    if (text.includes('draw ') || text.includes('card into your hand') || n.includes('宝船の巡航') || n.includes('思案') || n.includes('渦まく知識')) {
        roles.push('draw');
    }

    if (text.includes('win the game') || text.includes('extra turn') || n.includes('むかつき') || n.includes('タッサの神託者')) {
        roles.push('wincon');
    }

    if (roles.length === 0) roles.push('synergy');
    return roles;
}

function inferDefaultManaSources(card) {
    if (!card) return [];
    const text = (card.oracleText || '').toLowerCase();
    const name = (card.name || '').toLowerCase();
    let sources = [];

    let isW = text.includes('{w}') || name.includes('平地') || name.includes('白') || name.includes('tundra') || name.includes('savannah') || name.includes('plateau') || name.includes('scrubland');
    let isU = text.includes('{u}') || name.includes('島') || name.includes('青') || name.includes('undersea') || name.includes('volcanic') || name.includes('underground') || name.includes('tropical');
    let isB = text.includes('{b}') || name.includes('沼') || name.includes('黒') || name.includes('badlands') || name.includes('bayou') || name.includes('scrubland') || name.includes('underground');
    let isR = text.includes('{r}') || name.includes('山') || name.includes('赤') || name.includes('plateau') || name.includes('badlands') || name.includes('volcanic') || name.includes('taiga');
    let isG = text.includes('{g}') || name.includes('森') || name.includes('緑') || name.includes('taiga') || name.includes('savannah') || name.includes('bayou') || name.includes('tropical') || name.includes('極楽鳥');

    if (name.includes('統率の塔') || name.includes('マナの合流点') || name.includes('シティ・オブ・トラス') || name.includes('色あせた城塞')) {
        isW = isU = isB = isR = isG = true;
    }

    if (isW) sources.push('source_w');
    if (isU) sources.push('source_u');
    if (isB) sources.push('source_b');
    if (isR) sources.push('source_r');
    if (isG) sources.push('source_g');

    return sources;
}

function classifyCardType(typeLine) {
    // 両面カードは第1面のタイプで分類する
    const t = String(typeLine || '').split(' // ')[0].toLowerCase();
    if (t.includes('land')) return 'land';
    if (t.includes('creature')) return 'creature';
    if (t.includes('instant')) return 'instant';
    if (t.includes('sorcery')) return 'sorcery';
    if (t.includes('artifact')) return 'artifact';
    if (t.includes('enchantment')) return 'enchantment';
    if (t.includes('planeswalker')) return 'planeswalker';
    return 'other';
}

// マナ・コストに含まれる色（W/U/B/R/G）。混成マナはどちらの色も数える
function cardCostColors(manaCost) {
    const found = [];
    (String(manaCost || '').toUpperCase().match(/\{[^}]*\}/g) || []).forEach(sym => {
        ['W', 'U', 'B', 'R', 'G'].forEach(c => { if (sym.includes(c) && !found.includes(c)) found.push(c); });
    });
    return found;
}

// カードの固有色。マナ・コストとルール文のマナ・シンボル（注釈文は除く）、基本土地タイプ、裏面から求める。
// 色指標だけで色が決まるカードは拾えない（その場合は「固有色外」を見逃すだけで、誤って警告はしない）
function cardColorIdentity(card) {
    const found = [];
    const scan = (text) => {
        (String(text || '').toUpperCase().match(/\{[^}]*\}/g) || []).forEach(sym => {
            const parts = sym.replace(/[{}]/g, '').split('/');
            ['W', 'U', 'B', 'R', 'G'].forEach(c => { if (parts.includes(c) && !found.includes(c)) found.push(c); });
        });
    };
    const scanFace = (face) => {
        if (!face) return;
        scan(face.manaCost);
        scan(String(face.oracleText || '').replace(/\([^)]*\)/g, ' '));
        const types = String(face.typeLine || '').toLowerCase();
        [['plains', 'W'], ['island', 'U'], ['swamp', 'B'], ['mountain', 'R'], ['forest', 'G']].forEach(([word, c]) => {
            if (new RegExp('\\b' + word + '\\b').test(types) && !found.includes(c)) found.push(c);
        });
    };
    scanFace(card);
    scanFace(card && card.backFace);
    return ['W', 'U', 'B', 'R', 'G'].filter(c => found.includes(c));
}

// Scryfall のカードデータから、統率者戦での扱いを取り出す（無ければ空文字）
function commanderLegalityOf(cardData) {
    const value = cardData && cardData.legalities && cardData.legalities.commander;
    return typeof value === 'string' ? value : '';
}

// 統率者戦の決まりごとに合わないカードを探す。
// offColor: 統率者の固有色から外れているカード名、duplicates: 2枚以上入っているカード名（基本土地と「何枚でも入れられる」カードは除く）、
// banned: 禁止カードの名前、notLegal: 統率者戦では使えないカードの名前（統率者も調べる。扱いが未取得のカードは数えない）
function findDeckRuleIssues(commander, deck) {
    const offColor = [];
    const duplicates = [];
    const banned = [];
    const notLegal = [];
    const cards = deck || [];
    cards.concat(commander ? [commander] : []).forEach(c => {
        const list = c.commanderLegality === 'banned' ? banned : (c.commanderLegality === 'not_legal' ? notLegal : null);
        if (list && !list.includes(c.name)) list.push(c.name);
    });
    if (commander && hasCardData(commander)) {
        const allowed = cardColorIdentity(commander);
        cards.forEach(c => {
            if (!hasCardData(c) || offColor.includes(c.name)) return;
            if (cardColorIdentity(c).some(col => !allowed.includes(col))) offColor.push(c.name);
        });
    }
    const counts = {};
    cards.concat(commander ? [commander] : []).forEach(c => { counts[c.name] = (counts[c.name] || 0) + 1; });
    cards.forEach(c => {
        if (counts[c.name] < 2 || duplicates.includes(c.name)) return;
        const anyNumber = /\bbasic\b/i.test(c.typeLine || '') || /a deck can have/i.test(c.oracleText || '');
        if (!anyNumber) duplicates.push(c.name);
    });
    return { offColor, duplicates, banned, notLegal };
}

// 決まりごとの問題の種類と、画面での呼び名（表示する順番）
const RULE_ISSUE_KINDS = [['banned', '禁止カード'], ['notLegal', '使用不可'], ['offColor', '固有色外'], ['duplicates', '同名が複数']];

// 1枚のカードに当てはまる問題の呼び名（例: '禁止カード・固有色外'）。無ければ空文字
function ruleIssueLabelOf(issues, name) {
    return RULE_ISSUE_KINDS.filter(([key]) => issues[key].includes(name)).map(([, label]) => label).join('・');
}

// デッキ全体の問題を、種類ごとの数の一覧にする（例: ['禁止カード 2種', '固有色外 1種']）。unit は数のあとに付ける語
function summarizeRuleIssues(issues, unit) {
    return RULE_ISSUE_KINDS.filter(([key]) => issues[key].length > 0).map(([key, label]) => label + ' ' + issues[key].length + (unit || ''));
}

// デッキに保存してあるカードごとの設定（タグ、マナソース、画像、カード情報）を、カードに反映する。
// migrateRoles が真なら、旧ルールの自動推定のままのタグを現在のルールで推定し直す
const ROLE_RULE_VERSION = 2;
function applySavedCardData(cardObj, nameKey, savedCustomData, migrateRoles) {
    const custom = savedCustomData[nameKey] || savedCustomData[sanitizeSearchKeyword(nameKey)];
    if (custom) {
        const fromCache = hasCardData(cardObj);
        // カード情報が無いまま保存された自動推定のタグは、取得済みの情報から付けたタグを上書きしない
        const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(x => b.includes(x));
        const savedWithoutData = !custom.typeLine || custom.typeLine === 'Other';
        let provisional = false;
        if (fromCache && savedWithoutData) {
            const blank = createSafeCardObject({ name: cardObj.name, isLand: cardObj.isLand }, cardObj.name);
            provisional = (!Array.isArray(custom.roles) || sameSet(custom.roles, blank.roles)) &&
                          (!Array.isArray(custom.manaSources) || sameSet(custom.manaSources, blank.manaSources));
        }
        if (!provisional && Array.isArray(custom.roles)) cardObj.roles = [...custom.roles];
        if (!provisional && Array.isArray(custom.manaSources)) cardObj.manaSources = [...custom.manaSources];
        if (custom.imageUrl) cardObj.imageUrl = custom.imageUrl;
        if (custom.backFace) cardObj.backFace = { ...custom.backFace };
        // キャッシュが消えていても、デッキに保存した情報から復元する
        if (!hasCardData(cardObj) && custom.typeLine && custom.typeLine !== 'Other') {
            cardObj.typeLine = custom.typeLine;
            cardObj.manaCost = custom.manaCost || '';
            cardObj.cmc = typeof custom.cmc === 'number' ? custom.cmc : 0;
            cardObj.isLand = !!custom.isLand;
            if (typeof custom.oracleText === 'string') cardObj.oracleText = custom.oracleText;
        }
        // ルール文まで復元できなかったカードは producedMana を未取得のままにして、再取得の対象にする
        const complete = fromCache || typeof custom.oracleText === 'string';
        if (complete && !Array.isArray(cardObj.producedMana) && Array.isArray(custom.producedMana)) {
            cardObj.producedMana = [...custom.producedMana];
        }
        if (!cardObj.commanderLegality && custom.commanderLegality) cardObj.commanderLegality = custom.commanderLegality;
    }
    // 枠タグが旧ルールの自動推定のままなら、現在のルールで推定し直す（手で変更したタグは残す）。
    // デッキごとに一度だけ行う。毎回行うと、手で旧ルールと同じ内容に戻したタグまで書き換えてしまう
    if (migrateRoles && hasCardData(cardObj) && cardObj.oracleText && Array.isArray(cardObj.roles)) {
        const legacyRoles = inferDefaultRolesLegacy(cardObj);
        if (cardObj.roles.length === legacyRoles.length && cardObj.roles.every(r => legacyRoles.includes(r))) {
            cardObj.roles = inferDefaultRoles(cardObj);
        }
    }
}

// 保存してあるデッキ1つ分のカードを、リストと保存済みの設定、カード情報のキャッシュから組み立てる（キャッシュには書き込まない）。
// 開いていないデッキを分析するために使う。戻り値: { commander, cards }（リストが空なら commander は null）
function buildSavedDeckCards(deck, cache) {
    const lines = String((deck && deck.list) || '').split('\n').map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length === 0) return { commander: null, cards: [] };
    const saved = (deck && deck.customCardData) || {};
    const migrateRoles = ((deck && deck.rolesRuleVersion) || 1) < ROLE_RULE_VERSION;
    const known = cache || {};
    const cardOf = (name) => {
        const clean = sanitizeSearchKeyword(name) || name;
        const hit = known[name] || (known[clean] ? { ...known[clean], name: name } : null);
        const isLand = BASIC_LAND_NAMES.includes(clean);
        const card = createSafeCardObject(hit || { name: name, typeLine: isLand ? 'Basic Land' : 'Other', isLand: isLand }, name);
        applySavedCardData(card, name, saved, migrateRoles);
        return card;
    };
    const commander = cardOf(lines[0].replace(/^\d+\s*/, ''));
    commander.isCommander = true;
    const cards = [];
    lines.slice(1).forEach(line => {
        const m = line.match(/^(\d+)\s+(.+)$/);
        const count = m ? Math.max(1, Math.min(99, parseInt(m[1], 10))) : 1;
        for (let i = 0; i < count; i++) cards.push(cardOf(m ? m[2] : line));
    });
    return { commander: commander, cards: cards };
}

// 保存してあるデッキ1つ分の見出し（統率者名、枚数、固有色、統率者の画像）を、リストと保存済みのカード情報から作る。
// colors は統率者のカード情報が未取得なら null
function summarizeSavedDeck(deck) {
    const lines = String((deck && deck.list) || '').split('\n').map(l => l.trim()).filter(l => l.length > 0);
    const commander = lines.length ? lines[0].replace(/^\d+\s*/, '') : '';
    let count = 0;
    lines.forEach(line => {
        const m = line.match(/^(\d+)\s+\S/);
        count += m ? Math.max(1, Math.min(99, parseInt(m[1], 10))) : 1;
    });
    const data = (deck && deck.customCardData && deck.customCardData[commander]) || null;
    const known = !!(data && (data.typeLine || data.manaCost));
    return {
        commander: commander,
        count: count,
        colors: known ? cardColorIdentity(data) : null,
        imageUrl: (data && data.imageUrl) || ''
    };
}

// 「枚数 カード名」のリストで、カード1枚分を増やす・減らす。delta は +1 か -1。
// skipFirst が真なら1行目（統率者）は対象にしない。見つからずに減らせなかったときは changed が false
function changeDeckListCount(text, cardName, delta, skipFirst) {
    const lines = String(text || '').split('\n').map(l => l.trim()).filter(l => l.length > 0);
    const want = String(cardName || '').trim().toLowerCase();
    let idx = -1;
    let count = 0;
    for (let i = skipFirst ? 1 : 0; i < lines.length; i++) {
        const m = lines[i].match(/^(\d+)\s+(.+)$/);
        if ((m ? m[2].trim() : lines[i]).toLowerCase() !== want) continue;
        idx = i;
        count = m ? parseInt(m[1], 10) : 1;
        break;
    }
    if (delta < 0) {
        if (idx === -1) return { text: lines.join('\n'), changed: false };
        if (count > 1) lines[idx] = (count - 1) + ' ' + cardName;
        else lines.splice(idx, 1);
    } else if (idx !== -1) {
        lines[idx] = (count + 1) + ' ' + cardName;
    } else {
        lines.push('1 ' + cardName);
    }
    return { text: lines.join('\n'), changed: true };
}

// 役割タグ key が付いたカードの枚数
function countRole(cards, key) {
    return (cards || []).filter(c => Array.isArray(c.roles) && c.roles.includes(key)).length;
}

// 枠（archetypeConfig）ごとの枚数。統率者も数える
function countDeckRoles(commander, cards) {
    const all = (commander ? [commander] : []).concat(cards || []);
    const counts = {};
    Object.keys(archetypeConfig).forEach(key => { counts[key] = countRole(all, key); });
    return counts;
}

// 枠の枚数が推奨の範囲に対してどうか: 'under'（不足）/ 'over'（多め）/ 'ok'（適正）
function archetypeStatus(count, conf) {
    return count < conf.min ? 'under' : (count > conf.max ? 'over' : 'ok');
}

// 土地以外のカードの枚数、うちクリーチャーの枚数、平均マナ総量
function summarizeNonLands(cards) {
    const nonLands = (cards || []).filter(c => classifyCardType(c.typeLine) !== 'land');
    return {
        count: nonLands.length,
        creatures: nonLands.filter(c => classifyCardType(c.typeLine) === 'creature').length,
        averageCmc: nonLands.length ? nonLands.reduce((sum, c) => sum + (c.cmc || 0), 0) / nonLands.length : 0
    };
}

// 確率を画面に出す百分率（整数）にする。100% ではないのに丸めて 100% と出ないよう、99.5% 以上は 99 にする
function percentOf(p) {
    return p >= 0.995 && p < 1 ? 99 : Math.round(p * 100);
}

function percentText(p) {
    return percentOf(p) + '%';
}

// 小さい確率は丸めると 0% になって事故率が読めないので、10% 未満は小数1桁まで出す
function finePercentText(p) {
    return (p < 0.0995 ? (p * 100).toFixed(1) : Math.round(p * 100)) + '%';
}

// 組み合わせの数 nCr（小数で返す。山札の枚数くらいなら誤差は問題にならない）
function combinations(n, r) {
    if (r < 0 || r > n) return 0;
    const k = Math.min(r, n - r);
    let result = 1;
    for (let i = 1; i <= k; i++) result = result * (n - k + i) / i;
    return result;
}

// deckSize 枚の山札に当たりが hits 枚あるとき、上から seen 枚を見て当たりが min 枚以上（max があれば max 枚以下）ある確率
function drawOdds(deckSize, hits, seen, min, max) {
    const n = Math.max(0, Math.min(seen, deckSize));
    const k = Math.max(0, Math.min(hits, deckSize));
    const total = combinations(deckSize, n);
    if (!total) return 0;
    const top = Math.min(k, n, typeof max === 'number' ? max : n);
    let sum = 0;
    for (let i = Math.max(0, min); i <= top; i++) sum += combinations(k, i) * combinations(deckSize - k, n - i);
    return Math.min(1, sum / total);
}

// 初手 handSize 枚に当たりがちょうど 0 枚、1 枚、… ある確率を並べる（土地の枚数の分布に使う）
function buildHitDistribution(deckSize, hits, handSize) {
    const size = Math.max(0, Math.min(handSize, deckSize));
    const dist = [];
    for (let i = 0; i <= size; i++) dist.push(drawOdds(deckSize, hits, size, i, i));
    return dist;
}

// 枠（役割タグ）ごとに、初手とターンごとの「atLeast 枚以上引けている確率」を出す。
// turns の 0 は初手7枚。統率者戦は先攻も1ターン目に引くので、T ターン目までに見るのは 7 + T 枚
const DRAW_ODDS_TURNS = [0, 2, 3, 4, 6, 8];
const DRAW_ODDS_TYPE_KEYS = ['land', 'creature', 'instant', 'sorcery', 'artifact', 'enchantment', 'planeswalker', 'other'];
// by が 'type' のときは、枠の代わりにカードの種別（第1面のタイプ）で分ける。
// 行数を枠ごとの表（7行）とそろえて切り替えても高さが変わらないよう、0枚の種別も出す（「その他」だけは、あるときに出す）
function buildDrawOddsTable(deck, atLeast, by) {
    const cards = deck || [];
    const rowOf = (key, count) => ({ key: key, count: count, odds: DRAW_ODDS_TURNS.map(t => drawOdds(cards.length, count, 7 + t, atLeast)) });
    if (by === 'type') {
        const types = cards.map(c => classifyCardType(c.typeLine));
        return DRAW_ODDS_TYPE_KEYS.map(key => rowOf(key, types.filter(t => t === key).length)).filter(row => row.key !== 'other' || row.count > 0);
    }
    return Object.keys(archetypeConfig).map(key => rowOf(key, countRole(cards, key)));
}

// 比較表の1行で、いちばん良い値に 'best'、いちばん悪い値に 'worst' を付ける。better は 'high'（大きいほど良い）か 'low'。
// 数値でない値（計算前など）は比べない。比べられる値が2つ未満のときや、全部同じ値のときは何も付けない
function markBestValues(values, better) {
    const nums = values.filter(v => typeof v === 'number' && isFinite(v));
    const marks = values.map(() => '');
    if (nums.length < 2) return marks;
    const hi = Math.max(...nums);
    const lo = Math.min(...nums);
    if (hi === lo) return marks;
    const best = better === 'low' ? lo : hi;
    const worst = better === 'low' ? hi : lo;
    return values.map(v => (v === best ? 'best' : (v === worst ? 'worst' : '')));
}

// メインデッキの1枚を外して入れ替えたデッキを作る（外すカードは名前で1枚だけ。見つからなければ null）
function swapDeckCard(cards, removeName, addCard) {
    const list = (cards || []).slice();
    const idx = list.findIndex(c => c.name === removeName);
    if (idx === -1 || !addCard) return null;
    list.splice(idx, 1);
    list.push(addCard);
    return list;
}

// 入れ替える前と後のデッキで、変わる項目を並べる（引ける確率やマナカーブのようにすぐ計算できるものだけ）。
// 枚数が変わる枠ごとに「枚数」と「4ターン目までに引ける確率」、土地が変わるなら初手の土地、それと平均マナ総量。
// 行: { label, before, after, format: 'count' | 'percent' | 'decimal', better: 'high' | 'low' | '', status }。
// commanderAfter は後のデッキの統率者（デッキの版を比べるときは変わっていることがある。省略すると同じ）
const SWAP_PREVIEW_TURN = 4;
function buildSwapPreview(commander, before, after, commanderAfter) {
    const rows = [];
    const countsBefore = countDeckRoles(commander, before);
    const countsAfter = countDeckRoles(commanderAfter === undefined ? commander : commanderAfter, after);
    const seen = 7 + SWAP_PREVIEW_TURN;
    Object.keys(archetypeConfig).forEach(key => {
        if (countsBefore[key] === countsAfter[key]) return;
        const conf = archetypeConfig[key];
        rows.push({ label: conf.label + 'の枚数 <small>推奨 ' + conf.min + '-' + conf.max + '</small>', before: countsBefore[key], after: countsAfter[key], format: 'count', better: '', status: archetypeStatus(countsAfter[key], conf) });
        rows.push({
            label: conf.label + 'を' + SWAP_PREVIEW_TURN + 'ターン目までに引ける',
            before: drawOdds(before.length, countRole(before, key), seen, 1), after: drawOdds(after.length, countRole(after, key), seen, 1),
            format: 'percent', better: 'high'
        });
    });
    const landsBefore = countRole(before, 'land');
    const landsAfter = countRole(after, 'land');
    if (landsBefore !== landsAfter) {
        rows.push({ label: '初手の土地が 2〜4枚', before: drawOdds(before.length, landsBefore, 7, 2, 4), after: drawOdds(after.length, landsAfter, 7, 2, 4), format: 'percent', better: 'high' });
        rows.push({ label: '初手の土地が 0〜1枚', before: drawOdds(before.length, landsBefore, 7, 0, 1), after: drawOdds(after.length, landsAfter, 7, 0, 1), format: 'percent', better: 'low' });
    }
    rows.push({ label: '平均マナ総量 <small>土地除く</small>', before: summarizeNonLands(before).averageCmc, after: summarizeNonLands(after).averageCmc, format: 'decimal', better: '' });
    return rows;
}

// マナカーブの区分（0〜5 と 6以上）
function manaValueBucket(cmc) {
    const v = Math.floor(cmc || 0);
    return v >= 6 ? '6+' : String(Math.max(0, v));
}

// マナカーブ。土地を除き、クリーチャーとそれ以外に分けて数える
function buildManaCurve(cards) {
    const curve = {};
    ['0', '1', '2', '3', '4', '5', '6+'].forEach(k => { curve[k] = { creature: 0, other: 0 }; });
    (cards || []).forEach(c => {
        const type = classifyCardType(c.typeLine);
        if (type === 'land') return;
        curve[manaValueBucket(c.cmc)][type === 'creature' ? 'creature' : 'other']++;
    });
    return curve;
}

// デッキ一覧に出すカードを絞り込む。f: { type, tag, name, cmc, color }（'all' と空文字は絞り込まない）
// デッキ内の絞り込みに書ける検索語。t:（タイプ）、o:（ルール文）、c:（マナ・コストの色）、id:（固有色）、mv（マナ総量）、name:。
// 何も付けない語はカード名、先頭の - は「含まない」、"..." は空白を含む語句
const DECK_QUERY_TYPE_WORDS = { 'クリーチャー': 'creature', 'インスタント': 'instant', 'ソーサリー': 'sorcery', 'アーティファクト': 'artifact', 'エンチャント': 'enchantment', 'プレインズウォーカー': 'planeswalker', '土地': 'land', '伝説': 'legendary', '基本': 'basic', '装備品': 'equipment', 'オーラ': 'aura' };
function parseDeckQuery(text) {
    const tokens = String(text || '').replace(/\u3000/g, ' ').match(/-?(?:[a-zA-Z]+(?:!=|>=|<=|:|=|>|<))?"[^"]*"?|\S+/g) || [];
    const terms = [];
    tokens.forEach(token => {
        const m = token.match(/^(-?)(name|o|t|c|id|mv)(!=|>=|<=|:|=|>|<)(.*)$/i);
        if (m) {
            const value = m[4].replace(/"/g, '').trim().toLowerCase();
            // 入力の途中（値がまだ無い）の語は無視する
            if (value) terms.push({ not: m[1] === '-', key: m[2].toLowerCase(), op: m[3], value: value });
            return;
        }
        const not = token.length > 1 && token[0] === '-';
        const value = (not ? token.slice(1) : token).replace(/"/g, '').trim().toLowerCase();
        if (value) terms.push({ not: not, key: 'name', op: ':', value: value });
    });
    return terms;
}

// 色の比べ方。: と >= は「すべて含む」、= は「ちょうど」、<= は「その色だけでできている」
function matchColorTerm(colors, op, value) {
    const want = value === 'c' || value === 'colorless' ? [] : ['W', 'U', 'B', 'R', 'G'].filter(c => value.toUpperCase().includes(c));
    const hasAll = want.every(c => colors.includes(c));
    const within = colors.every(c => want.includes(c));
    if (want.length === 0) return op === '!=' ? colors.length > 0 : colors.length === 0;
    if (op === '=') return hasAll && within;
    if (op === '!=') return !(hasAll && within);
    if (op === '<=') return within;
    if (op === '<') return within && colors.length < want.length;
    if (op === '>') return hasAll && colors.length > want.length;
    return hasAll;
}

function matchDeckQuery(card, terms) {
    return (terms || []).every(term => {
        const faces = [card, card.backFace].filter(Boolean);
        let hit;
        if (term.key === 'mv') {
            const want = Number(term.value);
            const mv = Number(card.cmc) || 0;
            if (!isFinite(want)) hit = false;
            else if (term.op === '>') hit = mv > want;
            else if (term.op === '<') hit = mv < want;
            else if (term.op === '>=') hit = mv >= want;
            else if (term.op === '<=') hit = mv <= want;
            else if (term.op === '!=') hit = mv !== want;
            else hit = mv === want;
        } else if (term.key === 'c') {
            hit = matchColorTerm(cardCostColors(card.manaCost), term.op, term.value);
        } else if (term.key === 'id') {
            hit = matchColorTerm(cardColorIdentity(card), term.op, term.value);
        } else {
            const field = term.key === 't' ? 'typeLine' : term.key === 'o' ? 'oracleText' : 'name';
            const value = term.key === 't' ? (DECK_QUERY_TYPE_WORDS[term.value] || term.value) : term.value;
            hit = faces.some(f => String(f[field] || '').toLowerCase().includes(value));
            if (term.op === '!=') hit = !hit;
        }
        return term.not ? !hit : hit;
    });
}

function filterDeckCards(cards, f) {
    const queryTerms = parseDeckQuery(f.name);
    return (cards || []).filter(c => {
        const type = classifyCardType(c.typeLine);
        if (f.type && f.type !== 'all' && type !== f.type) return false;
        if (f.tag && f.tag !== 'all' && !(Array.isArray(c.roles) && c.roles.includes(f.tag))) return false;
        if (queryTerms.length && !matchDeckQuery(c, queryTerms)) return false;
        // マナ総量と色は土地以外のカードの話なので、絞り込み中は土地を出さない
        if (f.cmc && f.cmc !== 'all' && (type === 'land' || manaValueBucket(c.cmc) !== f.cmc)) return false;
        if (f.color && f.color !== 'all') {
            if (type === 'land') return false;
            const colors = cardCostColors(c.manaCost);
            if (f.color === 'C' ? colors.length > 0 : !colors.includes(f.color)) return false;
        }
        return true;
    });
}

// マナ・コストを、マナ・シンボルのアイコン名（mana font のクラス名の末尾）の並びにする。例: '{1}{U/R}' → ['1', 'ur']
function manaCostSymbols(manaCost) {
    return (String(manaCost || '').match(/\{[^}]*\}/g) || [])
        .map(sym => sym.replace(/[{}/]/g, '').toLowerCase())
        .filter(sym => /^[a-z0-9]+$/.test(sym));
}

// 右のリストのまとまり。マナ総量順のときはマナ総量ごと、名前順のときは1つ、それ以外はタイプごとに分ける
const DECK_GROUP_TYPE_LABELS = { creature: 'クリーチャー', instant: 'インスタント', sorcery: 'ソーサリー', artifact: 'アーティファクト', enchantment: 'エンチャント', planeswalker: 'プレインズウォーカー', other: 'その他', land: '土地' };
function groupDeckCards(cards, mode) {
    const list = cards || [];
    if (mode === 'name') return list.length ? [{ key: 'all', label: 'すべて', cards: list }] : [];
    const byCmc = mode === 'cmc';
    const order = byCmc ? ['0', '1', '2', '3', '4', '5', '6+', 'land'] : DECK_SORT_TYPE_ORDER;
    const buckets = {};
    list.forEach(c => {
        const type = classifyCardType(c.typeLine);
        const key = byCmc ? (type === 'land' ? 'land' : manaValueBucket(c.cmc)) : type;
        (buckets[key] = buckets[key] || []).push(c);
    });
    return order.filter(k => buckets[k]).map(k => ({
        key: k,
        label: byCmc && k !== 'land' ? 'マナ総量 ' + k : DECK_GROUP_TYPE_LABELS[k],
        cards: buckets[k]
    }));
}

// マナ・コストに含まれる色マナ・シンボルの数。混成（{U/R}、{2/U}）やファイレクシア（{U/P}）は 1 つと数え、
// 数字・X・無色（{C}）は数えない
function countColoredManaSymbols(manaCost) {
    return (String(manaCost || '').match(/\{[^}]+\}/g) || []).filter(sym => /[WUBRG]/.test(sym)).length;
}

// マナ・コストの色の並び。公式のカード番号の順（白・青・黒・赤・緑 → 多色 → 無色）に合わせる。
// 多色の中は色の数が少ない順で、同じ数なら公式のマナ・シンボルの並び（白青・青黒・黒赤・赤緑・緑白・白黒・青赤・黒緑・赤白・緑青 …）の順
const MANA_COST_COLOR_ORDER = ['W', 'U', 'B', 'R', 'G',
    'WU', 'UB', 'BR', 'RG', 'GW', 'WB', 'UR', 'BG', 'RW', 'GU',
    'GWU', 'WUB', 'UBR', 'BRG', 'RGW', 'WBG', 'URW', 'BGU', 'RWB', 'GUR',
    'WUBR', 'UBRG', 'BRGW', 'RGWU', 'GWUB', 'WUBRG'];
const MANA_COST_COLOR_KEYS = MANA_COST_COLOR_ORDER.map(o => o.split('').sort().join(''));
function manaCostColorRank(manaCost) {
    const colors = cardCostColors(manaCost);
    if (colors.length === 0) return MANA_COST_COLOR_KEYS.length;
    return MANA_COST_COLOR_KEYS.indexOf(colors.slice().sort().join(''));
}

// 右のリストの並び。マナ総量の小さい順 → マナ・コストの色の順 → 名前順。元の配列は変えない
function sortByManaCost(cards) {
    return (cards || []).map((c, i) => ({ c, i, rank: manaCostColorRank(c.manaCost) }))
        .sort((a, b) => (a.c.cmc || 0) - (b.c.cmc || 0) || a.rank - b.rank ||
            String(a.c.name || '').localeCompare(String(b.c.name || ''), 'ja') || a.i - b.i)
        .map(x => x.c);
}

// 「重ねる」の列の中を、色マナ・シンボルの少ない順に並べる（色拘束の軽いカードが上）。同じ数なら元の順のまま。元の配列は変えない
function sortByColoredSymbols(cards) {
    return (cards || []).map((c, i) => ({ c, i, n: countColoredManaSymbols(c.manaCost) }))
        .sort((a, b) => a.n - b.n || a.i - b.i).map(x => x.c);
}

// デッキ一覧用に、同じ名前のカードを 1 つにまとめて枚数を数える。順番は最初に出てきた順のまま
function stackSameNameCards(cards) {
    const entries = [];
    const byKey = {};
    (cards || []).forEach(c => {
        const key = normalizeCardNameKey(c.name);
        if (byKey[key]) byKey[key].count++;
        else entries.push(byKey[key] = { card: c, count: 1 });
    });
    return entries;
}

// デッキ一覧の並べ替え。'list' はデッキリストの順のまま。元の配列は変えない
const DECK_SORT_TYPE_ORDER = ['creature', 'instant', 'sorcery', 'artifact', 'enchantment', 'planeswalker', 'other', 'land'];
function sortDeckCards(cards, mode) {
    const list = (cards || []).map((c, i) => ({ c, i }));
    const isLand = (x) => classifyCardType(x.c.typeLine) === 'land' ? 1 : 0;
    const byCmc = (a, b) => isLand(a) - isLand(b) || (a.c.cmc || 0) - (b.c.cmc || 0);
    const byType = (a, b) => DECK_SORT_TYPE_ORDER.indexOf(classifyCardType(a.c.typeLine)) - DECK_SORT_TYPE_ORDER.indexOf(classifyCardType(b.c.typeLine));
    const byName = (a, b) => String(a.c.name || '').localeCompare(String(b.c.name || ''), 'ja');
    const cmp = {
        cmc: (a, b) => byCmc(a, b) || byName(a, b),
        type: (a, b) => byType(a, b) || byCmc(a, b) || byName(a, b),
        name: byName
    }[mode];
    if (cmp) list.sort((a, b) => cmp(a, b) || a.i - b.i);
    return list.map(x => x.c);
}

function normalizeCardNameKey(name) {
    return (sanitizeSearchKeyword(name) || String(name || '').trim()).replace(/"/g, '').toLowerCase();
}

// =========================================================================
// ブラケット（統率者戦のパワー帯）の目安
// =========================================================================
// 2026年12月14日の改定に合わせている。Game Changer の上限: 1〜2 は 0枚、3（Clash）は 3枚、4（High-Power）は 6枚。
// Game Changer のうち Permanent Fast Mana は、3 では入れられず、4 では 3枚まで。
// 大量の土地破壊は 5（Unlimited）だけ。追加ターンを何度も取るつもりのデッキと、2枚コンボは 4 以上
const COMMANDER_BRACKET_NAMES = { 1: 'Exhibition', 2: 'Battlecruiser', 3: 'Clash', 4: 'High-Power', 5: 'Unlimited' };
const BRACKET_RULES_DATE = '2026年12月14日';
// Permanent Fast Mana に分類された Game Changer（Scryfall には分類が無いので、公式の一覧を英語名で持つ）
const BRACKET_FAST_MANA_NAMES = ['Ancient Tomb', 'Chrome Mox', "Gaea's Cradle", 'Gemstone Caverns', 'Grim Monolith', "Lion's Eye Diamond",
    'Mana Vault', "Mishra's Workshop", 'Mox Amber', 'Mox Diamond', 'Mox Opal', "Serra's Sanctum"];

// ルール文を比べやすい形にする（大文字小文字と空白の違いを無視する）
function normalizeOracleText(text) {
    return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// ルール文で探すときの鍵。ルール文が同じ別のカードがある（Gaea's Cradle と Circle of Dreams Druid など）ので、
// 第1面のタイプも合わせて比べる
function gameChangerOracleKey(oracleText, typeLine) {
    const oracle = normalizeOracleText(oracleText);
    if (!oracle) return '';
    return oracle + '|' + String(typeLine || '').split('//')[0].toLowerCase().replace(/\s+/g, ' ').trim();
}

// Game Changer の一覧（[{ name: 英語名, oracleText, typeLine }]）から、名前とルール文で引ける索引を作る。
// デッキのカード名は日本語のことが多いので、英語名で見つからなければルール文とタイプで探す
function buildGameChangerIndex(list) {
    const byName = new Map();
    const byOracle = new Map();
    (list || []).forEach(gc => {
        if (!gc || !gc.name) return;
        [gc.name].concat(String(gc.name).split(' // ')).forEach(n => byName.set(String(n).toLowerCase().trim(), gc.name));
        const key = gameChangerOracleKey(gc.oracleText, gc.typeLine);
        if (key) byOracle.set(key, gc.name);
    });
    return { byName: byName, byOracle: byOracle };
}

// カードが Game Changer なら、その英語名を返す（違えば空文字）
function gameChangerNameOf(card, index) {
    if (!card || !index) return '';
    const name = String(card.name || '').toLowerCase().trim();
    if (index.byName.has(name)) return index.byName.get(name);
    const key = gameChangerOracleKey(card.oracleText, card.typeLine);
    return (key && index.byOracle.get(key)) || '';
}

// 追加ターンを得るカード（相手の追加ターンを飛ばすカードなどは含めない）
function isExtraTurnCard(card) {
    return /\btakes? (?:an|two|three|x|that many) extra turns?\b|\bextra turn after this one\b/.test(String((card && card.oracleText) || '').toLowerCase());
}

// 大量の土地破壊・土地を縛るカード（すべての土地を壊す・戻す、各プレイヤーが土地を生け贄に捧げる・選んだ土地以外を捧げる、
// 土地をアンタップさせない、特殊地形を山などに変える）。アーティファクトやクリーチャーだけを縛るカードは含めない
const MASS_LAND_DENIAL_PATTERNS = [
    /\b(?:destroy|exile)s? all (?:[a-z]+,? ){0,4}?(?:and |or )?(?:nonbasic )?lands\b/,
    /\breturn all lands\b/,
    /\beach player sacrifices (?:all|half|x|[a-z]+) (?:of the )?lands\b/,
    /\beach player sacrifices all (?:[a-z]+,? ){0,4}?(?:and )?(?:nonbasic )?lands\b/,
    /\bsacrifices x lands\b/,
    /\blands? they control[^.]{0,80}sacrifices? the rest\b/,
    /\bplayers can't untap more than [a-z]+ (?:nonbasic )?(?:lands?|permanents?)\b/,
    /\bplayers skip their untap steps\b/,
    /\bnonbasic lands are\b/,
    /\b(?:nonbasic )?lands don't untap during their controllers' untap steps\b/
];
function isMassLandDenialCard(card) {
    const text = String((card && card.oracleText) || '').toLowerCase();
    return MASS_LAND_DENIAL_PATTERNS.some(re => re.test(text));
}

// デッキが入れる最低のブラケットを見積もる。gameChangerList が null なら Game Changer は数えない（一覧が未取得）。
// 戻り値: { min: 2〜5（2 は「1〜2」）, reasons: [{ level, text, names }], gameChangers, fastMana, extraTurns, massLandDenial（カード名の配列）, unknown, listReady }
// unknown はルール文が無く、Game Changer かどうか判定できなかったカードの数
function estimateBracket(commander, cards, gameChangerList) {
    const index = Array.isArray(gameChangerList) ? buildGameChangerIndex(gameChangerList) : null;
    const seen = new Set();
    const result = { min: 2, reasons: [], gameChangers: [], fastMana: [], extraTurns: [], massLandDenial: [], unknown: 0, listReady: !!index };
    (commander ? [commander] : []).concat(cards || []).forEach(c => {
        if (!c || !c.name || seen.has(c.name)) return;
        seen.add(c.name);
        const gcName = gameChangerNameOf(c, index);
        if (gcName) {
            result.gameChangers.push(c.name);
            if (BRACKET_FAST_MANA_NAMES.includes(gcName)) result.fastMana.push(c.name);
        } else if (!c.oracleText && !BASIC_LAND_NAMES.includes(sanitizeSearchKeyword(c.name) || c.name)) {
            result.unknown++;
        }
        if (isExtraTurnCard(c)) result.extraTurns.push(c.name);
        if (isMassLandDenialCard(c)) result.massLandDenial.push(c.name);
    });
    const raise = (level, text, names) => {
        result.min = Math.max(result.min, level);
        result.reasons.push({ level: level, text: text, names: names });
    };
    const gc = result.gameChangers.length;
    const fast = result.fastMana.length;
    if (gc > 0) raise(gc > 6 ? 5 : (gc > 3 ? 4 : 3), 'Game Changer ' + gc + '枚', result.gameChangers);
    if (fast > 0) raise(fast > 3 ? 5 : 4, 'うち Permanent Fast Mana ' + fast + '枚', result.fastMana);
    if (result.extraTurns.length > 1) raise(4, '追加ターンのカード ' + result.extraTurns.length + '枚', result.extraTurns);
    if (result.massLandDenial.length > 0) raise(5, '大量の土地破壊・土地を縛るカード ' + result.massLandDenial.length + '枚', result.massLandDenial);
    return result;
}

// ブラケットの目安の短い表記（例: '3 以上'、'1〜2'）
function bracketLabelOf(min) {
    return min <= 2 ? '1〜2' : (min >= 5 ? '5' : min + ' 以上');
}

// =========================================================================
// デッキリストの差分
// =========================================================================
// カードの一覧から、名前ごとの枚数を数える（並びは最初に出てきた順）
function countCardsByName(cards) {
    const counts = new Map();
    (cards || []).forEach(c => { if (c && c.name) counts.set(c.name, (counts.get(c.name) || 0) + 1); });
    return counts;
}

// 前と後のデッキで、入れたカードと抜いたカードを出す。戻り値: { added: [{ name, count }], removed: [{ name, count }] }
function diffDeckCards(before, after) {
    const a = countCardsByName(before);
    const b = countCardsByName(after);
    const added = [];
    const removed = [];
    b.forEach((n, name) => { const d = n - (a.get(name) || 0); if (d > 0) added.push({ name: name, count: d }); });
    a.forEach((n, name) => { const d = n - (b.get(name) || 0); if (d > 0) removed.push({ name: name, count: d }); });
    return { added: added, removed: removed };
}

// =========================================================================
// キープできる手札の確率
// =========================================================================
// キープの条件: [{ by: 'role' | 'type' | 'colors', key, min, max }]。max が null なら上限なし。
// role は枠（土地枠には第1面が呪文の両面カードも入る）、type は第1面の種別。
// colors は「手札の土地で統率者の色をすべて出せる」（key は 'commander' だけ。枚数は使わない。1つまで）
const KEEP_CONDITIONS_DEFAULT = [{ by: 'role', key: 'land', min: 2, max: 4 }, { by: 'role', key: 'ramp', min: 1, max: null }];
// 条件の数だけ組み合わせの数が倍になるので、3つまでにする（3つなら 8 通りの組で、計算は一瞬で終わる）
const KEEP_CONDITIONS_MAX = 3;
const KEEP_HAND_SIZE = 7;

// 保存されていた条件を、使える形にそろえる（壊れていたら初期値）
function normalizeKeepConditions(list) {
    if (!Array.isArray(list)) return KEEP_CONDITIONS_DEFAULT.map(c => ({ ...c }));
    let hasColors = false;
    const valid = list.filter(c => {
        if (!c) return false;
        if (c.by === 'colors') {
            if (hasColors) return false;
            hasColors = true;
            return true;
        }
        return (c.by === 'role' && archetypeConfig[c.key]) || (c.by === 'type' && DECK_GROUP_TYPE_LABELS[c.key]);
    })
        .slice(0, KEEP_CONDITIONS_MAX)
        .map(c => {
            if (c.by === 'colors') return { by: 'colors', key: 'commander', min: 0, max: null };
            const min = Math.max(0, Math.min(KEEP_HAND_SIZE, parseInt(c.min, 10) || 0));
            const max = c.max === null || c.max === undefined || c.max === '' ? null : Math.max(min, Math.min(KEEP_HAND_SIZE, parseInt(c.max, 10) || 0));
            return { by: c.by, key: c.key, min: min, max: max };
        });
    return valid;
}

function cardMatchesKeepCondition(card, cond) {
    if (!card || !cond || cond.by === 'colors') return false;
    if (cond.by === 'type') return classifyCardType(card.typeLine) === cond.key;
    return Array.isArray(card.roles) && card.roles.includes(cond.key);
}

function keepConditionName(cond) {
    if (cond.by === 'colors') return '土地で統率者の色をすべて出せる';
    return cond.by === 'type' ? DECK_GROUP_TYPE_LABELS[cond.key] : archetypeConfig[cond.key].label;
}

// 条件の呼び名（例: '土地 2〜4枚'、'マナ加速 1枚以上'）
function keepConditionLabel(cond) {
    const name = keepConditionName(cond);
    if (cond.by === 'colors') return name;
    if (cond.max === null) return name + ' ' + cond.min + '枚以上';
    if (cond.min === cond.max) return name + ' ' + cond.min + '枚';
    return name + ' ' + cond.min + '〜' + cond.max + '枚';
}

// 手札が1つの条件を満たすか。colors の条件は、手札の土地が出せる色に、統率者の固有色（identityMask）がすべて入っているか
function handMeetsKeepCondition(hand, cond, identityMask) {
    if (cond.by === 'colors') {
        const need = identityMask || 0;
        const colors = (hand || []).reduce((m, c) => m | keepLandColorMask(c, need), 0);
        return (colors & need) === need;
    }
    const n = (hand || []).filter(c => cardMatchesKeepCondition(c, cond)).length;
    return n >= cond.min && (cond.max === null || n <= cond.max);
}

// 手札が条件をすべて満たすか
function handMeetsKeepConditions(hand, conditions, identityMask) {
    return conditions.every(cond => handMeetsKeepCondition(hand, cond, identityMask));
}

// 統率者の固有色（ビット列。W=1 U=2 B=4 R=8 G=16）。統率者が無いか無色なら 0
function colorIdentityMaskOf(commander) {
    if (!commander) return 0;
    return cardColorIdentity(commander).reduce((m, c) => m | (1 << ['W', 'U', 'B', 'R', 'G'].indexOf(c)), 0);
}

// 「土地で統率者の色をすべて出せる」条件のカードの色。土地枠のカードが出せる色のうち、統率者の固有色の分（ビット列）
function keepLandColorMask(card, identityMask) {
    if (!identityMask || !Array.isArray(card.roles) || !card.roles.includes('land')) return 0;
    return manaColorMaskOf(card) & identityMask;
}

// 山札から handSize 枚を引き、そのうち keepSize 枚を残して（残りは山札の下へ）条件を満たせる確率。
// カードを「どの条件に当てはまるか（と、土地なら出せる色）」の組に分け、組ごとに何枚引くかをすべて数え上げる（多変量超幾何分布）。
// identityMask は統率者の固有色（ビット列。W=1 U=2 B=4 R=8 G=16）で、色の条件に使う
function keepableProbability(deck, conditions, handSize, keepSize, identityMask) {
    const cards = deck || [];
    const conds = (conditions || []).filter(c => c.by !== 'colors');
    const needColors = (conditions || []).some(c => c.by === 'colors') ? (identityMask || 0) : 0;
    const drawSize = Math.min(handSize, cards.length);
    const keep = Math.min(keepSize === undefined ? drawSize : keepSize, drawSize);
    const total = combinations(cards.length, drawSize);
    if (!total) return 0;
    const byKey = new Map();
    cards.forEach(c => {
        let mask = 0;
        conds.forEach((cond, i) => { if (cardMatchesKeepCondition(c, cond)) mask |= (1 << i); });
        const colors = needColors ? keepLandColorMask(c, needColors) : 0;
        const key = mask + '|' + colors;
        if (!byKey.has(key)) byKey.set(key, { mask: mask, colors: colors, n: 0 });
        byKey.get(key).n++;
    });
    const groups = [...byKey.values()];
    // 引いた枚数 drawn（組ごと）のうち、keep 枚を選んで条件を満たせるか。引いた組だけを見る（手札は7枚なので組も7つ以下）
    const canKeep = (drawn) => {
        const idx = [];
        drawn.forEach((n, g) => { if (n > 0) idx.push(g); });
        const chosen = idx.map(g => drawn[g]);
        const meets = () => {
            if (needColors) {
                let colors = 0;
                idx.forEach((g, j) => { if (chosen[j] > 0) colors |= groups[g].colors; });
                if ((colors & needColors) !== needColors) return false;
            }
            return conds.every((cond, i) => {
                let n = 0;
                idx.forEach((g, j) => { if (groups[g].mask & (1 << i)) n += chosen[j]; });
                return n >= cond.min && (cond.max === null || n <= cond.max);
            });
        };
        if (keep === drawSize) return meets();
        const pick = (j, left) => {
            if (j === idx.length) return left === 0 && meets();
            for (let n = Math.min(drawn[idx[j]], left); n >= 0; n--) {
                chosen[j] = n;
                if (pick(j + 1, left - n)) return true;
            }
            return false;
        };
        return pick(0, keep);
    };

    // 引き方（組ごとの枚数の並び）が多すぎるときは、数え上げずに試行で求める（5色デッキは土地の色の組が多く、数十秒かかるため）
    if (countDrawPatterns(groups.map(g => g.n), drawSize) > KEEP_EXACT_PATTERN_LIMIT) {
        const random = seededRandom(KEEP_TRIAL_SEED);
        const pool = [];
        groups.forEach((g, i) => { for (let k = 0; k < g.n; k++) pool.push(i); });
        let hits = 0;
        const drawn = new Array(groups.length).fill(0);
        for (let t = 0; t < KEEP_TRIALS; t++) {
            drawn.fill(0);
            // 先頭から drawSize 枚だけ混ぜて引く
            for (let k = 0; k < drawSize; k++) {
                const j = k + Math.floor(random() * (pool.length - k));
                [pool[k], pool[j]] = [pool[j], pool[k]];
                drawn[pool[k]]++;
            }
            if (canKeep(drawn)) hits++;
        }
        return hits / KEEP_TRIALS;
    }

    // 後ろの組に残っている枚数（引ききれない分を早めに打ち切るため）
    const rest = groups.map((g, i) => groups.slice(i).reduce((a, x) => a + x.n, 0));
    let sum = 0;
    const drawn = new Array(groups.length).fill(0);
    const walk = (g, left, ways) => {
        if (left === 0) {
            if (canKeep(drawn)) sum += ways;
            return;
        }
        if (g === groups.length || rest[g] < left) return;
        for (let n = Math.min(groups[g].n, left); n >= 0; n--) {
            drawn[g] = n;
            walk(g + 1, left - n, ways * combinations(groups[g].n, n));
        }
        drawn[g] = 0;
    };
    walk(0, drawSize, 1);
    return sum / total;
}

// 数え上げで正確に求めるのは、引き方がこの数までのとき。超えたら試行（固定の乱数の種で KEEP_TRIALS 回）で求める
const KEEP_EXACT_PATTERN_LIMIT = 30000;
const KEEP_TRIALS = 20000;
const KEEP_TRIAL_SEED = 'keep-hand';

// 組ごとの枚数 sizes から size 枚を引くときの、引き方（組ごとの枚数の並び）の数
function countDrawPatterns(sizes, size) {
    let ways = new Array(size + 1).fill(0);
    ways[0] = 1;
    sizes.forEach(n => {
        const next = new Array(size + 1).fill(0);
        for (let used = 0; used <= size; used++) {
            if (!ways[used]) continue;
            for (let k = 0; k <= n && used + k <= size; k++) next[used + k] += ways[used];
        }
        ways = next;
    });
    return ways[size];
}

// 条件を満たすまでマリガンしたときの、手札の枚数ごとの確率（統率者戦はロンドン・マリガンで、最初の1回は無料）。
// 戻り値: [{ label, handSize, chance（その回で満たす確率）, cumulative（その回までに満たす確率） }]。
// 同じデッキと条件で何度も描き直すので、結果を覚えておく
const keepChanceCache = new Map();
const KEEP_CHANCE_CACHE_MAX = 24;
function buildKeepChances(deck, conditions, identityMask) {
    const steps = [
        { label: '初手', keepSize: 7 },
        { label: '1回目のマリガン（無料）', keepSize: 7 },
        { label: '2回目のマリガン', keepSize: 6 },
        { label: '3回目のマリガン', keepSize: 5 }
    ];
    const cards = deck || [];
    const key = JSON.stringify(conditions) + '#' + (identityMask || 0) + '#' +
        cards.map(c => c.name + ':' + (c.roles || []).join(',') + ':' + c.typeLine + ':' + (c.producedMana || []).join('')).join('|');
    let probs = keepChanceCache.get(key);
    if (!probs) {
        probs = {};
        [7, 6, 5].forEach(k => { probs[k] = keepableProbability(cards, conditions, KEEP_HAND_SIZE, k, identityMask); });
        if (keepChanceCache.size >= KEEP_CHANCE_CACHE_MAX) keepChanceCache.delete(keepChanceCache.keys().next().value);
        keepChanceCache.set(key, probs);
    }
    let miss = 1;
    return steps.map(s => {
        const p = probs[s.keepSize];
        miss *= (1 - p);
        return { label: s.label, handSize: s.keepSize, chance: p, cumulative: 1 - miss };
    });
}

// =========================================================================
// 入れ替え相手のおすすめ
// =========================================================================
// 枠の推奨範囲からのずれ。足りない枠は2倍に数える（多すぎるより、足りないほうが困るため）
function archetypePenalty(counts) {
    return Object.keys(archetypeConfig).reduce((sum, key) => {
        const conf = archetypeConfig[key];
        const n = counts[key] || 0;
        return sum + (n < conf.min ? (conf.min - n) * 2 : (n > conf.max ? n - conf.max : 0));
    }, 0);
}

// 点数の重み: 枠のずれ1つ分 = キープの確率 2.5ポイント分 = 平均マナ総量 0.25 分くらいにそろえる
const SWAP_SUGGEST_WEIGHTS = { penalty: 10, keepPoint: 4, averageCmc: 40, bracketUp: 30 };

// 候補カード candidate を入れるとき、メインのどのカードを外すと数値が良くなるかを並べる（良い順）。
// opts: { keepConditions, gameChangerList }。戻り値: [{ name, score, changes: [{ label, before, after, format, good }] }]
// good は true（良くなる）/ false（悪くなる）/ null（どちらでもない）
function rankSwapTargets(commander, deck, candidate, opts) {
    const cards = deck || [];
    if (!candidate || cards.length === 0) return [];
    const conds = (opts && opts.keepConditions) || [];
    const gcList = opts && opts.gameChangerList;
    const identity = colorIdentityMaskOf(commander);
    const countsBefore = countDeckRoles(commander, cards);
    const penaltyBefore = archetypePenalty(countsBefore);
    const avgBefore = summarizeNonLands(cards).averageCmc;
    const keepOf = (list) => (conds.length ? keepableProbability(list, conds, KEEP_HAND_SIZE, KEEP_HAND_SIZE, identity) : null);
    const keepBefore = keepOf(cards);
    const bracketBefore = gcList ? estimateBracket(commander, cards, gcList).min : null;
    // キープの確率は、外すカードの「条件への当てはまり方と土地の色」が同じなら同じ値になるので、その組ごとに1回だけ計算する
    const keepCache = new Map();
    const keepSignature = (c) => conds.map(cond => (cond.by === 'colors' ? keepLandColorMask(c, identity) : (cardMatchesKeepCondition(c, cond) ? 1 : 0))).join(',');

    const seen = new Set();
    const results = [];
    cards.forEach(removed => {
        if (seen.has(removed.name)) return;
        seen.add(removed.name);
        const after = swapDeckCard(cards, removed.name, candidate);
        if (!after) return;
        const changes = [];
        const countsAfter = countDeckRoles(commander, after);
        const penaltyAfter = archetypePenalty(countsAfter);
        Object.keys(archetypeConfig).forEach(key => {
            if (countsBefore[key] === countsAfter[key]) return;
            const one = (n) => archetypePenalty(Object.assign({}, countsBefore, { [key]: n }));
            const diff = one(countsBefore[key]) - one(countsAfter[key]);
            changes.push({ label: archetypeConfig[key].label, before: countsBefore[key], after: countsAfter[key], format: 'count', good: diff > 0 ? true : (diff < 0 ? false : null) });
        });
        let score = (penaltyBefore - penaltyAfter) * SWAP_SUGGEST_WEIGHTS.penalty;
        if (keepBefore !== null) {
            const sig = keepSignature(removed);
            if (!keepCache.has(sig)) keepCache.set(sig, keepOf(after));
            const keepAfter = keepCache.get(sig);
            const points = (keepAfter - keepBefore) * 100;
            score += points * SWAP_SUGGEST_WEIGHTS.keepPoint;
            if (Math.abs(points) >= 0.5) changes.push({ label: 'キープ', before: keepBefore, after: keepAfter, format: 'percent', good: points > 0 });
        }
        const avgAfter = summarizeNonLands(after).averageCmc;
        score += (avgBefore - avgAfter) * SWAP_SUGGEST_WEIGHTS.averageCmc;
        if (Math.abs(avgAfter - avgBefore) >= 0.005) changes.push({ label: '平均マナ総量', before: avgBefore, after: avgAfter, format: 'decimal', good: avgAfter < avgBefore });
        if (bracketBefore !== null) {
            const bracketAfter = estimateBracket(commander, after, gcList).min;
            if (bracketAfter !== bracketBefore) {
                score -= (bracketAfter - bracketBefore) * SWAP_SUGGEST_WEIGHTS.bracketUp;
                changes.push({ label: 'ブラケット', before: bracketBefore, after: bracketAfter, format: 'bracket', good: bracketAfter < bracketBefore });
            }
        }
        results.push({ name: removed.name, score: score, changes: changes });
    });
    return results.sort((a, b) => b.score - a.score);
}

// デッキリスト（テキスト）2つの違いの大きさ。入れたカードと抜いたカードの枚数の、多いほう（1枚の入れ替えは 1）。
// 1行目の統率者も1枚として数える
function deckListChangeCount(beforeText, afterText) {
    const countsOf = (text) => {
        const counts = new Map();
        String(text || '').split('\n').map(l => l.trim()).filter(l => l.length > 0).forEach(line => {
            const m = line.match(/^(\d+)\s+(.+)$/);
            const name = (m ? m[2] : line).trim();
            const n = m ? Math.max(1, Math.min(99, parseInt(m[1], 10))) : 1;
            counts.set(name, (counts.get(name) || 0) + n);
        });
        return counts;
    };
    const a = countsOf(beforeText);
    const b = countsOf(afterText);
    let added = 0;
    let removed = 0;
    b.forEach((n, name) => { added += Math.max(0, n - (a.get(name) || 0)); });
    a.forEach((n, name) => { removed += Math.max(0, n - (b.get(name) || 0)); });
    return Math.max(added, removed);
}

// =========================================================================
// 全データのバックアップと復元
// =========================================================================
// バックアップに入れる localStorage のキー。Game Changer の一覧は取り直せるので入れない。
// 価格調査のデータ（中継の合言葉を含む）も入れない
const BACKUP_KEYS = ['edh_decks_data', 'edh_deck_versions', 'edh_keep_conditions', 'edh_analysis_collapsed', 'edh_analysis_tab', 'edh_card_search_mode', 'edh_card_data_cache_v1'];
const BACKUP_APP_ID = 'edh-playtest';
const BACKUP_FORMAT_VERSION = 1;

// 保存されている文字列（キー → 値。無いキーは null）から、バックアップの中身を作る。JSON でない値は文字列のまま入れる
function buildBackupObject(stored, savedAt) {
    const data = {};
    BACKUP_KEYS.forEach(key => {
        const raw = stored ? stored[key] : null;
        if (raw === null || raw === undefined) return;
        try { data[key] = JSON.parse(raw); } catch (e) { data[key] = String(raw); }
    });
    return { app: BACKUP_APP_ID, kind: 'backup', version: BACKUP_FORMAT_VERSION, savedAt: savedAt, data: data };
}

// バックアップのファイルの中身を読む。戻り値: { ok, data, savedAt, error }
function parseBackupText(text) {
    let obj = null;
    try { obj = JSON.parse(String(text || '')); } catch (e) { return { ok: false, error: 'バックアップのファイルとして読めませんでした（JSON ではありません）' }; }
    if (!obj || typeof obj !== 'object' || obj.app !== BACKUP_APP_ID || obj.kind !== 'backup' || !obj.data || typeof obj.data !== 'object') {
        return { ok: false, error: 'このツールのバックアップのファイルではありません' };
    }
    if (typeof obj.version !== 'number' || obj.version > BACKUP_FORMAT_VERSION) {
        return { ok: false, error: '新しい版のツールで作ったバックアップのため、読めません' };
    }
    return { ok: true, data: obj.data, savedAt: typeof obj.savedAt === 'number' ? obj.savedAt : 0 };
}

// バックアップのデッキ1つを、使える形にそろえる（壊れていたら null）
function sanitizeBackupDeck(deck) {
    if (!deck || typeof deck !== 'object' || typeof deck.list !== 'string') return null;
    const out = { name: String(deck.name || '名前のないデッキ'), list: deck.list, candidate: typeof deck.candidate === 'string' ? deck.candidate : '' };
    if (deck.customCardData && typeof deck.customCardData === 'object' && !Array.isArray(deck.customCardData)) out.customCardData = deck.customCardData;
    if (typeof deck.rolesRuleVersion === 'number') out.rolesRuleVersion = deck.rolesRuleVersion;
    if (Array.isArray(deck.ownedCards)) out.ownedCards = normalizeOwnedCards(deck.ownedCards);
    return out;
}

// 今のデッキ一覧に、バックアップのデッキを足す（今のデッキは消さない・書き換えない）。
// 同じ id で内容（名前・リスト・候補）も同じなら何もしない。同じ id で内容が違うデッキは、別の id で「（復元）」として足す。
// 戻り値: { decks, idMap（バックアップの id → 取り込んだ先の id）, added, same }
function mergeBackupDecks(current, incoming) {
    const decks = Object.assign({}, current || {});
    const idMap = {};
    let added = 0;
    let same = 0;
    const sameDeck = (a, b) => a.name === b.name && a.list === b.list && (a.candidate || '') === (b.candidate || '');
    Object.keys(incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {}).forEach(id => {
        const deck = sanitizeBackupDeck(incoming[id]);
        if (!deck) return;
        if (!decks[id]) { decks[id] = deck; idMap[id] = id; added++; return; }
        if (sameDeck(decks[id], deck)) { idMap[id] = id; same++; return; }
        // すでに「（復元）」として取り込んだ同じ内容のデッキがあれば、もう一度は足さない
        const restoredName = deck.name + '（復元）';
        const existing = Object.keys(decks).find(k => sameDeck(decks[k], Object.assign({}, deck, { name: restoredName })));
        if (existing) { idMap[id] = existing; same++; return; }
        let n = 1;
        while (decks[id + '_r' + n]) n++;
        decks[id + '_r' + n] = Object.assign({}, deck, { name: restoredName });
        idMap[id] = id + '_r' + n;
        added++;
    });
    return { decks: decks, idMap: idMap, added: added, same: same };
}

// デッキの版を足す。取り込んだ先のデッキ（idMap）ごとに、今ある版とバックアップの版を版の id で合わせ、新しい順に max 個まで残す。
// 戻り値: { versions, added }
function mergeBackupVersions(current, incoming, idMap, max) {
    const versions = Object.assign({}, current || {});
    let added = 0;
    Object.keys(incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {}).forEach(id => {
        const target = idMap[id];
        if (!target || !Array.isArray(incoming[id])) return;
        const list = Array.isArray(versions[target]) ? versions[target].slice() : [];
        incoming[id].forEach(v => {
            if (!v || typeof v !== 'object' || !v.id || typeof v.list !== 'string' || list.some(x => x && x.id === v.id)) return;
            list.push(v);
            added++;
        });
        list.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
        if (list.length > 0) versions[target] = list.slice(0, max);
    });
    return { versions: versions, added: added };
}

// カード情報のキャッシュを足す。今あるカードは書き換えず、無いカードだけ足す。戻り値: { cache, added }
function mergeBackupCardCache(current, incoming) {
    const cache = Object.assign({}, current || {});
    let added = 0;
    Object.keys(incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {}).forEach(name => {
        const entry = incoming[name];
        if (cache[name] || !entry || typeof entry !== 'object') return;
        cache[name] = entry;
        added++;
    });
    return { cache: cache, added: added };
}

// =========================================================================
// 足りない枠を埋めるカードを探す
// =========================================================================
// 枠ごとの、Scryfall での探し方（Scryfall がカードに付けている分類を使う）。シナジー枠はデッキごとに違うので探せない。
// note は結果に添える注意書き
const ROLE_SEARCH_QUERIES = {
    land: { query: 't:land -t:basic', note: '基本でない土地' },
    ramp: { query: 'otag:ramp -t:land', note: '' },
    draw: { query: 'otag:draw', note: '' },
    removal_single: { query: 'otag:removal -otag:board-wipe', note: '' },
    removal_board: { query: 'otag:board-wipe', note: '' },
    wincon: { query: 'otag:win-condition', note: '「ゲームに勝利する」と書かれた特殊勝利のカードだけを探します' }
};

// 枠 role のカードを、固有色 identity（'ur' など。無色は 'c'）に収まる範囲で、統率者戦での採用が多い順に探す検索語。
// 探せない枠なら空文字
function buildRoleSearchQuery(role, identity, japaneseOnly) {
    const conf = ROLE_SEARCH_QUERIES[role];
    const id = String(identity || '').toLowerCase().replace(/[^wubrgc]/g, '');
    if (!conf || !id) return '';
    return conf.query + (japaneseOnly ? ' lang:ja' : '') + ' id<=' + id + ' f:commander order:edhrec';
}

// -------------------------------------------------------------------------
// デッキが出すトークンなどの一覧（deck-tokens.js が Scryfall の「関連カード」を取りに行く）
// -------------------------------------------------------------------------
// ルール文（英語のオラクルテキスト）にこの語があるカードだけを調べる。全カードを問い合わせないようにするため
const TOKEN_TEXT_PATTERN = /token|emblem|monarch|initiative|dungeon|the ring|daybound|nightbound|city's blessing/i;
// Scryfall の関連カードのうち、トークン以外で一覧に出すもの（紋章、ダンジョン、「統治者」などの補助カード）
const TOKEN_HELPER_TYPE_PATTERN = /^(Emblem|Dungeon|Card)\b/;

// トークンなどを出すかもしれないカードの名前。カード情報が未取得のカードは判断できないので unknown に分ける
function tokenSourceNames(commander, cards) {
    const names = [];
    const unknown = [];
    [commander].concat(cards || []).forEach(c => {
        if (!c || !c.name || c.isToken || names.includes(c.name) || unknown.includes(c.name)) return;
        if (!hasCardData(c) || !c.oracleText) {
            // 基本土地と、ルール文の無い土地は調べない
            if (!c.isLand && !BASIC_LAND_NAMES.includes(c.name)) unknown.push(c.name);
            return;
        }
        if (TOKEN_TEXT_PATTERN.test(c.oracleText)) names.push(c.name);
    });
    return { names: names, unknown: unknown };
}

// Scryfall のカードが持つ関連カード（all_parts）から、トークン・紋章などを取り出す
function relatedTokenPartsOf(cardData) {
    const parts = cardData && Array.isArray(cardData.all_parts) ? cardData.all_parts : [];
    return parts.filter(p => p && p.id && p.id !== cardData.id &&
        (p.component === 'token' || (p.component === 'combo_piece' && TOKEN_HELPER_TYPE_PATTERN.test(p.type_line || ''))))
        .map(p => ({ id: p.id, name: p.name || '', typeLine: p.type_line || '' }));
}

// Scryfall のトークン1枚を、一覧に出す形にする。両面のトークンは partName に合う面を使う
function tokenInfoFromScryfall(cardData, partName) {
    const faces = Array.isArray(cardData.card_faces) ? cardData.card_faces : [];
    const face = faces.find(f => f && f.name === partName) || (faces.length && !cardData.image_uris ? faces[0] : null);
    const src = face || cardData;
    const image = (src.image_uris && (src.image_uris.normal || src.image_uris.small)) ||
        (cardData.image_uris && (cardData.image_uris.normal || cardData.image_uris.small)) || '';
    const hasPt = src.power !== undefined && src.power !== null && src.toughness !== undefined && src.toughness !== null;
    return {
        name: src.name || cardData.name || partName || '',
        typeLine: src.type_line || cardData.type_line || '',
        pt: hasPt ? src.power + '/' + src.toughness : '',
        colors: Array.isArray(src.colors) ? [...src.colors] : (Array.isArray(cardData.colors) ? [...cardData.colors] : []),
        text: src.oracle_text || '',
        imageUrl: image
    };
}

// トークンの名前の日本語。Scryfall の関連カードは英語名しか持たないので、よく出るものだけ対応表を持つ。
// 名前がそのまま載っているもの（宝物など）と、クリーチャー・タイプを並べた名前（「Frog Lizard」など）を訳す
const TOKEN_NAME_JA = {
    'Treasure': '宝物', 'Clue': '手掛かり', 'Food': '食物', 'Blood': '血', 'Map': '地図', 'Powerstone': 'パワーストーン', 'Gold': '金',
    'Incubator': '培養器', 'Shard': '欠片', 'The Monarch': '統治者', 'The Initiative': 'イニシアチブ', "City's Blessing": '都市の承認', 'The Ring': '指輪'
};
const TOKEN_TYPE_JA = {
    Advisor: 'アドバイザー', Alien: 'エイリアン', Ally: '同盟者', Angel: '天使', Ape: '類人猿', Archer: '射手', Army: '軍団', Artificer: '工匠',
    Assassin: '暗殺者', Avatar: 'アバター', Badger: 'アナグマ', Bard: 'バード', Bat: 'コウモリ', Bear: '熊', Beast: 'ビースト', Berserker: '狂戦士',
    Bird: '鳥', Boar: '猪', Cat: '猫', Centaur: 'ケンタウルス', Citizen: '市民', Cleric: 'クレリック', Clown: '道化師',
    Construct: '構築物', Crab: 'カニ', Crocodile: 'クロコダイル', Demon: 'デーモン', Detective: '探偵', Devil: 'デビル', Dinosaur: '恐竜',
    Djinn: 'ジン', Dog: '犬', Dragon: 'ドラゴン', Drake: 'ドレイク', Druid: 'ドルイド', Dryad: 'ドライアド', Dwarf: 'ドワーフ', Eldrazi: 'エルドラージ',
    Elemental: 'エレメンタル', Elephant: '象', Elf: 'エルフ', Elk: '大鹿', Faerie: 'フェアリー', Fish: '魚', Fox: '狐',
    Fractal: 'フラクタル', Frog: 'カエル', Fungus: 'ファンガス', Gargoyle: 'ガーゴイル', Germ: '細菌', Giant: '巨人', Gnome: 'ノーム', Goat: 'ヤギ',
    Goblin: 'ゴブリン', God: '神', Golem: 'ゴーレム', Gremlin: 'グレムリン', Griffin: 'グリフィン', Halfling: 'ハーフリング',
    Harpy: 'ハーピー', Hippo: 'カバ', Homunculus: 'ホムンクルス', Horror: 'ホラー', Horse: '馬', Human: '人間', Hydra: 'ハイドラ',
    Illusion: 'イリュージョン', Imp: 'インプ', Inkling: '墨獣', Insect: '昆虫', Kavu: 'カヴー', Kithkin: 'キスキン', Knight: '騎士', Kobold: 'コボルド',
    Kor: 'コー', Kraken: 'クラーケン', Leviathan: 'リバイアサン', Lizard: 'トカゲ', Mercenary: '傭兵', Merfolk: 'マーフォーク', Minotaur: 'ミノタウルス',
    Mite: 'ダニ', Monk: 'モンク', Monkey: '猿', Mouse: 'ハツカネズミ', Myr: 'マイア', Nightmare: 'ナイトメア', Ninja: '忍者', Noble: '貴族',
    Nymph: 'ニンフ', Octopus: 'タコ', Ogre: 'オーガ', Ooze: 'ウーズ', Orc: 'オーク', Otter: 'カワウソ', Ox: '雄牛', Peasant: '農民',
    Pegasus: 'ペガサス', Pest: '邪魔者', Phoenix: 'フェニックス', Phyrexian: 'ファイレクシアン', Pilot: '操縦士',
    Pirate: '海賊', Plant: '植物', Rabbit: '兎', Raccoon: 'アライグマ', Rat: 'ネズミ', Rebel: 'レベル',
    Rhino: 'サイ', Robot: 'ロボット', Rogue: 'ならず者', Samurai: '侍', Saproling: '苗木', Satyr: 'サテュロス', Scarecrow: 'カカシ', Scion: '末裔',
    Scout: 'スカウト', Serpent: '海蛇', Servo: '霊気装置', Shade: 'シェイド', Shaman: 'シャーマン', Shapeshifter: '多相の戦士', Shark: 'サメ',
    Sheep: '羊', Skeleton: 'スケルトン', Sliver: 'スリヴァー', Snake: '蛇', Soldier: '兵士', Spawn: '落とし子', Specter: 'スペクター',
    Sphinx: 'スフィンクス', Spider: '蜘蛛', Spirit: 'スピリット', Squid: 'イカ', Squirrel: 'リス',
    Thopter: '飛行機械', Thrull: 'スラル', Treefolk: 'ツリーフォーク', Troll: 'トロール', Turtle: '海亀', Unicorn: 'ユニコーン', Vampire: '吸血鬼',
    Vedalken: 'ヴィダルケン', Wall: '壁', Warlock: '邪術師', Warrior: '戦士', Weird: '奇魔', Whale: '鯨', Wizard: 'ウィザード', Wolf: '狼',
    Wraith: 'レイス', Wurm: 'ワーム', Zombie: 'ゾンビ'
};
const TOKEN_COLOR_JA = { W: '白', U: '青', B: '黒', R: '赤', G: '緑' };

// 対応表にある名前は日本語にし、無いものは英語のまま返す（一部だけ訳した名前にはしない）
function tokenNameJa(name) {
    const text = String(name || '');
    if (Object.prototype.hasOwnProperty.call(TOKEN_NAME_JA, text)) return TOKEN_NAME_JA[text];
    const emblem = /^(.+) Emblem$/.exec(text);
    if (emblem) return emblem[1] + ' の紋章';
    const words = text.split(' ');
    if (words.length > 0 && words.every(w => Object.prototype.hasOwnProperty.call(TOKEN_TYPE_JA, w))) return words.map(w => TOKEN_TYPE_JA[w]).join('・');
    return text;
}

// 一覧やトークン生成の候補に出す短い呼び名（例: 「1/1 エレメンタル」）
function tokenLabelOf(token) {
    return (token.pt ? token.pt + ' ' : '') + tokenNameJa(token.name);
}

// 一人回しのトークン生成に出す候補（紋章などの補助カードは除く）。
// 呼び名が重なるもの（色違いの 1/1 兵士など）は色を添えて見分け、それでも重なれば先のものだけ残す
function deckTokenPresets(list) {
    const tokens = (list || []).filter(t => /^Token\b/.test(t.typeLine));
    const count = {};
    tokens.forEach(t => { count[tokenLabelOf(t)] = (count[tokenLabelOf(t)] || 0) + 1; });
    const used = new Set();
    const presets = [];
    tokens.forEach(t => {
        let name = tokenLabelOf(t);
        if (count[name] > 1) name += '（' + ((t.colors || []).map(c => TOKEN_COLOR_JA[c] || '').join('') || '無色') + '）';
        if (used.has(name)) return;
        used.add(name);
        presets.push({ name: name, imageUrl: t.imageUrl || '', typeLine: t.typeLine, text: t.text || '' });
    });
    return presets;
}

// 同じトークンかどうかを見分ける鍵。名前が同じでも、サイズ・色・能力が違えば別物として並べる
function tokenIdentityKey(token) {
    return [token.name, token.typeLine, token.pt, (token.colors || []).join(''), token.text].join('|');
}

// sources: [{ name: デッキのカード名, partIds: [関連カードの id] }]、tokensById: id -> tokenInfoFromScryfall の結果。
// 同じトークンは1つにまとめ、出すカードを並べる。クリーチャー、それ以外のトークン、紋章などの順
function buildDeckTokenList(sources, tokensById) {
    const byKey = new Map();
    (sources || []).forEach(s => {
        (s.partIds || []).forEach(id => {
            const token = tokensById[id];
            if (!token) return;
            const key = tokenIdentityKey(token);
            if (!byKey.has(key)) byKey.set(key, { ...token, sources: [] });
            const entry = byKey.get(key);
            if (!entry.sources.includes(s.name)) entry.sources.push(s.name);
        });
    });
    const rank = (t) => !/^Token\b/.test(t.typeLine) ? 2 : (/Creature/.test(t.typeLine) ? 0 : 1);
    return [...byKey.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.pt.localeCompare(b.pt));
}

// トークンなどの一覧のうち、そのカードが出すもの（絵があるものだけ）。一覧が未取得（null）なら空
function tokensForCard(list, cardName) {
    return (list || []).filter(t => t.imageUrl && (t.sources || []).includes(cardName));
}

// 準備物としてコピーする文面
function deckTokenListText(list) {
    return (list || []).map(t => tokenLabelOf(t) + '（' + t.typeLine + '）: ' + t.sources.join('、')).join('\n');
}

// ---- サーチ（ライブラリーから探すカード）と、その対象 ----
// ルール文（英語）の「search your library for ～ card」を読んで、探せる条件を取り出す。問い合わせはしない
const TUTOR_TYPE_JA = { creature: 'クリーチャー', artifact: 'アーティファクト', enchantment: 'エンチャント', land: '土地', instant: 'インスタント', sorcery: 'ソーサリー', planeswalker: 'プレインズウォーカー', battle: 'バトル', permanent: 'パーマネント' };
const TUTOR_SUPER_JA = { basic: '基本', legendary: '伝説の', snow: '氷雪の' };
const TUTOR_COLOR_WORDS = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const TUTOR_SUBTYPE_JA = { Plains: '平地', Island: '島', Swamp: '沼', Mountain: '山', Forest: '森', Equipment: '装備品', Aura: 'オーラ', Vehicle: '機体', Gate: '門', Desert: '砂漠', Saga: '英雄譚', Curse: '呪い', Cave: '洞窟', Arcane: '秘儀', Trap: '罠' };
const TUTOR_BASIC_LAND_TYPES = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];
const TUTOR_COUNT_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };
const TUTOR_DESTINATIONS = [[/onto the battlefield tapped/, '戦場（タップ状態）'], [/onto the battlefield(?! tapped)/, '戦場'], [/into your hand/, '手札'], [/on top/, '山札の上'], [/into your graveyard/, '墓地'], [/\bexile\b/, '追放']];
// 「X is 2 plus the sacrificed creature's mana value」のような、X の決まり方の説明
const TUTOR_X_HINTS = [[/x is 2 plus the sacrificed creature's mana value/, '生け贄にしたクリーチャーのマナ総量＋2'], [/x is 1 plus the sacrificed creature's mana value/, '生け贄にしたクリーチャーのマナ総量＋1']];

// 「a basic land card」のような1つの条件を読む。読めない語があれば unparsed（対象は出さず、原文を見せる）
function parseTutorSpec(desc, selfCard) {
    const spec = { raw: desc.trim(), count: '', supers: [], colors: [], colorless: false, multicolored: false, nots: [], alts: [], mv: null, mvVar: '', named: '', notes: [], unparsed: false };
    let rest = spec.raw;
    const qty = /^(up to (\w+)|any number of|an?|one|two|three|four|five|x)\s+/i.exec(rest);
    if (qty) {
        const upTo = qty[2] ? qty[2].toLowerCase() : '';
        const n = TUTOR_COUNT_WORDS[(upTo || qty[1]).toLowerCase()];
        if (/^any number/i.test(qty[1])) spec.count = '好きな枚数';
        else if (upTo) spec.count = '最大' + (n || upTo.toUpperCase()) + '枚';
        else if (n > 1) spec.count = n + '枚';
        else if (/^x$/i.test(qty[1])) spec.count = 'X枚';
        rest = rest.slice(qty[0].length);
    }
    const m = /^(.*?)\bcards?\b(.*)$/.exec(rest);
    if (!m) { spec.unparsed = true; return spec; }

    let cur = [];
    const closeAlt = () => { if (cur.length > 0) spec.alts.push(cur); cur = []; };
    m[1].replace(/,/g, ' or ').split(/\s+/).filter(Boolean).forEach(word => {
        const w = word.toLowerCase();
        const non = /^non-?(.+)$/.exec(w);
        if (w === 'or' || w === 'and/or') closeAlt();
        else if (TUTOR_TYPE_JA[w]) cur.push(w);
        else if (TUTOR_SUPER_JA[w]) spec.supers.push(w);
        else if (TUTOR_COLOR_WORDS[w]) spec.colors.push(TUTOR_COLOR_WORDS[w]);
        else if (w === 'colorless') spec.colorless = true;
        else if (w === 'multicolored') spec.multicolored = true;
        else if (non && (TUTOR_TYPE_JA[non[1]] || TUTOR_SUPER_JA[non[1]])) spec.nots.push(non[1]);
        else if (non && /^non-?[A-Z]/.test(word)) spec.nots.push(word.replace(/^non-?/, ''));
        else if (/^[A-Z][A-Za-z'-]*$/.test(word)) cur.push(word);
        else spec.unparsed = true;
    });
    closeAlt();

    let tail = m[2].trim().replace(/^and\/or\s*$/, '');
    const mv = /^with mana value (\d+|x) or (less|greater)\b/i.exec(tail);
    const mvEq = /^with mana value (\d+)\b/i.exec(tail);
    const mvCost = /^with mana cost \{0\} or \{1\}/i.exec(tail);
    const mvSame = /^with the same mana value as (?:this card|this spell)/i.exec(tail);
    const named = /^named (.+)$/i.exec(tail);
    // X は唱え方で変わるので、ここでは絞らない（画面で X を入れて絞れるようにする）
    if (mv && /^x$/i.test(mv[1])) spec.mvVar = mv[2] === 'less' ? 'le' : 'ge';
    else if (mv) spec.mv = { op: mv[2] === 'less' ? 'le' : 'ge', n: Number(mv[1]) };
    else if (mvEq) spec.mv = { op: 'eq', n: Number(mvEq[1]) };
    else if (mvCost) spec.mv = { op: 'le', n: 1 };
    else if (mvSame && selfCard) spec.mv = { op: 'eq', n: selfCard.cmc };
    else if (named) spec.named = named[1].trim();
    else if (tail && !/^(with different names|from among)/i.test(tail)) spec.notes.push('ほかの条件: ' + tail);
    return spec;
}

function tutorSpecIsAny(spec) {
    return !spec.unparsed && spec.alts.length === 0 && spec.supers.length === 0 && spec.colors.length === 0 && !spec.colorless && !spec.multicolored &&
        spec.nots.length === 0 && !spec.mv && !spec.mvVar && !spec.named && spec.notes.length === 0;
}

// 条件の日本語の呼び名（例: 「基本土地」「アーティファクトかエンチャント」「クリーチャー（マナ総量3以下）」）
function tutorSpecLabel(spec) {
    if (spec.unparsed) return spec.raw;
    if (spec.named) return '「' + spec.named + '」という名前のカード';
    const wordJa = (w) => TUTOR_TYPE_JA[w] || TUTOR_SUBTYPE_JA[w] || (Object.prototype.hasOwnProperty.call(TOKEN_TYPE_JA, w) ? TOKEN_TYPE_JA[w] : w);
    const onlyLand = spec.alts.length === 1 && spec.alts[0].length === 1 && spec.alts[0][0] === 'land';
    const nots = spec.nots.map(w => TUTOR_SUPER_JA[w] ? TUTOR_SUPER_JA[w].replace(/の$/, '') : wordJa(w));
    let label = nots.length > 1 ? nots.join('でも') + 'でもない' : nots.length === 1 ? nots[0] + 'でない' : '';
    if (spec.colors.length > 0) label += spec.colors.map(c => TOKEN_COLOR_JA[c]).join('か') + 'の';
    if (spec.colorless) label += '無色の';
    if (spec.multicolored) label += '多色の';
    label += spec.supers.map(w => (w === 'basic' && !onlyLand) ? '基本の' : TUTOR_SUPER_JA[w]).join('');
    label += spec.alts.length > 0 ? spec.alts.map(alt => alt.map(wordJa).join('・')).join('か') : 'カード';
    if (spec.mv) label += '（マナ総量' + spec.mv.n + (spec.mv.op === 'le' ? '以下' : spec.mv.op === 'ge' ? '以上' : '') + '）';
    if (spec.mvVar) label += '（マナ総量X' + (spec.mvVar === 'le' ? '以下' : '以上') + '）';
    return label;
}

// 土地しか探せない条件か（フェッチランドなどを分けて並べるため）
function tutorSpecIsLandOnly(spec) {
    if (spec.unparsed || spec.named) return false;
    if (spec.supers.includes('basic')) return true;
    return spec.alts.length > 0 && spec.alts.every(alt => alt.some(w => w === 'land' || TUTOR_BASIC_LAND_TYPES.includes(w)));
}

// ライブラリーにあるカードとして条件に合うか。両面カードは第1面で判定する
function tutorSpecMatches(spec, card) {
    if (spec.unparsed || !card) return false;
    if (spec.named) return String(card.name).toLowerCase() === spec.named.toLowerCase();
    const words = String(card.typeLine || '').split(' // ')[0].toLowerCase().split(/[^a-z'-]+/).filter(Boolean);
    const has = (w) => w === 'permanent' ? !(words.includes('instant') || words.includes('sorcery')) : words.includes(String(w).toLowerCase());
    if (spec.alts.length > 0 && !spec.alts.some(alt => alt.every(has))) return false;
    if (!spec.supers.every(has)) return false;
    if (spec.nots.some(has)) return false;
    const colors = cardCostColors(card.manaCost);
    if (spec.colors.length > 0 && !spec.colors.some(c => colors.includes(c))) return false;
    if (spec.colorless && colors.length > 0) return false;
    if (spec.multicolored && colors.length < 2) return false;
    if (spec.mv) {
        // 土地にはマナ総量の条件が付かないのが普通だが、付いていれば 0 として比べる
        const cmc = card.cmc || 0;
        if (spec.mv.op === 'le' && cmc > spec.mv.n) return false;
        if (spec.mv.op === 'ge' && cmc < spec.mv.n) return false;
        if (spec.mv.op === 'eq' && cmc !== spec.mv.n) return false;
    }
    return true;
}

// カード1枚の「探す」効果。自分のライブラリーを探すものだけ（相手に探させる除去などは数えない）。
// 戻り値: [{ specs: [条件…]（どれかに合えば探せる）, dest: 行き先, from: 探す場所（ライブラリー以外も探せるとき）, xHint: X の決まり方 }]
function tutorClausesOf(card) {
    const text = String((card && card.oracleText) || '');
    const clauses = [];
    const seen = [];
    const add = (desc, after, zones) => {
        const cut = /,? (?:and |then )?(?:reveal|put|exile|shuffle|cast)s?\b|, then\b|, where\b/i.exec(desc);
        const head = (cut ? desc.slice(0, cut.index) : desc).trim();
        const follow = ((cut ? desc.slice(cut.index) : '') + ' ' + (after || '')).toLowerCase();
        if (!head || seen.includes(head.toLowerCase())) return;
        seen.push(head.toLowerCase());
        const specs = head.split(/(?:,? and\/or|,? and|,? or|,) (?=(?:an?|up to \w+|one|two|three) )/i).map(d => parseTutorSpec(d, card));
        let dest = '';
        let at = Infinity;
        TUTOR_DESTINATIONS.forEach(([re, label]) => {
            const hit = re.exec(follow);
            if (hit && hit.index < at) { at = hit.index; dest = label; }
        });
        // 「土地なら戦場、そうでなければ手札」のように行き先が分かれるものは、両方を並べる
        const split = /put (?:it|that card) (onto the battlefield(?: tapped)?|into your hand) if it's an? (\w+) card\. otherwise, put (?:it|that card) (onto the battlefield(?: tapped)?|into your hand)/.exec(follow);
        const destOf = (phrase) => (TUTOR_DESTINATIONS.find(([re]) => re.test(phrase)) || [null, ''])[1];
        if (split && TUTOR_TYPE_JA[split[2]]) {
            dest = TUTOR_TYPE_JA[split[2]] + 'は' + destOf(split[1]) + '、それ以外は' + destOf(split[3]);
        } else if (/\botherwise\b/.test(follow)) {
            dest = TUTOR_DESTINATIONS.map(([re, label]) => ({ at: follow.search(re), label: label })).filter(d => d.at >= 0).sort((x, y) => x.at - y.at).map(d => d.label).join('か');
        }
        const z = String(zones || '').toLowerCase();
        const from = /graveyard/.test(z) ? (/hand/.test(z) ? 'ライブラリー・墓地・手札' : 'ライブラリーか墓地') : '';
        const hint = TUTOR_X_HINTS.find(([re]) => re.test(follow));
        clauses.push({ specs: specs, dest: dest, from: from, xHint: hint ? hint[1] : '' });
    };
    const re = /(?:search(?:es)? your library|each player searches their library)((?:[^.]{0,40}?)?) for ([^.]+)(?=\.?([^.]*\.?[^.]*))/gi;
    let m;
    while ((m = re.exec(text)) !== null) add(m[2], m[3], m[1]);
    // 注釈文の無い「～サイクリング」
    if (clauses.length === 0) {
        const cyc = /\b(Basic land|[A-Z][a-z]+)cycling\b/.exec(text);
        if (cyc) add('a ' + (cyc[1] === 'Basic land' ? 'basic land' : cyc[1]) + ' card', 'into your hand');
    }
    return clauses;
}

// デッキのサーチカードと、それぞれがデッキの中から探せるカード。
// 統率者は探す側には入れるが、探される側には入れない（ライブラリーに無いため）。
// 戻り値: { tutors: [{ card, landOnly, clauses: [{ label, count, dest, from, mvVar, xHint, any, unparsed, named, notes, targets: [{ card, count }] }] }], unknown: [未取得のカード名] }
function buildDeckTutorList(commander, deck) {
    const cards = (deck || []).filter(c => c && !c.isToken);
    const known = cards.filter(c => hasCardData(c));
    const unknown = [];
    cards.forEach(c => { if (!hasCardData(c) && !c.isLand && !BASIC_LAND_NAMES.includes(c.name) && !unknown.includes(c.name)) unknown.push(c.name); });
    const tutors = [];
    const seen = [];
    [commander].concat(cards).forEach(c => {
        if (!c || !c.name || seen.includes(c.name) || !hasCardData(c)) return;
        seen.push(c.name);
        const clauses = tutorClausesOf(c).map(cl => {
            const any = cl.specs.some(tutorSpecIsAny);
            const byName = new Map();
            if (!any) {
                known.forEach(t => {
                    if (t.uid === c.uid || !cl.specs.some(s => tutorSpecMatches(s, t))) return;
                    if (!byName.has(t.name)) byName.set(t.name, { card: t, count: 0 });
                    byName.get(t.name).count++;
                });
            }
            const notes = [];
            cl.specs.forEach(s => s.notes.forEach(n => { if (!notes.includes(n)) notes.push(n); }));
            return {
                label: cl.specs.map(tutorSpecLabel).join('、または '),
                count: (cl.specs.find(s => s.count) || { count: '' }).count,
                dest: cl.dest,
                from: cl.from,
                // マナ総量が X で決まる条件（'le' / 'ge'）。対象は絞らずに並べ、画面で X を入れて絞る
                mvVar: (cl.specs.find(s => s.mvVar) || { mvVar: '' }).mvVar,
                xHint: cl.xHint,
                any: any,
                unparsed: cl.specs.every(s => s.unparsed),
                // 名前で探す効果。カード名が日本語のデッキでは照らし合わせられない
                named: cl.specs.some(s => s.named),
                landOnly: cl.specs.every(tutorSpecIsLandOnly),
                notes: notes,
                targets: [...byName.values()].sort((a, b) => (a.card.cmc - b.card.cmc) || a.card.name.localeCompare(b.card.name, 'ja'))
            };
        });
        if (clauses.length > 0) tutors.push({ card: c, landOnly: clauses.every(cl => cl.landOnly), clauses: clauses });
    });
    tutors.sort((a, b) => (a.landOnly - b.landOnly) || (a.card.isLand - b.card.isLand) || (a.card.cmc - b.card.cmc));
    return { tutors: tutors, unknown: unknown };
}

// コピー用の文面
function deckTutorListText(result) {
    return ((result && result.tutors) || []).map(t => t.card.name + '\n' + t.clauses.map(cl =>
        '  ' + cl.label + (cl.count ? '（' + cl.count + '）' : '') + (cl.from ? '［' + cl.from + 'から］' : '') + (cl.dest ? ' → ' + cl.dest : '') + ': ' +
        (cl.any ? 'デッキのどのカードでも' : cl.unparsed ? '（条件を読めませんでした）' : cl.targets.length === 0 ? (cl.named ? '（名前で探す効果）' : '対象なし') : cl.targets.map(x => x.card.name + (x.count > 1 ? ' ×' + x.count : '')).join('、'))
    ).join('\n')).join('\n');
}

// =========================================================================
// 所持チェック（持っているカードの印）
// =========================================================================
// 持っているカードは、デッキごとに、カード名（かっこ書きを除き、小文字にそろえたもの）の配列で覚える（デッキの ownedCards）。
// 同じカードでも、日本語名と英語名のように書き方が違うと別のカードとして扱う（名前だけで見分けているため）
function ownedCardKey(name) {
    return normalizeCardNameKey(name);
}

// 保存してあった値を、重複のない文字列の配列にそろえる（壊れていたら空）
function normalizeOwnedCards(value) {
    const out = [];
    (Array.isArray(value) ? value : []).forEach(v => {
        const key = typeof v === 'string' ? ownedCardKey(v) : '';
        if (key && !out.includes(key)) out.push(key);
    });
    return out;
}

// デッキのカード（統率者とメイン）を、持っている枚数と持っていないカードに分ける。
// ownedKeys は ownedCardKey の配列。戻り値: { total, owned, missing: [{ name, count }] }（missing はデッキの順）
function summarizeOwnedCards(cards, ownedKeys) {
    const keys = ownedKeys || [];
    const missing = [];
    let total = 0;
    let owned = 0;
    (cards || []).forEach(c => {
        if (!c || !c.name) return;
        total++;
        const key = ownedCardKey(c.name);
        if (keys.includes(key)) { owned++; return; }
        const hit = missing.find(m => m.key === key);
        if (hit) hit.count++;
        else missing.push({ key: key, name: c.name, count: 1 });
    });
    return { total: total, owned: owned, missing: missing.map(m => ({ name: m.name, count: m.count })) };
}

// 持っていないカードを、デッキリストと同じ「枚数 カード名」の行にする
function missingCardListText(missing) {
    return (missing || []).map(m => m.count + ' ' + m.name).join('\n');
}
