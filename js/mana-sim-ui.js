// ターン別の出せるマナのグラフと、前提を説明する小窓。
// 分類やシミュレーションのルールを変えたら、openManaSimInfo の説明文も合わせて直すこと。

// 計算結果は、デッキの中身（分類結果）ごとに覚えておく。デッキの比較で複数のデッキを行き来しても計算し直さない
const manaSimCache = new Map();
const MANA_SIM_CACHE_MAX = 12;

// 今のデッキでの結果を返す（デッキが変わらないかぎり計算し直さない）。計算できないときは { reason }
function getManaSimResult() {
    return getManaSimResultFor(masterCommander, masterDeck);
}

// 指定したデッキ（統率者と、それ以外のカード）での結果を返す
function getManaSimResultFor(commander, deck) {
    const cards = deck || [];
    const total = (commander ? 1 : 0) + cards.length;
    if (total !== 100) return { reason: '100枚のデッキで計算します（現在 ' + total + '枚）' };
    const unknown = cards.filter(c => !hasCardData(c)).length;
    if (unknown > 0) return { reason: 'カード情報の取得後に計算します（未取得 ' + unknown + '枚）' };

    const descs = cards.map(c => {
        const d = classifyForManaSim(c);
        d.basic = /basic/i.test(String(createSafeCardObject(c).typeLine || ''));
        return d;
    });
    // 特定の土地タイプだけマナを増やすカードは、デッキの土地のうち該当する割合で効くものとして扱う
    const landDescs = descs.filter(d => d.kind === 'land');
    descs.forEach(d => {
        if (d.kind !== 'boost' || !d.landType) return;
        const hit = landDescs.filter(l => d.landType === 'basic' ? l.basic : l.types.includes(d.landType)).length;
        d.perLand = landDescs.length > 0 ? d.perLand * hit / landDescs.length : 0;
    });
    const signature = descs.map(d => JSON.stringify(d)).sort().join(';');
    if (manaSimCache.has(signature)) return manaSimCache.get(signature);

    const averages = simulateManaByTurn(descs, MANA_SIM_TRIALS, MANA_SIM_TURNS, seededRandom(signature));
    const count = (kind) => descs.filter(d => d.kind === kind).length;
    const result = {
        averages: averages, trials: MANA_SIM_TRIALS, descs: descs,
        counts: { land: count('land'), source: count('source') + count('boost'), fetch: count('fetch'), extra: count('extra'), draw: count('draw') }
    };
    if (manaSimCache.size >= MANA_SIM_CACHE_MAX) manaSimCache.delete(manaSimCache.keys().next().value);
    manaSimCache.set(signature, result);
    return result;
}

// グラフの横の目盛り線と、左の数字。y は値から縦の位置を返す関数
function svgYGrid(left, right, y, maxY, step) {
    let svg = '';
    for (let v = 0; v <= maxY; v += step) {
        svg += '<line class="ms-grid" x1="' + left + '" x2="' + right + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"/>' +
            '<text class="ms-axis" x="' + (left - 4) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end">' + v + '</text>';
    }
    return svg;
}

function renderManaSimChart() {
    const box = document.getElementById('manaSimChart');
    const note = document.getElementById('manaSimNote');
    if (!box) return;
    const r = getManaSimResult();
    if (r.reason) {
        box.innerHTML = '<div class="mana-sim-empty">' + r.reason + '</div>';
        if (note) note.innerText = '';
        setAnalysisSummary('manaSimPanel', '計算できません');
        return;
    }
    setAnalysisSummary('manaSimPanel', [5, 10].filter(tn => tn <= r.averages.length).map(tn => tn + 'T ' + r.averages[tn - 1].toFixed(1)).join(' ／ '));

    const W = 340, H = 160, L = 24, R = 8, T = 8, B = 20;
    const turns = r.averages.length;
    const maxY = Math.max(Math.ceil(Math.max(...r.averages, turns) / 5) * 5, 5);
    const x = (i) => L + (W - L - R) * (i / (turns - 1));
    const y = (v) => T + (H - T - B) * (1 - v / maxY);

    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="ターン別の出せるマナの平均">' + svgYGrid(L, W - R, y, maxY, 5);
    [1, 5, 10, 15, 20].filter(tn => tn <= turns).forEach(tn => {
        svg += '<text class="ms-axis" x="' + x(tn - 1).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle">' + tn + '</text>';
    });
    // 目安: 毎ターン土地を1枚ずつ置いた場合（ターン数 = マナ数）
    svg += '<line class="ms-ref" x1="' + x(0).toFixed(1) + '" y1="' + y(1).toFixed(1) + '" x2="' + x(turns - 1).toFixed(1) + '" y2="' + y(turns).toFixed(1) + '"/>';
    svg += '<polyline class="ms-line" points="' + r.averages.map((v, i) => x(i).toFixed(1) + ',' + y(v).toFixed(1)).join(' ') + '"/>';
    r.averages.forEach((v, i) => {
        svg += '<circle class="ms-dot" cx="' + x(i).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="2.2"><title>' + (i + 1) + 'ターン目: 平均 ' + v.toFixed(2) + ' マナ</title></circle>';
    });
    svg += '</svg>';
    box.innerHTML = svg;

    if (note) {
        // 代表的なターンの数値を、見出し付きの小さな表で示す
        const picks = [1, 3, 5, 10, 20].filter(tn => tn <= turns);
        note.innerHTML = '<table class="ms-table">' +
            '<tr><th>ターン</th>' + picks.map(tn => '<td>' + tn + '</td>').join('') + '</tr>' +
            '<tr><th>出せるマナ（平均）</th>' + picks.map(tn => '<td><b>' + r.averages[tn - 1].toFixed(1) + '</b></td>').join('') + '</tr>' +
            '</table>' +
            '<span class="ms-legend"><i class="solid"></i>出せるマナ（平均） <i class="dashed"></i>毎ターン土地を1枚置いた場合</span>';
        note.title = r.trials.toLocaleString() + '回プレイした平均です。土地 ' + r.counts.land + '枚、マナを出すパーマネント ' + r.counts.source +
            '枚、土地を持ってくるカード ' + r.counts.fetch + '枚、追加の土地プレイ ' + r.counts.extra + '枚、カードを引くカード ' + r.counts.draw + '枚として計算しています。';
    }
}

// 「ターン別の出せるマナ」の前提条件・補足を小窓で表示する
function openManaSimInfo() {
    const modal = document.getElementById('manaSimInfoModal');
    const body = document.getElementById('manaSimInfoBody');
    if (!modal || !body) return;
    const r = getManaSimResult();

    let deckHtml;
    if (r.reason) {
        deckHtml = '<p class="muted">' + escapeHtml(r.reason) + '</p>';
    } else {
        const lands = r.descs.filter(d => d.kind === 'land');
        const sources = r.descs.filter(d => d.kind === 'source');
        const fetches = r.descs.filter(d => d.kind === 'fetch');
        const extras = r.descs.filter(d => d.kind === 'extra');
        const draws = r.descs.filter(d => d.kind === 'draw');
        const boosters = r.descs.filter(d => d.kind === 'boost');
        const landNote = (d) => [d.delayed ? 'タップイン' : '', d.tapBelow ? '他の土地が' + d.tapBelow + '枚未満ならタップイン' : '', d.tapAbove ? '他の土地が' + (d.tapAbove + 1) + '枚以上ならタップイン' : '',
            d.needMask ? '指定の土地タイプが無ければタップイン' : '', d.tapBasicBelow ? '基本土地が' + d.tapBasicBelow + '枚未満ならタップイン' : '',
            d.needLands ? '土地' + d.needLands + '枚から' + d.boosted + 'マナ' : (d.mana >= 2 ? d.mana + 'マナ' : ''), d.mana === 0 && !d.needLands ? 'マナは出ない' : '',
            d.bounce ? '土地を1枚手札に戻す' : '', d.sacLands ? '土地を' + d.sacLands + '枚生け贄' : ''].filter(Boolean).join('・');
        const special = lands.filter(d => landNote(d));
        const fetchNote = (d) => [d.cost + 'マナ', (d.landTypes ? '特定の土地タイプ' : (d.basicOnly ? '基本土地' : '土地')) + d.count + '枚' + (d.landTapped ? '（タップ状態）' : ''),
            d.toHand ? '手札にも' + d.toHand + '枚' : '', d.sacLands ? '土地を' + d.sacLands + '枚生け贄' : ''].filter(Boolean).join('・');
        deckHtml = '<ul>' +
            '<li><b>土地 ' + lands.length + '枚</b>（土地面を持つ両面カードを含む）' +
                '<br><span class="muted">特別な扱いをする土地: ' +
                (special.length ? special.map(d => escapeHtml(d.name) + '（' + landNote(d) + '）').join('、') : 'なし') + '</span></li>' +
            '<li><b>マナを出すパーマネント ' + sources.length + '枚</b><br><span class="muted">' +
                (sources.length ? sources.map(d => escapeHtml(d.name) + '（' + d.cost + 'マナで' + d.mana + 'マナ' + (d.delayed ? '・次のターンから' : '') + '）').join('、') : 'なし') + '</span></li>' +
            '<li><b>土地のマナを増やすカード ' + boosters.length + '枚</b><br><span class="muted">' +
                (boosters.length ? boosters.map(d => escapeHtml(d.name) + '（' + [d.cost + 'マナ', d.perLand > 0 ? '土地1枚につき+' + (Math.round(d.perLand * 100) / 100) + 'マナ' : '', d.landfallMana > 0 ? '土地を出すたび+' + d.landfallMana + 'マナ' : ''].filter(Boolean).join('・') + '）').join('、') : 'なし') + '</span></li>' +
            '<li><b>土地を持ってくるカード ' + fetches.length + '枚</b><br><span class="muted">' +
                (fetches.length ? fetches.map(d => escapeHtml(d.name) + '（' + fetchNote(d) + '）').join('、') : 'なし') + '</span></li>' +
            '<li><b>追加で土地を置けるカード ' + extras.length + '枚</b><br><span class="muted">' +
                (extras.length ? extras.map(d => escapeHtml(d.name) + '（' + d.cost + 'マナ・' + (d.once ? 'そのターンだけ' : '毎ターン') + '+' + d.count + '枚）').join('、') : 'なし') + '</span></li>' +
            '<li><b>カードを引くカード ' + draws.length + '枚</b><br><span class="muted">' +
                (draws.length ? draws.map(d => escapeHtml(d.name) + '（' + d.cost + 'マナ・' +
                    [d.draw < 0 ? 'X枚引く' : (d.draw > 0 ? d.draw + '枚引く' : ''), d.perTurn > 0 ? '毎ターン' + d.perTurn + '枚' : '',
                     d.discard > 0 ? d.discard + '枚捨てる' : '', d.putTop > 0 ? d.putTop + '枚戻す' : '', d.landNow > 0 ? '土地を追加で' + d.landNow + '枚置ける' : '', d.landfallDraw > 0 ? '土地を出すたび' + d.landfallDraw + '枚' : ''].filter(Boolean).join('、') + '）').join('、') : 'なし') + '</span></li>' +
            '</ul>';
    }

    body.innerHTML =
        '<div><h4>このグラフについて</h4>' +
        '<p style="margin:0;">今読み込んでいるデッキで、1ターン目から' + MANA_SIM_TURNS + 'ターン目まで実際にプレイしたものとして、各ターンに出せるマナの合計を求めています。' +
        MANA_SIM_TRIALS.toLocaleString() + '回プレイした平均です。点線は「毎ターン土地を1枚ずつ置けた場合」の目安です。</p></div>' +

        '<div><h4>前提条件</h4><ul>' +
        '<li>統率者を含めて<b>100枚</b>のデッキで、全カードの情報が取得済みのときだけ計算します。</li>' +
        '<li>使うのは<b>デッキ内のカードだけ</b>です。統率者を除く99枚を山札にします。</li>' +
        '<li>同じデッキなら毎回同じ結果になります。</li>' +
        '</ul></div>' +

        '<div><h4>プレイの進め方</h4><ol>' +
        '<li><b>初手</b>: 7枚引きます。土地が2〜5枚でなければ引き直します（1回目は7枚のまま、2回目は1枚を山札の下へ）。</li>' +
        '<li><b>毎ターン</b>: 1枚引き（1ターン目も引きます）、土地を1枚置き、払える範囲でマナを伸ばすカードを唱えます。</li>' +
        '<li><b>唱える順</b>: すぐ使えてコスト以上のマナを出すものを最優先し、次にコストあたりの伸びが大きいものを選びます。</li>' +
        '<li><b>土地の置き方</b>: アンタップで出る土地のマナがそのターンに役立たないなら、タップインの土地を先に置きます。</li>' +
        '<li><b>カードを引く</b>: マナを伸ばすカードを唱え終えて余ったマナで、カードを引くカードを唱えます。引いた土地やマナ加速は、同じターンのうちに使えれば使います。</li>' +
        '<li><b>手札の上限</b>: ターン終了時に7枚を超えていたら、不要なカードから捨てます。</li>' +
        '</ol></div>' +

        '<div><h4>マナ源の扱い</h4><ul>' +
        '<li><b>ライフを支払えばアンタップで出る土地</b>（ショックランド、両面カードの土地面など）は、支払ってアンタップで出します。ライフの残りは管理していません。</li>' +
        '<li><b>戦場の土地で決まるタップイン</b>（「他の土地が2枚以上なければタップ」「2枚以下でなければタップ」「平地か島が無ければタップ」「基本土地が2枚以上なければタップ」）は、そのときの戦場の土地で判定します。「いずれかのプレイヤーのライフが13以下でなければタップ」はタップインとして扱います。それ以外の条件付きタップイン（手札の土地を公開するものなど）は、条件を満たしたものとしてアンタップで出します。</li>' +
        '<li><b>土地が一定枚数そろうとマナが出る・増える土地</b>（偽神の神殿など）は、その枚数に達してから数えます。</li>' +
        '<li><b>土地を手札に戻す土地・土地を生け贄にする土地</b>（バウンスランド、睡蓮の原野など）は、土地が足りるときだけ置き、戻した・失った土地の分を差し引きます。</li>' +
        '<li><b>フェッチランド</b>は、持ってきた土地の1マナとして数えます。</li>' +
        '<li><b>クリーチャー</b>のマナは、出した次のターンから使えます（速攻持ちを除く）。</li>' +
        '<li>起動にマナが要る能力は、そのマナを差し引いた正味の量で数えます。条件付きでマナが増える能力（獰猛など）は、条件なしで出せる量だけを数えます。条件付きの能力しか無いもの（金属術のモックスなど）は、条件を満たしたものとして1マナだけ数えます。</li>' +
        '<li><b>土地を持ってくるカード</b>は「森カード」のような土地タイプ指定も読み取り、デッキ内の該当する土地だけを持ってきます。起動して使うものは起動コストも足し、土地の生け贄が要るものは差し引きます。</li>' +
        '<li><b>土地のマナを増やすカード</b>（土地につけるオーラ、「土地をタップしてマナを出すたび追加で1マナ」、土地が出るたびにマナや宝物が出るものなど）を数えます。特定の土地タイプだけに効くものは、デッキの土地のうち該当する割合で効くものとします。</li>' +
        '<li><b>アンタップしないマナ源</b>（魔力の櫃など）は、毎ターン使えないので数えません。</li>' +
        '<li>統率者戦のデッキなので、基本土地以外は<b>各1枚</b>の前提です。</li>' +
        '</ul></div>' +

        '<div><h4>カードを引く効果の扱い</h4><ul>' +
        '<li><b>数えるもの</b>: 呪文そのものの効果、戦場に出たときの効果、自分のターンに毎回無条件で引く効果（アップキープごと、全員が引くものの自分の分、タップだけで引ける能力、プレインズウォーカーのプラス能力、自分の土地が出るたびに引く効果）。</li>' +
        '<li><b>引いた後に捨てる・戻す</b>カードは、不要なカードから手放します。山札の上に戻した分は、次に引くカードが無駄になります。</li>' +
        '<li><b>枚数が状況で変わるもの</b>（「〜1つにつき1枚」「〜に等しい枚数」）は、2枚と見積もります。マナ・コストに X を含む呪文は、余ったマナをすべて注ぎ込みます。</li>' +
        '<li><b>数えないもの</b>: 「〜するたび」「〜なら引く」などの条件付きの効果、コストを払って引く起動型能力、サイクリング、サーチや「手札に加える」効果、手札を入れ替える効果（Wheel of Fortune など）、打ち消し呪文、コイン投げやダイスで決まる効果、毎ターン「引いて同じ枚数を捨てる」だけの効果。1回かぎりの「引いて捨てる」呪文は、不要なカードを捨てて入れ替えるものとして数えます。</li>' +
        '<li>追加コスト（生け贄やライフの支払いなど）は、支払えるものとして扱います。</li>' +
        '</ul></div>' +

        '<div><h4>このデッキでの分類</h4>' + deckHtml + '</div>' +

        '<div><h4>省略していること</h4><ul>' +
        '<li><b>色は見ていません。</b>マナの数だけで唱えられるかを判定します。</li>' +
        '<li><b>統率者は唱えません。</b>統率者自身がマナを出すデッキでは低めに出ます。</li>' +
        '<li><b>使い切りのマナは数えません。</b>宝物トークン、生け贄で出すマナ、儀式呪文などです。</li>' +
        '<li>「〜の数だけマナを出す」のような能力は、1マナとして数えます。</li>' +
        '<li>他のカードにマナ能力を与えるカード（クリーチャーをマナ源にするものなど）、色や状況で効果が変わるマナ増加は反映していません。</li>' +
        '<li>判定はルール文の決まった言い回しを読み取っているので、珍しい書き方のカードは「その他」として扱われることがあります。上の「このデッキでの分類」で確認できます。</li>' +
        '</ul></div>';
    modal.classList.add('show');
}

function closeManaSimInfo() {
    const modal = document.getElementById('manaSimInfoModal');
    if (modal) modal.classList.remove('show');
}
