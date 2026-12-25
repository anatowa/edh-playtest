// デッキのサーチカードと、その対象の一覧。
// 取得済みのルール文（英語）を読んで判定するだけで、外部には何も問い合わせない（判定は card-data.js）

let deckTutorResult = null;

function updateDeckTutorsButton() {
    const btn = document.getElementById('deckTutorsBtn');
    if (btn) btn.style.display = getDeckTotalCount() > 0 ? '' : 'none';
}

function openDeckTutors() {
    const modal = document.getElementById('deckTutorsModal');
    if (!modal) return;
    deckTutorResult = buildDeckTutorList(masterCommander, masterDeck || []);
    renderDeckTutors(deckTutorResult);
    modal.classList.add('show');
}

function deckTutorThumbHtml(card, count, key) {
    const data = ' data-cmc="' + (Number(card.cmc) || 0) + '" data-count="' + count + '"';
    const face = getDisplayCardFace(card);
    const label = card.name + (count > 1 ? ' ×' + count : '');
    if (!face.imageUrl) return '<span class="deck-tutor-chip"' + data + ' title="' + escapeHtml(label) + '">' + escapeHtml(label) + '</span>';
    return '<span class="deck-tutor-thumb"' + data + ' title="' + escapeHtml(label) + '">' +
        '<img src="' + escapeHtml(face.imageUrl) + '" alt="' + escapeHtml(card.name) + '" loading="lazy" data-tutor-key="' + key + '">' +
        (count > 1 ? '<i>×' + count + '</i>' : '') + '</span>';
}

function renderDeckTutors(result) {
    const box = document.getElementById('deckTutorsBody');
    const sub = document.getElementById('deckTutorsSub');
    const copyBtn = document.getElementById('deckTutorsCopyBtn');
    if (!box) return;
    const tutors = result.tutors;
    const main = tutors.filter(t => !t.landOnly);
    const lands = tutors.filter(t => t.landOnly);
    if (sub) sub.innerText = tutors.length > 0 ? 'サーチ ' + main.length + '種、土地だけを探すもの ' + lands.length + '種。絵をクリックすると拡大します' : '';
    if (copyBtn) copyBtn.disabled = tutors.length === 0;

    const noteHtml = result.unknown.length > 0
        ? '<div class="deck-token-note">⚠ カード情報が未取得で調べていないカードが ' + result.unknown.length + '種あります（一括取得のあとで開き直してください）</div>' : '';
    if (tutors.length === 0) {
        box.innerHTML = noteHtml + '<span class="status-text">ライブラリーからカードを探すカードは見つかりませんでした。</span>';
        return;
    }
    // 拡大表示で引くための、絵のあるカードの表
    const shown = [];
    const keyOf = (card) => { shown.push(card); return shown.length - 1; };
    const rowHtml = (t) => {
        const clauses = t.clauses.map(cl => {
            let targets;
            if (cl.unparsed) targets = '<span class="deck-tutor-empty">条件を読み取れなかったので、対象は出していません</span>';
            else if (cl.any) targets = '<span class="deck-tutor-empty">デッキのどのカードでも探せます</span>';
            else if (cl.targets.length === 0 && cl.named) targets = '<span class="deck-tutor-empty">名前で探す効果です。日本語名で入れたカードとは照らし合わせられません</span>';
            else if (cl.targets.length === 0) targets = '<span class="deck-tutor-empty warn">いまのデッキに対象がありません</span>';
            else targets = cl.targets.map(x => deckTutorThumbHtml(x.card, x.count, keyOf(x.card))).join('');
            const total = cl.targets.reduce((n, x) => n + x.count, 0);
            return '<div class="deck-tutor-clause">' +
                '<div class="deck-tutor-cond"><b>' + escapeHtml(cl.label) + '</b>' +
                (cl.count ? '<span class="deck-tutor-tag">' + escapeHtml(cl.count) + '</span>' : '') +
                (cl.from ? '<span class="deck-tutor-tag">' + escapeHtml(cl.from) + 'から</span>' : '') +
                (cl.dest ? '<span class="deck-tutor-tag">→ ' + escapeHtml(cl.dest) + '</span>' : '') +
                (!cl.any && !cl.unparsed && total > 0 ? '<span class="deck-tutor-num">対象 ' + total + '枚</span>' : '') + '</div>' +
                (cl.mvVar && total > 0 ? '<label class="deck-tutor-x">X =<input type="number" min="0" max="99" inputmode="numeric" data-op="' + cl.mvVar + '" oninput="filterDeckTutorByX(this)" placeholder="—">' +
                    '<span>X を入れると、マナ総量 X ' + (cl.mvVar === 'le' ? '以下' : '以上') + 'のカードに絞ります' + (cl.xHint ? '（X は' + escapeHtml(cl.xHint) + '）' : '') + '</span></label>' : '') +
                cl.notes.map(n => '<div class="deck-tutor-note">※ ' + escapeHtml(n) + '（この条件では絞り込んでいません）</div>').join('') +
                '<div class="deck-tutor-targets">' + targets + '</div></div>';
        }).join('');
        return '<div class="deck-tutor-row"><div class="deck-tutor-source">' + deckTutorThumbHtml(t.card, 1, keyOf(t.card)) +
            '<div class="deck-tutor-name">' + escapeHtml(t.card.name) + (t.card.isCommander ? '<span class="deck-tutor-tag">統率者</span>' : '') + '</div></div>' +
            '<div class="deck-tutor-clauses">' + clauses + '</div></div>';
    };
    box.innerHTML = noteHtml +
        (main.length > 0 ? main.map(rowHtml).join('') : '<span class="status-text">土地以外を探せるカードはありません。</span>') +
        (lands.length > 0 ? '<div class="deck-tutor-group">土地だけを探すもの</div>' + lands.map(rowHtml).join('') : '');
    box.querySelectorAll('img[data-tutor-key]').forEach(el => {
        const card = shown[Number(el.dataset.tutorKey)];
        el.addEventListener('click', () => openModal(getDisplayCardFace(card).imageUrl, card.name));
    });
}

// X の欄に入れた値で、その条件の対象を絞る（空なら全部出す）
function filterDeckTutorByX(input) {
    const clause = input.closest('.deck-tutor-clause');
    if (!clause) return;
    const x = input.value === '' ? null : Number(input.value);
    let shown = 0;
    clause.querySelectorAll('.deck-tutor-targets [data-cmc]').forEach(el => {
        const cmc = Number(el.dataset.cmc);
        const ok = x === null || Number.isNaN(x) || (input.dataset.op === 'le' ? cmc <= x : cmc >= x);
        el.style.display = ok ? '' : 'none';
        if (ok) shown += Number(el.dataset.count) || 1;
    });
    const num = clause.querySelector('.deck-tutor-num');
    if (num) num.innerText = '対象 ' + shown + '枚';
}

function copyDeckTutorList() {
    if (!deckTutorResult || deckTutorResult.tutors.length === 0) return;
    navigator.clipboard.writeText(deckTutorListText(deckTutorResult)).then(() => {
        showToast('サーチの一覧をコピーしました！');
    });
}

function closeDeckTutors() {
    const modal = document.getElementById('deckTutorsModal');
    if (modal) modal.classList.remove('show');
}
