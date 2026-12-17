// 一人回しの盤面の描画。

function buildCardVisualHtml(safeCard, enableTokenTap = false) {
    const disp = getDisplayCardFace(safeCard);
    if (disp.imageUrl) {
        // 画像が届かないとき（画像サーバーの不調など）は、カード名の札に切り替える
        return '<img src="' + escapeHtml(disp.imageUrl) + '" draggable="false" alt="' + escapeHtml(disp.name) + '"' +
               ' onerror="this.onerror=null; this.style.display=\'none\'; this.nextElementSibling.style.display=\'flex\';">' +
               '<div class="card-placeholder" style="display:none;"><span>画像を読み込めません</span><span class="ph-name">' + escapeHtml(disp.name) + '</span></div>';
    }
    if (safeCard.isToken) {
        const tapStyle = enableTokenTap ? ' style="cursor:pointer;"' : '';
        const tapTitle = enableTokenTap ? ' title="クリックでタップ/アンタップ"' : '';
        return '<div class="token-visual-box"' + tapStyle + tapTitle + '>' +
               '<span class="token-label">TOKEN</span>' +
               '<b class="token-name">' + escapeHtml(disp.name) + '</b></div>';
    }
    return '<div class="card-placeholder"><span>画像なし</span><span class="ph-name">' + escapeHtml(disp.name) + '</span></div>';
}

function createBattlefieldCardElement(safeCard, isAttachedChild = false, hostName = '') {
    const disp = getDisplayCardFace(safeCard);
    const div = document.createElement('div');
    div.className = 'card-wrapper battlefield-card ' + (safeCard.tapped ? 'tapped' : '') + (isAttachedChild ? ' attached-under-card' : '');
    div.draggable = true;
    div.addEventListener('dragstart', (e) => handleDragStart(e, safeCard.uid));
    div.addEventListener('dragend', handleDragEnd);
    div.dataset.uid = String(safeCard.uid);

    // 長押しクリックで操作ボタンを表示/トグルする処理
    let pressTimer = null;
    let longPressTriggered = false;
    let suppressNextClick = false;

    const clearPressTimer = () => {
        if (pressTimer !== null) {
            clearTimeout(pressTimer);
            pressTimer = null;
        }
    };

    div.addEventListener('pointerdown', (e) => {
        if (e.target && e.target.closest('.card-mini-actions')) return;
        longPressTriggered = false;
        clearPressTimer();
        pressTimer = setTimeout(() => {
            longPressTriggered = true;
            suppressNextClick = true;
            div.classList.toggle('actions-visible');
            if (div.classList.contains('actions-visible')) {
                showToast('「' + disp.name + '」の操作ボタンを表示しました（もう一度長押しで隠す）');
            }
        }, 450);
    });

    div.addEventListener('pointerup', () => {
        clearPressTimer();
        if (longPressTriggered) {
            setTimeout(() => { suppressNextClick = false; }, 100);
        }
    });

    div.addEventListener('pointercancel', clearPressTimer);
    div.addEventListener('pointerleave', clearPressTimer);

    div.addEventListener('click', (e) => {
        if (suppressNextClick) {
            e.preventDefault();
            e.stopPropagation();
            suppressNextClick = false;
        }
    }, true);

    let imgHtml = buildCardVisualHtml(safeCard, true);

    let statusBadgesHtml = '';
    if (safeCard.isFlipped && safeCard.backFace) {
        statusBadgesHtml += '<div class="status-chip flipped">🔄 裏面表示中</div>';
    }
    if (isAttachedChild) {
        statusBadgesHtml += '<div class="status-chip attached">📎 ' + escapeHtml(hostName || '装着先') + 'の下</div>';
    }
    const counterBadgeHtml = safeCard.counters > 0 ? '<div class="counter-badge" title="カウンター: ' + safeCard.counters + '">' + safeCard.counters + '</div>' : '';

    div.innerHTML = '<div class="card-frame"><div class="card-visual">' + imgHtml + '</div>' + counterBadgeHtml + '<div class="card-overlay"></div></div>' +
        statusBadgesHtml +
        '<div class="card-name" title="' + escapeHtml(disp.name) + '">' + escapeHtml(disp.name) + '</div>';
    const overlay = div.querySelector('.card-overlay');

    // 画像が出ていないカード（名前の札）でもタップできるよう、画像ではなくカードの面全体で受ける
    const visualEl = div.querySelector('.card-visual');
    if (visualEl) {
        visualEl.title = 'クリックでタップ/アンタップ（長押しでボタン表示切替）';
        visualEl.style.cursor = 'pointer';
        visualEl.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleTapByUid(safeCard.uid);
        });
    }

    // 裏返しボタン行（両面カードの場合に表示、未登録カードの場合は画像検索・両面登録へ誘導）
    let dfcSetupBtn = null;
    if (!safeCard.isToken) {
        const flipRow = document.createElement('div');
        flipRow.className = 'card-mini-actions';

        if (safeCard.backFace) {
            const btnFlip = document.createElement('button');
            btnFlip.className = 'mini-btn';
            btnFlip.style.background = '#f39c12';
            btnFlip.style.color = '#000';
            btnFlip.style.fontWeight = 'bold';
            btnFlip.innerText = safeCard.isFlipped ? '🔄 表面へ' : '🔄 裏返す';
            btnFlip.title = safeCard.isFlipped ? ('表面（' + safeCard.name + '）に戻す') : ('裏面（' + safeCard.backFace.name + '）に裏返す');
            btnFlip.addEventListener('click', (e) => {
                e.stopPropagation();
                flipBattlefieldCardByUid(safeCard.uid);
            });
            flipRow.appendChild(btnFlip);
        } else {
            const btnSetDfc = document.createElement('button');
            btnSetDfc.className = 'mini-btn';
            btnSetDfc.style.background = '#444';
            btnSetDfc.style.color = '#ccc';
            btnSetDfc.innerText = '🔄';
            btnSetDfc.style.flex = '0 0 26px';
            btnSetDfc.title = '両面設定：両面カードを検索して裏面データを登録します';
            btnSetDfc.addEventListener('click', (e) => {
                e.stopPropagation();
                openImageAssignModal(safeCard.name);
            });
            dfcSetupBtn = btnSetDfc;
        }
        if (flipRow.children.length > 0) overlay.appendChild(flipRow);
    }

    // カウンター増減バー
    const counterRow = document.createElement('div');
    counterRow.className = 'card-mini-actions';

    const btnCntMinus = document.createElement('button');
    btnCntMinus.className = 'mini-btn';
    btnCntMinus.innerText = '−';
    btnCntMinus.title = 'カウンターを1減らす';
    btnCntMinus.addEventListener('click', (e) => {
        e.stopPropagation();
        adjustCardCounter(safeCard.uid, -1);
    });

    const btnCntPlus = document.createElement('button');
    btnCntPlus.className = 'mini-btn';
    btnCntPlus.style.background = '#8e44ad';
    btnCntPlus.innerText = '＋カウンター';
    btnCntPlus.style.flex = '3';
    btnCntPlus.title = 'カウンターを1増やす';
    btnCntPlus.addEventListener('click', (e) => {
        e.stopPropagation();
        adjustCardCounter(safeCard.uid, 1);
    });

    counterRow.appendChild(btnCntMinus);
    counterRow.appendChild(btnCntPlus);
    overlay.appendChild(counterRow);

    // 装着・解除ボタン行
    const attachRow = document.createElement('div');
    attachRow.className = 'card-mini-actions';

    const btnAttach = document.createElement('button');
    btnAttach.className = 'mini-btn';
    btnAttach.style.background = '#16a085';
    btnAttach.innerText = '📎 装着';
    btnAttach.title = '他のカードにくっつける';
    btnAttach.addEventListener('click', (e) => {
        e.stopPropagation();
        openAttachModal(safeCard.uid);
    });
    attachRow.appendChild(btnAttach);

    if (safeCard.attachedToUid) {
        const btnDetach = document.createElement('button');
        btnDetach.className = 'mini-btn';
        btnDetach.style.background = '#d35400';
        btnDetach.innerText = '📎 解除';
        btnDetach.title = '装着を解除する';
        btnDetach.addEventListener('click', (e) => {
            e.stopPropagation();
            detachCard(safeCard.uid);
        });
        attachRow.appendChild(btnDetach);
    }
    if (dfcSetupBtn) attachRow.appendChild(dfcSetupBtn);
    overlay.appendChild(attachRow);

    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'card-mini-actions';

    if (disp.imageUrl) {
        const btnZoom = document.createElement('button');
        btnZoom.className = 'mini-btn';
        btnZoom.innerText = '🔍';
        btnZoom.title = '拡大表示';
        btnZoom.style.flex = '0 0 26px';
        btnZoom.addEventListener('click', (e) => {
            e.stopPropagation();
            openModal(disp.imageUrl, disp.name);
        });
        actionsDiv.appendChild(btnZoom);
    }

    const btnDest = document.createElement('button');
    btnDest.className = 'mini-btn';
    btnDest.innerText = safeCard.isCommander ? '統率者領域' : (safeCard.isToken ? '消滅' : '墓地');
    if (safeCard.isToken) btnDest.title = 'トークンを戦場から取り除く';
    btnDest.addEventListener('click', (e) => {
        e.stopPropagation();
        destroyFromBattlefield(safeCard.uid);
    });

    const btnHand = document.createElement('button');
    btnHand.className = 'mini-btn';
    btnHand.innerText = '手札';
    if (safeCard.isCommander) btnHand.title = '統率者を手札に戻す（手札から出し直すときは統率者税がかかりません）';
    btnHand.addEventListener('click', (e) => {
        e.stopPropagation();
        returnToHandFromBattlefield(safeCard.uid);
    });

    actionsDiv.appendChild(btnDest);
    if (safeCard.isCommander) {
        // 統率者は領域・墓地・手札のどこへ動かすかを選べるようにする
        btnDest.innerText = '領域';
        btnDest.title = '統率者領域に戻す';
        const btnGrave = document.createElement('button');
        btnGrave.className = 'mini-btn';
        btnGrave.innerText = '墓地';
        btnGrave.title = '統率者を墓地に置く';
        btnGrave.addEventListener('click', (e) => {
            e.stopPropagation();
            destroyFromBattlefield(safeCard.uid, true);
        });
        actionsDiv.appendChild(btnGrave);
    }
    if (!safeCard.isToken) {
        const btnExile = document.createElement('button');
        btnExile.className = 'mini-btn';
        btnExile.innerText = '追放';
        btnExile.title = '追放領域に置く';
        btnExile.addEventListener('click', (e) => {
            e.stopPropagation();
            exileFromBattlefield(safeCard.uid);
        });
        actionsDiv.appendChild(btnExile);
        actionsDiv.appendChild(btnHand);
    }
    overlay.appendChild(actionsDiv);

    return div;
}

// 手札を扇形に並べるときの、1枚ごとの左の間隔(px)・傾き(度)・下げ幅(px)を求める。
// 幅に収まるなら重ねずに並べ、収まらないときだけ重ねる。重ねるときは、カーソルを置いたカードの
// 右隣を横へずらして全体を見せるので、その1枚分の幅を空けておく。
const HAND_FAN_GAP = 6;
const HAND_FAN_MIN_STEP = 14;
function computeHandFan(count, zoneWidth, cardWidth) {
    if (count <= 0) return { tight: false, cards: [] };
    const tight = count > 1 && count * cardWidth + (count - 1) * HAND_FAN_GAP > zoneWidth;
    let gap = HAND_FAN_GAP;
    if (tight) {
        const step = count > 2 ? (zoneWidth - 2 * cardWidth - 8) / (count - 2) : zoneWidth - cardWidth;
        gap = Math.min(cardWidth, Math.max(HAND_FAN_MIN_STEP, step)) - cardWidth;
    }
    const mid = (count - 1) / 2;
    const maxRot = Math.min(6, count - 1);
    const maxDrop = Math.min(12, 2 * (count - 1));
    const cards = [];
    for (let i = 0; i < count; i++) {
        const t = mid > 0 ? (i - mid) / mid : 0; // -1（左端）〜 1（右端）
        cards.push({ gap: i === 0 ? 0 : gap, rot: t * maxRot, drop: t * t * maxDrop });
    }
    return { tight, cards };
}

function layoutHandFan() {
    const zone = document.getElementById('playHandZone');
    if (!zone || zone.clientWidth === 0) return;
    const els = Array.from(zone.children);
    if (els.length === 0) { zone.classList.remove('fan-tight'); return; }
    const style = getComputedStyle(zone);
    // 端のカードは傾いて少しはみ出すので、そのぶん余裕を見る
    const width = zone.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 28;
    const fan = computeHandFan(els.length, width, els[0].offsetWidth);
    // 盤面を描き直すたびに手札も作り直すので、並べるときの動きは止めておく。
    // 止めないと、作りたてのカードが「まっすぐ並んだ状態」から扇形へ動いて、手札が一瞬ぶれて見える
    zone.classList.add('fan-no-anim');
    zone.classList.toggle('fan-tight', fan.tight);
    els.forEach((el, i) => {
        el.style.setProperty('--fan-gap', fan.cards[i].gap + 'px');
        el.style.setProperty('--fan-rot', fan.cards[i].rot + 'deg');
        el.style.setProperty('--fan-drop', fan.cards[i].drop + 'px');
    });
    void zone.offsetWidth; // 動きを止めたまま位置を確定させる
    zone.classList.remove('fan-no-anim');
}

// 戦場のカードが増えても1行に収まるよう、段ごとにカードの幅を縮める。
// units は「カード何枚ぶんの幅か」、chrome は枠やすき間などカード以外の幅。
const BF_CARD_MIN_W = 84;
function fitRowCardWidth(avail, units, chrome, baseW, minW) {
    if (units <= 0) return baseW;
    return Math.max(minW, Math.min(baseW, Math.floor((avail - chrome) / units)));
}

function fitBattlefieldRows() {
    ['battlefieldNonLand', 'battlefieldLand'].forEach(id => {
        const row = document.getElementById(id);
        if (!row) return;
        // いったん元の大きさに戻してから測る
        row.style.removeProperty('--card-w');
        row.style.removeProperty('--card-h');
        // 狭い画面は盤面全体を縦にスクロールして使うので、縮めずに折り返す
        if (window.innerWidth <= 700) return;
        const kids = Array.from(row.children);
        const firstVisual = row.querySelector('.card-visual');
        if (kids.length === 0 || !firstVisual) return;
        const rowStyle = getComputedStyle(row);
        const baseW = parseFloat(getComputedStyle(firstVisual).width) || 0;
        if (!baseW) return;
        // タップ中のカードは傾けるだけで幅は変わらないので、どれも1枚ぶんとして数える
        const units = kids.length;
        let total = 0;
        kids.forEach(k => { total += k.getBoundingClientRect().width; });
        const gap = parseFloat(rowStyle.columnGap) || 0;
        const chrome = total - units * baseW + gap * (kids.length - 1);
        const avail = row.clientWidth - parseFloat(rowStyle.paddingLeft) - parseFloat(rowStyle.paddingRight) - 2;
        const w = fitRowCardWidth(avail, units, chrome, baseW, BF_CARD_MIN_W);
        if (w < baseW) {
            row.style.setProperty('--card-w', w + 'px');
            row.style.setProperty('--card-h', (w * 1.391) + 'px');
        }
    });
}

// 同じ土地・同じトークンは1つの山にまとめる（基本土地や大量のトークンが段を埋めないように）。
// タップ中かどうか・カウンターの数が同じものだけを重ね、装着のあるものや裏返したものは1枚ずつ出す。
function groupCardStacks(cards, hasChildren) {
    const groups = [];
    const byKey = {};
    cards.forEach(c => {
        const plain = (c.isLand || c.isToken) && !c.isFlipped && !hasChildren(c);
        if (!plain) { groups.push([c]); return; }
        const key = [c.tapped ? 'T' : 'U', c.counters || 0, c.isToken ? 'tok' : 'card', c.isLand ? 'land' : 'non', c.name].join('|');
        if (byKey[key]) byKey[key].push(c);
        else { byKey[key] = [c]; groups.push(byKey[key]); }
    });
    return groups;
}

// カードの山。一番手前の1枚だけを操作できるカードにし、後ろは枚数ぶん（最大3枚）ずらして見せる。
// 枚数の印のクリックか、Shift を押しながらのクリックで、山の全部をまとめてタップ／アンタップする
const CARD_STACK_MAX_LAYERS = 3;
function createCardStackElement(hostEl, safeCard, uids) {
    const count = uids.length;
    const stack = document.createElement('div');
    const layers = Math.min(count - 1, CARD_STACK_MAX_LAYERS);
    stack.className = 'card-stack' + (safeCard.tapped ? ' tapped' : '');
    stack.style.setProperty('--layers', String(layers));
    const url = getDisplayCardFace(safeCard).imageUrl;
    for (let k = layers; k >= 1; k--) {
        const ghost = document.createElement('div');
        ghost.className = 'stack-ghost';
        ghost.style.setProperty('--k', String(k));
        if (url) ghost.innerHTML = '<img src="' + escapeHtml(url) + '" draggable="false" alt="">';
        stack.appendChild(ghost);
    }
    stack.appendChild(hostEl);
    const badge = document.createElement('div');
    badge.className = 'stack-count';
    badge.innerText = '×' + count;
    const verb = safeCard.tapped ? 'アンタップ' : 'タップ';
    badge.title = '同じカードが' + count + '枚。ここをクリックで' + count + '枚まとめて' + verb + '（カードのクリックやドラッグは手前の1枚に効きます）';
    badge.addEventListener('click', (e) => {
        e.stopPropagation();
        setTappedByUids(uids, !safeCard.tapped);
    });
    stack.addEventListener('click', (e) => {
        if (!e.shiftKey || e.target.closest('.card-overlay')) return;
        e.stopPropagation();
        setTappedByUids(uids, !safeCard.tapped);
    }, true);
    stack.appendChild(badge);
    return stack;
}

// 墓地・追放領域は、一番上の1枚と枚数だけを山として出す。中身はクリックで開く一覧で見る
// （小さなカードを並べるより、手札の幅を取らず、枚数が増えても見やすい）
function renderZonePile(zoneId, cards, zoneKey) {
    const zone = document.getElementById(zoneId);
    if (!zone) return;
    zone.innerHTML = '';
    zone.classList.toggle('multi', cards.length > 1);
    if (cards.length === 0) return;

    const top = createSafeCardObject(cards[cards.length - 1]);
    const div = document.createElement('div');
    div.className = 'pile-card';
    div.draggable = true;
    div.title = '一番上: ' + top.name + '（クリックで一覧 ／ ドラッグで移動）';
    div.addEventListener('dragstart', (e) => handleDragStart(e, top.uid));
    div.addEventListener('dragend', handleDragEnd);
    div.addEventListener('click', () => openZoneModal(zoneKey));
    div.innerHTML = '<div class="card-frame"><div class="card-visual">' + buildCardVisualHtml(top, false) + '</div></div>' +
        '<span class="pile-count">' + cards.length + '</span>';
    zone.appendChild(div);
}

function renderPlayBoard() {
    const cmdZone = document.getElementById('playCommanderZone');
    if (!cmdZone) return;
    cmdZone.innerHTML = '';
    
    if (masterCommander && typeof masterCommander === 'object' && commanderInZone) {
        const safeCmd = createSafeCardObject(masterCommander);
        safeCmd.isCommander = true;
        const div = document.createElement('div');
        div.className = 'card-wrapper';
        div.draggable = true;
        div.addEventListener('dragstart', (e) => handleDragStart(e, 'cmd'));
        div.addEventListener('dragend', handleDragEnd);

        let imgHtml = buildCardVisualHtml(safeCmd, false);

        // 次に唱えるときの追加コスト（統率者税）を、カードの上にも出す
        const taxHtml = commanderCastCount > 0
            ? '<div class="cmd-tax-badge" title="統率者税: 次に唱えるとき追加で ' + (commanderCastCount * 2) + 'マナ">+' + (commanderCastCount * 2) + '</div>' : '';
        div.innerHTML = '<div class="card-frame"><div class="card-visual">' + imgHtml + '</div>' + taxHtml + '</div>' +
            '<div class="card-name" title="' + escapeHtml(safeCmd.name) + '">' + escapeHtml(safeCmd.name) + '</div>';
        
        // クリックは拡大、ダブルクリックは戦場へ
        let zoomTimer = null;
        const imgEl = div.querySelector('img');
        if (imgEl && safeCmd.imageUrl) {
            imgEl.addEventListener('click', (e) => {
                clearTimeout(zoomTimer);
                if (e.detail > 1) return;
                zoomTimer = setTimeout(() => openModal(safeCmd.imageUrl, safeCmd.name), 260);
            });
        }
        div.addEventListener('dblclick', (e) => {
            if (e.target.closest('.card-mini-actions')) return;
            clearTimeout(zoomTimer);
            castCommander();
        });
        div.title = 'ダブルクリックか、戦場へのドラッグでも出せます';

        const actions = document.createElement('div');
        actions.className = 'card-mini-actions';
        const btn = document.createElement('button');
        btn.className = 'mini-btn';
        btn.innerText = '👑 戦場に出す';
        btn.addEventListener('click', castCommander);
        actions.appendChild(btn);
        div.appendChild(actions);

        cmdZone.appendChild(div);
    } else if (masterCommander) {
        // 領域にないときは、いまどこにあるかと、領域に戻すボタンを出す
        const where = locateCommander(commanderInZone, { battlefield, hand, graveyard, exile, library, peek: topPeekCards });
        const whereText = { battlefield: '⚔️ 戦場に出ています', hand: '✋ 手札にあります', graveyard: '🪦 墓地にあります', exile: '🌀 追放されています', library: '📚 山札にあります', peek: '👀 山札の上で確認中です' }[where] || '統率者領域にありません';
        const box = document.createElement('div');
        box.className = 'cmd-away';
        box.innerHTML = '<span class="cmd-away-text">' + whereText + '</span>';
        const btnBack = document.createElement('button');
        btnBack.className = 'mini-btn';
        btnBack.innerText = '👑 領域に戻す';
        btnBack.title = '統率者を統率者領域に戻す（統率者税は変わりません）';
        btnBack.addEventListener('click', returnCommanderToZone);
        box.appendChild(btnBack);
        cmdZone.appendChild(box);
    }

    const nonLandZone = document.getElementById('battlefieldNonLand');
    const landZone = document.getElementById('battlefieldLand');
    if (nonLandZone) nonLandZone.innerHTML = '';
    if (landZone) landZone.innerHTML = '';

    battlefield = (battlefield || []).map(c => createSafeCardObject(c));

    // ホストごとに装着されたカード一覧をマップ化
    const childrenByHost = {};
    battlefield.forEach(c => {
        if (c.attachedToUid) {
            const key = String(c.attachedToUid);
            if (!childrenByHost[key]) childrenByHost[key] = [];
            childrenByHost[key].push(c);
        }
    });

    const existingUids = new Set(battlefield.map(c => String(c.uid)));
    const topLevelCards = battlefield.filter(c => !c.attachedToUid || !existingUids.has(String(c.attachedToUid)));

    groupCardStacks(topLevelCards, c => !!childrenByHost[String(c.uid)]).forEach((group) => {
        // 山になっているときは、最後に出した1枚を手前に出して操作の対象にする
        const safeCard = createSafeCardObject(group[group.length - 1]);
        const attachedChildren = childrenByHost[String(safeCard.uid)] || [];

        const hostEl = createBattlefieldCardElement(safeCard, false, '');

        if (attachedChildren.length > 0) {
            const stackContainer = document.createElement('div');
            stackContainer.className = 'host-stack-container';

            const totalChildren = attachedChildren.length;

            hostEl.style.position = 'relative';
            hostEl.style.zIndex = String(totalChildren + 1);
            stackContainer.appendChild(hostEl);

            attachedChildren.forEach((child, idx) => {
                const safeChild = createSafeCardObject(child);
                const childEl = createBattlefieldCardElement(safeChild, true, getDisplayCardFace(safeCard).name);
                childEl.style.position = 'relative';
                childEl.style.zIndex = String(totalChildren - idx);
                // 装着したカードは、装着先のカードの少し下にずらして重ねる
                childEl.style.marginTop = 'calc(var(--card-h) * -1 - 7px)';
                childEl.style.marginLeft = ((idx + 1) * 8) + 'px';
                childEl.style.borderColor = '#16a085';
                stackContainer.appendChild(childEl);
            });

            if (safeCard.isLand && landZone) landZone.appendChild(stackContainer);
            else if (nonLandZone) nonLandZone.appendChild(stackContainer);
        } else {
            const el = group.length > 1 ? createCardStackElement(hostEl, safeCard, group.map(c => c.uid)) : hostEl;
            if (safeCard.isLand && landZone) landZone.appendChild(el);
            else if (nonLandZone) nonLandZone.appendChild(el);
        }
    });

    fitBattlefieldRows();

    const handZone = document.getElementById('playHandZone');
    if (handZone) {
        handZone.innerHTML = '';
        hand = (hand || []).map(c => createSafeCardObject(c));
        hand.forEach((card) => {
            const safeCard = createSafeCardObject(card);
            const div = document.createElement('div');
            div.className = 'card-wrapper' + (lastDrawnUid !== null && String(safeCard.uid) === lastDrawnUid ? ' just-drawn' : '') + (safeCard.isCommander ? ' is-commander' : '');
            div.draggable = true;
            div.addEventListener('dragstart', (e) => handleDragStart(e, safeCard.uid));
            div.addEventListener('dragend', handleDragEnd);

            let imgHtml = buildCardVisualHtml(safeCard, false);
            // 裏返してあるときは、名前も拡大も裏面のものにする
            const disp = getDisplayCardFace(safeCard);
            const flippedChipHtml = safeCard.isFlipped && safeCard.backFace ? '<div class="status-chip flipped">🔄 裏面表示中</div>' : '';

            div.innerHTML = '<div class="card-frame"><div class="card-visual">' + imgHtml + '</div><div class="card-overlay"></div></div>' +
                flippedChipHtml +
                '<div class="card-name" title="' + escapeHtml(disp.name) + '">' + escapeHtml(disp.name) + '</div>';
            const overlay = div.querySelector('.card-overlay');

            // 山札の下に置くカードを選んでいる間は、クリックでそのカードを下に置く（拡大やダブルクリックより先に見る）
            div.addEventListener('click', (e) => {
                if (mulliganBottomPending <= 0 || e.target.closest('.card-overlay')) return;
                e.stopPropagation();
                mulliganPutBottom(safeCard.uid);
            }, true);

            // ダブルクリックで戦場へ。拡大はカーソルを置くと出るので、クリックでは開かない
            div.addEventListener('dblclick', (e) => {
                if (e.target.closest('.card-overlay') || mulliganBottomPending > 0) return;
                playFromHandToBattlefield(safeCard.uid);
            });

            // 両面カードは、出す前にどちらの面にするかを選べるようにする
            if (safeCard.backFace) {
                const flipRow = document.createElement('div');
                flipRow.className = 'card-mini-actions';
                const btnFlip = document.createElement('button');
                btnFlip.className = 'mini-btn';
                btnFlip.style.background = '#f39c12';
                btnFlip.style.color = '#000';
                btnFlip.style.fontWeight = 'bold';
                btnFlip.innerText = safeCard.isFlipped ? '🔄 表面へ' : '🔄 裏返す';
                btnFlip.title = safeCard.isFlipped ? ('表面（' + safeCard.name + '）に戻す') : ('裏面（' + safeCard.backFace.name + '）に裏返す');
                btnFlip.addEventListener('click', () => flipHandCardByUid(safeCard.uid));
                flipRow.appendChild(btnFlip);
                overlay.appendChild(flipRow);
            }

            const actionsDiv = document.createElement('div');
            actionsDiv.className = 'card-mini-actions';

            const btnPlay = document.createElement('button');
            btnPlay.className = 'mini-btn';
            btnPlay.style.background = 'var(--accent)';
            btnPlay.style.fontWeight = 'bold';
            btnPlay.innerText = '▶ 戦場へ';
            btnPlay.title = safeCard.isCommander ? '手札から戦場に出す（統率者税はかかりません）'
                : (safeCard.isLand ? '土地として戦場に出す（カードのダブルクリックでも可）' : '戦場に出す（カードのダブルクリックやドラッグでも可）');
            btnPlay.addEventListener('click', () => playFromHandToBattlefield(safeCard.uid));

            const btnCast = document.createElement('button');
            btnCast.className = 'mini-btn';
            if (safeCard.isCommander) {
                btnCast.innerText = '👑 領域へ';
                btnCast.title = '統率者領域に戻す（統率者税は変わりません）';
                btnCast.addEventListener('click', returnCommanderToZone);
            } else {
                btnCast.innerText = '✨ 唱える';
                btnCast.title = '唱えて墓地へ置く（インスタント・ソーサリー向け）';
                btnCast.addEventListener('click', () => castSpellFromHand(safeCard.uid));
            }

            actionsDiv.appendChild(btnPlay);
            actionsDiv.appendChild(btnCast);
            overlay.appendChild(actionsDiv);

            const deckReturnRow = document.createElement('div');
            deckReturnRow.className = 'card-mini-actions';

            const btnTop = document.createElement('button');
            btnTop.className = 'mini-btn';
            btnTop.style.background = '#2980b9';
            btnTop.innerText = '山札上';
            btnTop.title = '山札の一番上に戻す';
            btnTop.addEventListener('click', () => returnToLibraryTopFromHand(safeCard.uid));

            const btnBottom = document.createElement('button');
            btnBottom.className = 'mini-btn';
            btnBottom.style.background = '#8e44ad';
            btnBottom.innerText = '山札下';
            btnBottom.title = '山札の一番下に送る';
            btnBottom.addEventListener('click', () => returnToLibraryBottomFromHand(safeCard.uid));

            deckReturnRow.appendChild(btnTop);
            deckReturnRow.appendChild(btnBottom);
            overlay.appendChild(deckReturnRow);

            // 捨てる・追放する
            const leaveRow = document.createElement('div');
            leaveRow.className = 'card-mini-actions';
            const btnDiscard = document.createElement('button');
            btnDiscard.className = 'mini-btn';
            btnDiscard.style.background = '#6b7684';
            btnDiscard.innerText = '墓地';
            btnDiscard.title = '墓地に置く（捨てる）';
            btnDiscard.addEventListener('click', () => discardFromHand(safeCard.uid));
            const btnExile = document.createElement('button');
            btnExile.className = 'mini-btn';
            btnExile.style.background = '#5b3a86';
            btnExile.innerText = '追放';
            btnExile.title = '追放領域に置く';
            btnExile.addEventListener('click', () => exileFromHand(safeCard.uid));
            leaveRow.appendChild(btnDiscard);
            leaveRow.appendChild(btnExile);
            overlay.appendChild(leaveRow);

            handZone.appendChild(div);
        });
        layoutHandFan();
    }

    graveyard = (graveyard || []).map(c => createSafeCardObject(c));
    exile = (exile || []).map(c => createSafeCardObject(c));
    renderZonePile('playGraveyardZone', graveyard, 'graveyard');
    renderZonePile('playExileZone', exile, 'exile');
    if (document.getElementById('exileCount')) document.getElementById('exileCount').innerText = '(' + exile.length + ')';

    if (document.getElementById('playDeckCount')) document.getElementById('playDeckCount').innerText = '山札残り: ' + library.length + '枚';
    if (document.getElementById('battlefieldCount')) document.getElementById('battlefieldCount').innerText = '(' + battlefield.length + ')';
    if (document.getElementById('handCount')) document.getElementById('handCount').innerText = '(' + hand.length + ')';
    // 手札の上限（7枚）を超えているときは、終了ステップで捨てる枚数を知らせる
    const overNote = document.getElementById('handOverNote');
    if (overNote) {
        overNote.hidden = hand.length <= 7;
        overNote.innerText = '⚠ 上限7枚を ' + (hand.length - 7) + '枚超過（ターン終了時に捨てる）';
    }
    updateOpeningBanner();
    if (document.getElementById('graveyardCount')) document.getElementById('graveyardCount').innerText = '(' + graveyard.length + ')';

    // 右下の操作ボタンに、山札の残りとタップ中の枚数を出す
    const tappedCount = battlefield.filter(c => c.tapped).length;
    if (document.getElementById('dockDeckCount')) document.getElementById('dockDeckCount').innerText = '山札 ' + library.length + '枚';
    if (document.getElementById('dockTappedCount')) document.getElementById('dockTappedCount').innerText = 'タップ中 ' + tappedCount + '枚';
    if (document.getElementById('dockDrawBtn')) document.getElementById('dockDrawBtn').classList.toggle('empty', library.length === 0);
    if (document.getElementById('dockUntapBtn')) document.getElementById('dockUntapBtn').classList.toggle('idle', tappedCount === 0);
    schedulePlayHistory();
}
