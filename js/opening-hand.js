// 初手7枚の確認と、キープの条件を満たす手札になる確率。

// -------------------------------------------------------------------------
// 初手7枚の確認（デッキ構築画面）
// -------------------------------------------------------------------------
const OPENING_HAND_SIZE = 7;
let openingHandCards = [];

function getDeckTotalCount() {
    return (masterCommander ? 1 : 0) + (masterDeck || []).length;
}

// 100枚そろっていないときの警告文。そろっていれば空文字
function getOpeningHandWarning() {
    const total = getDeckTotalCount();
    if (total === 100) return '';
    return 'デッキが100枚ではありません（現在 ' + total + '枚）。統率者を含めて100枚登録すると初手を確認できます';
}

function updateOpeningHandButton() {
    const btn = document.getElementById('openingHandBtn');
    if (!btn) return;
    const warning = getOpeningHandWarning();
    btn.style.display = getDeckTotalCount() > 0 ? '' : 'none';
    btn.classList.toggle('is-disabled', !!warning);
    btn.setAttribute('aria-disabled', warning ? 'true' : 'false');
    btn.title = warning || '統率者を除く99枚から、初手7枚をランダムに引いて表示します';
    if (!btn.dataset.hoverBound) {
        // グレーアウト中はカーソルを乗せただけでも警告を出す
        btn.dataset.hoverBound = '1';
        btn.addEventListener('mouseenter', () => {
            const w = getOpeningHandWarning();
            if (w) showToast(w, 'warn');
        });
    }
}

function openOpeningHand() {
    const warning = getOpeningHandWarning();
    if (warning) { showToast(warning, 'warn'); return; }
    const modal = document.getElementById('openingHandModal');
    if (!modal) return;
    // 先に表示してから並べる（引き直しボタンの位置決めに実際の配置が必要なため）
    modal.classList.add('show');
    drawOpeningHand();
}

function closeOpeningHand() {
    const modal = document.getElementById('openingHandModal');
    if (modal) modal.classList.remove('show');
}

// 統率者を除くメインデッキから、重複なしで7枚を無作為に選んで表示する
function drawOpeningHand() {
    const pool = (masterDeck || []).map(c => createSafeCardObject(c));
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    openingHandCards = pool.slice(0, OPENING_HAND_SIZE);
    renderOpeningHand();
}

// 右上の引き直しボタン用: アイコンを1回転させてから引き直す
function redrawOpeningHand() {
    const btn = document.getElementById('openingHandRedrawBtn');
    if (btn) {
        btn.classList.remove('spin');
        void btn.offsetWidth;
        btn.classList.add('spin');
    }
    drawOpeningHand();
}

// 引き直しボタンを「閉じる」ボタンと一番右のカードのちょうど中間に置く
function positionOpeningHandRedrawButton() {
    const btn = document.getElementById('openingHandRedrawBtn');
    const stage = btn ? btn.parentElement : null;
    const closeBtn = document.getElementById('openingHandCloseBtn');
    const cards = document.querySelectorAll('#openingHandGrid .opening-hand-card');
    const last = cards[cards.length - 1];
    if (!btn || !stage || !closeBtn || !last || !isModalOpen('openingHandModal')) return;

    const stageRect = stage.getBoundingClientRect();
    const closeRect = closeBtn.getBoundingClientRect();
    const cardRect = last.getBoundingClientRect();
    const size = btn.offsetWidth;
    // 横: 「閉じる」の中心と、一番右のカードの右上あたりの中間
    const cx = (closeRect.left + closeRect.width / 2 + cardRect.right - cardRect.width * 0.2) / 2;
    // 縦: 見出し下の線（stage の上端）と、一番右のカードの右上の角の中間。
    // カードは右に傾いているので、右上の角は外接矩形の上端より「幅 × sin(傾き)」だけ下にある
    const angle = Math.abs(parseFloat(last.style.getPropertyValue('--oh-a')) || 0) * Math.PI / 180;
    const cornerY = cardRect.top + (cardRect.width > 0 ? last.offsetWidth * (stageRect.width / (stage.offsetWidth || 1)) * Math.sin(angle) : 0);
    const cy = (stageRect.top + cornerY) / 2;
    // 開いた直後は表示アニメーションで全体が少し縮小されているので、その倍率を割り戻す
    // （割り戻さないと、開いた直後と引き直した後でボタンの位置がずれる）
    const scale = (stage.offsetWidth > 0 && stageRect.width > 0) ? stageRect.width / stage.offsetWidth : 1;
    const left = Math.min(Math.max((cx - stageRect.left) / scale - size / 2, 6), stage.offsetWidth - size - 6);
    const top = Math.max((cy - stageRect.top) / scale - size / 2, 6);
    btn.style.left = left + 'px';
    btn.style.top = top + 'px';
    btn.style.right = 'auto';
}

function renderOpeningHand() {
    const grid = document.getElementById('openingHandGrid');
    const info = document.getElementById('openingHandInfo');
    if (!grid) return;
    grid.innerHTML = '';

    const viewerItems = openingHandCards.filter(c => c.imageUrl).map(c => ({
        name: c.name, imageUrl: c.imageUrl,
        backName: c.backFace ? (c.backFace.name || '') : '', backImageUrl: c.backFace ? (c.backFace.imageUrl || '') : ''
    }));

    const caption = document.getElementById('openingHandCaption');
    const hintText = 'カードにカーソルを乗せると手前に出ます。クリックで拡大';
    const setCaption = (text) => {
        if (!caption) return;
        caption.innerText = text || hintText;
        caption.classList.toggle('hint', !text);
    };
    setCaption('');

    // 扇状に並べる: 中央を基準に左右へ傾け、端のカードほど少し下げる
    const mid = (openingHandCards.length - 1) / 2;
    let imageIndex = 0;
    openingHandCards.forEach((c, i) => {
        const offset = i - mid;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'opening-hand-card';
        cell.setAttribute('aria-label', c.name);
        cell.style.setProperty('--oh-a', (offset * 5) + 'deg');
        cell.style.setProperty('--oh-y', 'calc(var(--oh-w) * ' + (offset * offset * 0.014).toFixed(4) + ')');
        cell.style.zIndex = String(i + 1);

        const inner = document.createElement('span');
        inner.className = 'oh-inner';
        if (c.imageUrl) {
            const img = document.createElement('img');
            // 大きく表示するので高解像度版を使い、読み込めなければ通常版に戻す
            const large = largeImageUrlOf(c.imageUrl);
            if (large) img.onerror = () => { img.onerror = null; img.src = c.imageUrl; };
            img.src = large || c.imageUrl;
            img.alt = c.name;
            img.draggable = false;
            inner.appendChild(img);
            // 同名カードが複数あっても、押したカードの位置から開く
            const idx = imageIndex++;
            cell.addEventListener('click', () => openCardViewer(viewerItems, idx));
        } else {
            const ph = document.createElement('span');
            ph.className = 'oh-placeholder';
            ph.innerText = '📷 画像未設定\n' + c.name;
            inner.appendChild(ph);
            cell.style.cursor = 'default';
        }
        cell.appendChild(inner);
        cell.addEventListener('mouseenter', () => setCaption(c.name));
        cell.addEventListener('focus', () => setCaption(c.name));
        cell.addEventListener('mouseleave', () => setCaption(''));
        cell.addEventListener('blur', () => setCaption(''));
        grid.appendChild(cell);
    });

    if (info) {
        const lands = openingHandCards.filter(c => classifyCardType(c.typeLine) === 'land').length;
        info.innerText = '統率者を除く' + (masterDeck || []).length + '枚からランダムに' + openingHandCards.length + '枚 ／ 土地 ' + lands + '枚・土地以外 ' + (openingHandCards.length - lands) + '枚';
    }
    renderKeepPanel();
    renderOpeningPlay();
    // 見出しの文言を入れ終えてから測る（先に測ると見出しの高さが変わってずれる）
    positionOpeningHandRedrawButton();
}

// -------------------------------------------------------------------------
// キープの条件と、条件を満たす手札になる確率
// -------------------------------------------------------------------------
// 条件はデッキをまたいで使い回すことが多いので、デッキごとではなく1つだけ覚える
const KEEP_CONDITIONS_KEY = 'edh_keep_conditions';
let keepConditions = null;

function getKeepConditions() {
    if (keepConditions) return keepConditions;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEEP_CONDITIONS_KEY) || 'null'); } catch (e) { saved = null; }
    keepConditions = normalizeKeepConditions(saved);
    return keepConditions;
}

function updateKeepConditions(list) {
    keepConditions = normalizeKeepConditions(list);
    try { localStorage.setItem(KEEP_CONDITIONS_KEY, JSON.stringify(keepConditions)); } catch (e) { /* 覚えられなくても今回は使える */ }
    renderKeepPanel();
    renderDrawOdds();
    if (isModalOpen('deckCompareModal')) renderDeckCompareTable();
}

// 条件の対象（'role:land' のような値）、下限、上限（'' は上限なし）を変える
function setKeepCondition(index, field, value) {
    const list = getKeepConditions().map(c => ({ ...c }));
    const cond = list[index];
    if (!cond) return;
    if (field === 'target') {
        const [by, key] = String(value).split(':');
        cond.by = by;
        cond.key = key;
        // 色の条件は枚数を使わない。ほかの条件に戻したときは 1枚以上から始める
        if (by === 'colors') { cond.min = 0; cond.max = null; }
        else if (cond.min === 0 && cond.max === null) cond.min = 1;
    } else if (field === 'min') {
        cond.min = parseInt(value, 10) || 0;
        if (cond.max !== null && cond.max < cond.min) cond.max = cond.min;
    } else if (field === 'max') {
        cond.max = value === '' ? null : parseInt(value, 10) || 0;
        if (cond.max !== null && cond.max < cond.min) cond.min = cond.max;
    }
    updateKeepConditions(list);
}

function addKeepCondition() {
    const list = getKeepConditions();
    if (list.length >= KEEP_CONDITIONS_MAX) return;
    updateKeepConditions(list.concat([{ by: 'role', key: 'draw', min: 1, max: null }]));
}

function removeKeepCondition(index) {
    updateKeepConditions(getKeepConditions().filter((c, i) => i !== index));
}

function resetKeepConditions() {
    updateKeepConditions(KEEP_CONDITIONS_DEFAULT);
}

function keepConditionTargetOptionsHtml(cond, colorsTaken) {
    const opt = (value, label, disabled) => '<option value="' + value + '"' + (value === cond.by + ':' + cond.key ? ' selected' : '') + (disabled ? ' disabled' : '') + '>' + label + '</option>';
    // 色の条件は1つまで（ほかの行で使っていたら選べない）
    return '<optgroup label="色">' + opt('colors:commander', '土地で統率者の色をすべて出せる', colorsTaken && cond.by !== 'colors') + '</optgroup>' +
        '<optgroup label="枠">' + Object.keys(archetypeConfig).map(k => opt('role:' + k, archetypeConfig[k].label)).join('') + '</optgroup>' +
        '<optgroup label="種別">' + DRAW_ODDS_TYPE_KEYS.filter(k => k !== 'other').map(k => opt('type:' + k, DECK_GROUP_TYPE_LABELS[k])).join('') + '</optgroup>';
}

function keepCountOptionsHtml(selected, withNone) {
    let html = withNone ? '<option value=""' + (selected === null ? ' selected' : '') + '>上限なし</option>' : '';
    for (let n = 0; n <= KEEP_HAND_SIZE; n++) html += '<option value="' + n + '"' + (selected === n ? ' selected' : '') + '>' + n + '枚</option>';
    return html;
}

// 初手7枚の小窓の下: 条件の編集、今の手札が満たすか、マリガンを含めて満たす確率
function renderKeepPanel() {
    const box = document.getElementById('keepPanel');
    if (!box || !isModalOpen('openingHandModal')) return;
    const conds = getKeepConditions();
    const identity = colorIdentityMaskOf(masterCommander);
    const colorsTaken = conds.some(c => c.by === 'colors');
    const rows = conds.map((c, i) => '<div class="keep-cond">' +
        '<select onchange="setKeepCondition(' + i + ', \'target\', this.value)" aria-label="条件の対象">' + keepConditionTargetOptionsHtml(c, colorsTaken) + '</select>' +
        (c.by === 'colors' ? '<span class="keep-colors">' + colorIdentityIconsHtml(cardColorIdentity(masterCommander || {})) + '</span>' :
            '<select onchange="setKeepCondition(' + i + ', \'min\', this.value)" aria-label="何枚以上">' + keepCountOptionsHtml(c.min, false) + '</select>' +
            '<span>〜</span>' +
            '<select onchange="setKeepCondition(' + i + ', \'max\', this.value)" aria-label="何枚まで">' + keepCountOptionsHtml(c.max, true) + '</select>') +
        '<button type="button" class="keep-remove" onclick="removeKeepCondition(' + i + ')" title="この条件を外す" aria-label="この条件を外す">✕</button>' +
        '</div>').join('');
    const tools = '<div class="keep-tools">' +
        (conds.length < KEEP_CONDITIONS_MAX ? '<button type="button" class="secondary-btn" onclick="addKeepCondition()">＋ 条件を追加</button>' : '') +
        '<button type="button" class="secondary-btn" onclick="resetKeepConditions()" title="' + escapeHtml(KEEP_CONDITIONS_DEFAULT.map(keepConditionLabel).join('・')) + 'に戻す">初期値に戻す</button></div>';

    // 今の手札: 条件ごとの枚数と、満たしているか
    const hand = openingHandCards || [];
    const handHtml = conds.length === 0 ? '<span class="keep-muted">条件がありません</span>' : conds.map(c => {
        const ok = handMeetsKeepCondition(hand, c, identity);
        let text;
        if (c.by === 'colors') {
            // 足りない色の名前を出す
            const have = hand.reduce((m, card) => m | keepLandColorMask(card, identity), 0);
            const missing = ['白', '青', '黒', '赤', '緑'].filter((name, b) => (identity & (1 << b)) && !(have & (1 << b)));
            text = missing.length ? missing.join('・') + 'が出せない' : '統率者の色がそろう';
        } else {
            text = keepConditionName(c) + ' ' + hand.filter(card => cardMatchesKeepCondition(card, c)).length + '枚';
        }
        return '<span class="keep-check ' + (ok ? 'ok' : 'ng') + '">' + (ok ? '✓' : '✕') + ' ' + escapeHtml(text) + '</span>';
    }).join('');
    const handOk = handMeetsKeepConditions(hand, conds, identity);

    const chances = buildKeepChances(masterDeck || [], conds, identity);
    const chanceHtml = chances.map(s => '<div class="keep-step" title="' + escapeHtml(s.label) + 'で条件を満たす確率 ' + percentText(s.chance) + '">' +
        '<span class="l">' + escapeHtml(s.label) + (s.handSize < KEEP_HAND_SIZE ? '<small>' + s.handSize + '枚に</small>' : '') + '</span>' +
        '<b>' + percentText(s.cumulative) + '</b></div>').join('<span class="keep-arrow">→</span>');

    box.innerHTML = '<div class="keep-head"><b>✋ キープの条件</b><span class="keep-verdict ' + (handOk ? 'ok' : 'ng') + '">この手札: ' + (handOk ? 'キープ' : 'マリガン') + '</span>' + handHtml + '</div>' +
        '<div class="keep-body"><div class="keep-conds">' + rows + tools + '</div>' +
        '<div class="keep-chances"><div class="keep-chances-title">条件を満たす手札になる確率（その回までに）</div><div class="keep-steps">' + chanceHtml + '</div>' +
        '<div class="keep-note">条件を満たさなければマリガンする場合です。統率者戦のマリガンは最初の1回が無料で、その後は毎回7枚引き直し、2回目は1枚、3回目は2枚を山札の下に置きます（置くカードは条件に合うように選ぶ）。' +
        (colorsTaken ? '色の条件は、手札の土地（土地枠のカード）が出せる色で見ます。土地の色の組み合わせが多いデッキは、2万回の試行で求めた値です' : '') + '</div></div></div>';
}

// -------------------------------------------------------------------------
// この手札で数ターン進めてみる（「ターン別の出せるマナ」と同じ進め方で、1回だけ回す）
// -------------------------------------------------------------------------
const OPENING_PLAY_TURN_CHOICES = [3, 5, 7];
let openingPlayOn = false;
let openingPlayTurns = 5;

function toggleOpeningPlay() {
    openingPlayOn = !openingPlayOn;
    renderOpeningPlay();
}

function setOpeningPlayTurns(value) {
    openingPlayTurns = parseInt(value, 10) || 5;
    renderOpeningPlay();
}

// 山札の並びだけを変えて、同じ手札でもう一度進める
function rerunOpeningPlay() {
    renderOpeningPlay();
}

function renderOpeningPlay() {
    const box = document.getElementById('openingPlayPanel');
    if (!box || !isModalOpen('openingHandModal')) return;
    const head = '<div class="oplay-head"><button type="button" class="secondary-btn' + (openingPlayOn ? ' active' : '') + '" onclick="toggleOpeningPlay()" aria-expanded="' + openingPlayOn + '">' +
        (openingPlayOn ? '▼' : '▶') + ' この手札で進めてみる</button>';
    if (!openingPlayOn) {
        box.innerHTML = head + '<span class="keep-muted">土地を置き、マナ加速を優先して唱えた場合に、ターンごとに何が起きるかを見られます</span></div>';
        return;
    }
    const sim = getManaSimResult();
    if (sim.reason) {
        box.innerHTML = head + '<span class="keep-muted">' + escapeHtml(sim.reason) + '</span></div>';
        return;
    }
    const turns = simulateOpeningPlay(masterCommander, masterDeck || [], openingHandCards || [], openingPlayTurns);
    // カード名に「、」を含むものがあるので、区切りは文字でなく枠で示す
    const names = (list) => list.map(n => '<span class="oplay-card">' + escapeHtml(n) + '</span>').join('');
    const part = (label, html, cls) => '<span class="oplay-part' + (cls ? ' ' + cls : '') + '"><i>' + label + '</i>' + html + '</span>';
    const rows = turns.map(t => {
        const parts = [];
        if (t.drew.length) parts.push(part('引いた', names(t.drew)));
        if (t.lands.length) parts.push(part('土地', t.lands.map(l => '<span class="oplay-card">' + escapeHtml(l.name) + (l.tapped ? '<small>タップイン</small>' : '') + '</span>').join('')));
        if (t.fetched.length) parts.push(part('土地を出した', names(t.fetched)));
        if (t.casts.length) parts.push(part('唱えた', names(t.casts)));
        if (!t.lands.length && !t.casts.length) parts.push(part('', '<span class="keep-muted">何もしない</span>'));
        if (t.putBack.length) parts.push(part('上に戻した', names(t.putBack)));
        if (t.discarded.length) parts.push(part('捨てた', names(t.discarded)));
        return '<div class="oplay-row' + (t.commander ? ' cast' : '') + '" title="ターン終了時の手札（' + t.hand.length + '枚）: ' + escapeHtml(t.hand.join(' ／ ')) + '">' +
            '<b class="oplay-turn">' + t.turn + 'T</b>' +
            '<span class="oplay-mana" title="このターンに出せたマナ">⚡' + Math.round(t.mana * 10) / 10 + '</span>' +
            '<div class="oplay-parts">' + parts.join('') + (t.commander ? '<span class="oplay-cmd">👑 統率者を唱えられる</span>' : '') + '</div></div>';
    }).join('');
    const turnSelect = '<select onchange="setOpeningPlayTurns(this.value)" aria-label="進めるターン数">' +
        OPENING_PLAY_TURN_CHOICES.map(n => '<option value="' + n + '"' + (n === openingPlayTurns ? ' selected' : '') + '>' + n + 'ターン</option>').join('') + '</select>';
    box.innerHTML = head + turnSelect +
        '<button type="button" class="secondary-btn" onclick="rerunOpeningPlay()" title="同じ手札のまま、山札の並びだけを変えてもう一度進める">🔀 山札を混ぜ直す</button></div>' +
        '<div class="oplay-rows">' + rows + '</div>' +
        '<div class="keep-note">「ターン別の出せるマナ」と同じ進め方です（毎ターン1枚引く、土地を置く、マナ加速を優先して唱え、余ったマナでカードを引く。統率者は唱えられるかだけを見て、唱えたことにはしない）。山札は初手以外を無作為に並べています。行にカーソルを乗せると、そのターンの終わりの手札が出ます</div>';
}
