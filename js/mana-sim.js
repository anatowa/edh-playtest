// ターン別の出せるマナのシミュレーション（計算部分）。
// ルール文からカードを分類し（classifyForManaSim）、ゲームを何度も回して平均を求める（simulateManaByTurn）。
// 画面（DOM）には触らない。変更したら tests/mana-sim.test.js を実行すること。

// -------------------------------------------------------------------------
// ターン別マナのシミュレーション
// 初手7枚から20ターン目まで実際にプレイしたものとして、各ターンに出せるマナの平均を求める。
// -------------------------------------------------------------------------
const MANA_SIM_TRIALS = 30000;
const MANA_SIM_TURNS = 20;

// 文字列から決まる乱数（同じデッキなら毎回同じ結果になるようにする）
function seededRandom(seedText) {
    let h = 1779033703 ^ seedText.length;
    for (let i = 0; i < seedText.length; i++) {
        h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353);
        h = (h << 13) | (h >>> 19);
    }
    let a = h >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// ルール文から「タップで出せるマナ」を読み取る（起動コストのマナは差し引いた正味の量）。
// 戻り値: base 無条件で出せる量 / boosted・needLands 「土地をN枚以上コントロールしていれば」出せる量と、その N
function parseTapMana(text) {
    const res = { base: 0, boosted: 0, needLands: 0 };
    let conditional = 0;
    const re = /([^.\n:]*):[ \t]*(?:for each [^,.\n]*, |choose a color[^.\n]*\. )?add ([^.\n]*)([^\n]*)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        const cost = m[1];
        const effect = m[2];
        const rest = m[3];
        if (!cost.includes('{t}')) continue;
        // 生け贄や追放などが必要な能力は、毎ターン使えるマナ源として数えない
        if (/sacrifice|exile|discard|remove|return/.test(cost)) continue;
        let costMana = 0;
        (cost.match(/\{[^}]+\}/g) || []).forEach(sym => {
            const inner = sym.slice(1, -1);
            if (inner === 't' || inner === 'q') return;
            costMana += /^\d+$/.test(inner) ? parseInt(inner, 10) : 1;
        });
        let amount = 0;
        effect.split(/,| or /).forEach(part => {
            const n = (part.match(/\{[^}]+\}/g) || []).length;
            if (n > amount) amount = n;
        });
        if (amount === 0) {
            const word = effect.match(/\b(two|three|four|five|six|seven|eight|nine|ten) mana\b/);
            if (word) amount = MANA_SIM_NUMBERS[word[1]];
            else if (/\bmana\b/.test(effect)) amount = 1;
        }
        const net = amount - costMana;
        if (net <= 0) continue;
        const lands = rest.match(/activate only if you control (two|three|four|five|six|seven|eight) or more lands/);
        if (lands) {
            if (net > res.boosted) { res.boosted = net; res.needLands = MANA_SIM_NUMBERS[lands[1]]; }
        } else if (/activate only if/.test(rest) || /[—|]/.test(cost)) {
            if (net > conditional) conditional = net;
        } else if (net > res.base) {
            res.base = net;
        }
    }
    // 条件付きの能力しか無いものは、条件を満たしたものとして1マナだけ数える
    if (res.base === 0 && res.needLands === 0 && conditional > 0) res.base = 1;
    if (res.boosted <= res.base) { res.boosted = 0; res.needLands = 0; }
    return res;
}

// 無条件にタップ状態で出るかどうか（「〜でないかぎり」「支払ってもよい」などの条件付きはアンタップ扱い）
function entersTappedUnconditionally(text) {
    const sentences = text.split(/[.\n]/);
    for (let i = 0; i < sentences.length; i++) {
        const st = sentences[i];
        if (!/enters (the battlefield )?tapped/.test(st)) continue;
        if (/unless|you may|if you don't|if you control/.test(st)) continue;
        if (i > 0 && /you may/.test(sentences[i - 1])) continue;
        return true;
    }
    return false;
}

// 「コスト: 効果」の形の行（起動型能力）かどうか。プレインズウォーカーの忠誠度能力は含めない
function isActivatedAbilityLine(line) {
    return /^[^.]*:/.test(line) && !/^\s*[+−-]?\d+:/.test(line);
}

// text の idx 文字目を含む行と、その文の中で idx より前の部分を返す
function manaSimContextAt(text, idx) {
    const lineStart = text.lastIndexOf('\n', idx - 1) + 1;
    let lineEnd = text.indexOf('\n', idx);
    if (lineEnd < 0) lineEnd = text.length;
    const sentenceStart = Math.max(lineStart, text.lastIndexOf('.', idx - 1) + 1);
    return { line: text.slice(lineStart, lineEnd), before: text.slice(sentenceStart, idx) };
}

// ルール文から「自分がカードを引く効果」を読み取る。hasX はマナ・コストに X を含むかどうか。
// 戻り値: draw 唱えたときに引く枚数（-1 は X 枚）/ perTurn 毎ターン追加で引く枚数 / discard 引いた後に捨てる枚数 / putTop 山札の上に戻す枚数
function parseDrawInfo(text, hasX) {
    const info = { draw: 0, perTurn: 0, discard: 0, putTop: 0 };
    // 手札を入れ替える類、打ち消し呪文、コイン投げやダイスで決まるものは扱わない
    if (/discards? (your|their) hand|shuffles? (your|their) hand|cards in (your|their) hand on the bottom|(^|\n)counter target|flip a coin|roll a d20/.test(text)) return info;
    const numbers = MANA_SIM_NUMBERS;
    const beginRe = /at the beginning of (your|each|each player's) (upkeep|draw step|end step|first main phase|precombat main phase|postcombat main phase)/;
    // 「次の中から選ぶ」形式の能力は、選択肢（• で始まる行）が前の行の条件を引き継ぐ
    const sentences = [];
    let context = '';
    text.split('\n').forEach(rawLine => {
        let line = rawLine.trim();
        const bullet = line.startsWith('•');
        const loyalty = line.match(/^([+−-]?)(\d+): ?/);
        if (loyalty) {
            // プレインズウォーカーの大きなマイナス能力は、使えないものとして数えない
            if (loyalty[1] !== '+' && parseInt(loyalty[2], 10) >= 4) return;
            // プラスか 0 の忠誠度能力は毎ターン使えるものとして数える
            if (loyalty[1] === '+' || loyalty[2] === '0') {
                line.slice(loyalty[0].length).split('.').forEach(part => sentences.push({ text: part, context: 'perTurn' }));
                return;
            }
            line = line.slice(loyalty[0].length);
        } else if (isActivatedAbilityLine(line)) {
            // 起動型能力は、タップだけで毎ターン引けるもの（一つの指輪など）を除いて数えない
            if (!/^\{t\}: /.test(line) || /activate only|on top of|sacrifice/.test(line)) return;
            line.slice(5).split('.').forEach(part => sentences.push({ text: part, context: 'perTurn' }));
            return;
        }
        if (!bullet) {
            context = '';
            if (/choose/.test(line)) {
                if (beginRe.test(line)) context = 'perTurn';
                else if (/whenever|at the beginning of|\bdies\b|leaves the battlefield/.test(line)) context = 'skip';
            }
        }
        line.split('.').forEach(part => sentences.push({ text: part, context: bullet ? context : '' }));
    });

    for (let i = 0; i < sentences.length; i++) {
        const st = sentences[i].text;
        const ctx = sentences[i].context;
        if (ctx === 'skip') continue;
        const m = st.match(/\bdraws? (a card|an additional card|cards equal to|that many cards|(\w+) (?:additional )?cards)/);
        if (!m) continue;
        const before = st.slice(0, m.index);
        const next = sentences[i + 1] ? sentences[i + 1].text : '';
        if (before.includes(':')) continue;
        // 自分以外が引く効果、置換効果（「引く場合、代わりに」）は数えない。全員が毎ターン引くものは自分の分を数える
        const someoneElse = /(opponents?|each player|that player|its controller|their controller|its owner|defending player) (may )?$/.test(before);
        const everyone = /(each player|that player) (may )?$/.test(before) &&
            (/at the beginning of (your (upkeep|draw step|end step)|each player's (upkeep|draw step))/.test(before) || (ctx === 'perTurn' && /each player (may )?$/.test(before)));
        if (someoneElse && !everyone) continue;
        if (/would $/.test(before) || /instead/.test(st)) continue;
        // 「〜するたび」「死亡したとき」など、起きるかどうか分からない誘発は数えない
        if (/whenever|\bdies\b|leaves the battlefield|is put into|attacks|deals (combat )?damage|becomes/.test(before)) continue;
        // 「〜なら引く」のような条件付きは数えない（「そうしたなら」「唱えていたなら」は条件を満たせるので数える）
        if (ctx !== 'perTurn' && /\bif\b/.test(before.replace(/if (this artifact|this creature|it) is untapped/, '')) && !/\bif (you do|you cast it|it was cast)\b/.test(before)) continue;
        if (/^ if /.test(st.slice(m.index + m[0].length))) continue;
        // 「〜するたび、〜してもよい。そうしたなら引く」は、前の文の誘発条件を引き継ぐ
        if (/\bif you do\b/.test(before) && i > 0 && /whenever|\bdies\b|attacks|deals (combat )?damage/.test(sentences[i - 1].text)) continue;
        // 引いた分を戻すかライフを払うもの（森の知恵など）は、手札が増えないので数えない
        if (/drawn this turn/.test(st + next)) continue;

        let n;
        // 「〜1つにつき1枚」は枚数が状況次第なので2枚と見積もる
        if (m[1] === 'a card' || m[1] === 'an additional card') n = /^ for each/.test(st.slice(m.index + m[0].length)) ? 2 : 1;
        else if (m[1] === 'cards equal to' || m[1] === 'that many cards') n = 2; // 枚数が状況次第のものは2枚と見積もる
        else if (m[2] === 'x') n = hasX ? -1 : 2; // マナで決まる X だけ余ったマナを注ぎ込む。それ以外の X は2枚と見積もる
        else if (numbers[m[2]] !== undefined) n = numbers[m[2]];
        else continue;

        // 引いた後に捨てる・山札に戻す枚数（同じ文か、次の文に書かれている）
        const tail = st.slice(m.index) + ' ' + next;
        let discard = 0, putTop = 0;
        const dm = tail.match(/discards? (a|an|one|two|three|four) cards?/);
        if (dm) discard = numbers[dm[1]];
        const pm = tail.match(/puts? (a|an|one|two|three) cards? from your hand on (top of|the bottom of) your library/);
        if (pm) { if (pm[2] === 'top of') putTop = numbers[pm[1]]; else discard += numbers[pm[1]]; }

        // 毎ターン引くもの。引いた後に捨てる分は差し引く（差し引きで増えないものは数えない）
        if (ctx === 'perTurn') { if (n - discard - putTop > 0) info.perTurn += n - discard - putTop; continue; }
        if (/at the beginning of/.test(before)) {
            // 自分のターンに毎回、無条件で引くものだけを数える
            if (beginRe.test(before) && !/\bif\b/.test(before.replace(/if (this artifact|this creature|it) is untapped/, '')) && n - discard - putTop > 0) {
                info.perTurn += n - discard - putTop;
            }
            continue;
        }

        const value = (n < 0 ? 99 : n) - discard - putTop;
        const current = (info.draw < 0 ? 99 : info.draw) - info.discard - info.putTop;
        if (info.draw === 0 || value > current) { info.draw = n; info.discard = discard; info.putTop = putTop; }
    }
    return info;
}

const MANA_SIM_NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const MANA_SIM_LAND_TYPES = ['plains', 'island', 'swamp', 'mountain', 'forest'];

// 基本土地の名前（日本語・英語）と、その基本土地タイプ
const MANA_SIM_BASIC_NAME_TYPES = { '平地': 'plains', '島': 'island', '沼': 'swamp', '山': 'mountain', '森': 'forest',
    plains: 'plains', island: 'island', swamp: 'swamp', mountain: 'mountain', forest: 'forest' };
// 小文字にしたタイプ行。基本土地なのに土地タイプが書かれていない（カード情報が仮のまま 'Basic Land' だけの）ときは、
// 名前から土地タイプを補う（補わないと、島をコントロールしていればアンタップで出る土地などを、常にタップインと数えてしまう）
function manaSimTypeLine(c) {
    const type = String(c.typeLine || '').toLowerCase();
    if (!/\bbasic\b/.test(type) || /plains|island|swamp|mountain|forest/.test(type)) return type;
    const tp = MANA_SIM_BASIC_NAME_TYPES[String(c.name || '').trim().toLowerCase()];
    return tp ? type + ' — ' + tp : type;
}

// カード1枚を、シミュレーション用の役割に分類する
// kind: 'land' 土地 / 'source' マナを出すパーマネント / 'boost' 土地のマナを増やすパーマネント / 'fetch' 土地を戦場に出すカード /
//       'extra' 追加の土地プレイ / 'draw' カードを引く / 'other'
function classifyForManaSim(card) {
    const c = createSafeCardObject(card);
    const type = manaSimTypeLine(c);
    const rawText = String(c.oracleText || '').toLowerCase();
    const produced = Array.isArray(c.producedMana) ? c.producedMana : [];
    const cost = Math.max(0, Math.floor(Number(c.cmc) || 0));
    const numbers = MANA_SIM_NUMBERS;
    const desc = {
        name: c.name, kind: 'other', mana: 0, cost: cost, delayed: false, count: 0, basicOnly: false, landTapped: true,
        draw: 0, perTurn: 0, discard: 0, putTop: 0, refund: 0,
        boosted: 0, needLands: 0,   // 土地が needLands 枚以上あれば boosted マナ出せる
        tapBelow: 0, tapAbove: 0,   // 他の土地が tapBelow 枚未満 / tapAbove 枚より多いとタップイン
        bounce: 0, sacLands: 0,     // 出すときに手札へ戻す土地・生け贄にする土地の枚数
        typeMask: 0, needMask: 0,   // 持っている基本土地タイプ / このどれかの土地が無いとタップイン（ビット列）
        tapBasicBelow: 0,           // 基本土地がこの枚数未満だとタップイン
        types: '', landTypes: null, toHand: 0, once: false, landNow: 0, perLand: 0, landType: '',
        landfallMana: 0, landfallDraw: 0   // 土地が出るたびに出るマナ・引く枚数
    };

    // 変身して土地になるカード（表面が土地でないもの）は、手札から土地として置けないので数えない
    const frontType = type.split(' // ')[0];
    if (type.includes('land') && !frontType.includes('land') && /\btransform|\bconvert/.test(rawText)) return desc;

    // 土地（片面が土地のモードを持つ両面カードも、土地として置くものとして扱う）
    if (type.includes('land')) {
        desc.kind = 'land';
        desc.cost = 0;
        desc.types = type;
        const tap = parseTapMana(rawText.replace(/"[^"]*"/g, ''));
        let mana = tap.base;
        if (mana === 0 && tap.needLands === 0) {
            if (/plains|island|swamp|mountain|forest/.test(type) || produced.length > 0) mana = 1;
            // 土地を探してくる土地（フェッチランドなど）は、持ってきた土地の1マナとして数える
            else if (/search your library for [^.]*\b(land|plains|island|swamp|mountain|forest)\b/.test(rawText)) mana = 1;
            // 基本土地タイプを選ぶ土地、他の土地のコピーになる土地
            else if (/choose a basic land type|as a copy of any land/.test(rawText)) mana = 1;
        }
        desc.mana = mana;
        desc.boosted = tap.boosted;
        desc.needLands = tap.needLands;
        // 「戦場にタップ状態で出す」は、自分ではマナを出せない土地（進化する未開地など）が持ってきた土地のこと
        desc.delayed = entersTappedUnconditionally(rawText) || /enter tapped as a copy/.test(rawText) || (tap.base === 0 && /onto the battlefield tapped/.test(rawText)) ||
                       /enters tapped unless a player has 13 or less life/.test(rawText);
        MANA_SIM_LAND_TYPES.forEach((tp, i) => { if (type.includes(tp)) desc.typeMask |= (1 << i); });
        // 「平地か島をコントロールしていないかぎりタップ」「基本土地を2つ以上コントロールしていないかぎりタップ」
        const check = rawText.match(/enters tapped unless you control an? (plains|island|swamp|mountain|forest)(?: or an? (plains|island|swamp|mountain|forest))?\b/);
        if (check) [check[1], check[2]].forEach(tp => { if (tp) desc.needMask |= (1 << MANA_SIM_LAND_TYPES.indexOf(tp)); });
        if (/enters tapped unless you control two or more basic lands/.test(rawText)) desc.tapBasicBelow = 2;
        const below = rawText.match(/enters tapped unless you control (two|three) or more other lands/);
        if (below) desc.tapBelow = numbers[below[1]];
        const above = rawText.match(/enters tapped unless you control (two|three) or fewer other lands/);
        if (above) desc.tapAbove = numbers[above[1]];
        if (mana > 0) {
            if (/return (a|an untapped) (land|plains|island|swamp|mountain|forest) you control to its owner's hand/.test(rawText)) desc.bounce = 1;
            const sac = rawText.match(/enters, sacrifice (a|two) lands?\b/) || rawText.match(/sacrifice (an|two) untapped (?:lands?|plains|island|swamp|mountain|forest) instead/);
            if (sac) desc.sacLands = sac[1] === 'two' ? 2 : 1;
        }
        return desc;
    }

    // 注釈文（括弧内）と、他のカードに与える能力（引用符内）は、そのカード自身の能力ではないので除く
    const text = rawText.replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '');
    const isPermanent = /artifact|creature|enchantment|planeswalker/.test(type);
    const hasX = /\{x\}/i.test(String(c.manaCost || ''));
    // マナ・コストが無く、待機でしか唱えられないカード（太陽のタリスマンなど）は、すぐには使えないので数えない
    if (cost === 0 && !String(c.manaCost || '') && /\bsuspend \d/.test(rawText)) return desc;
    const symbolCost = (s) => {
        let v = 0;
        (s.match(/\{[^}]+\}/g) || []).forEach(sym => {
            const inner = sym.slice(1, -1);
            if (inner === 't' || inner === 'q' || inner === 'x') return;
            v += /^\d+$/.test(inner) ? parseInt(inner, 10) : 1;
        });
        return v;
    };

    // 土地を戦場に出すカード（土地サーチ呪文、戦場に出たとき土地を持ってくるクリーチャーなど）。「森カード」のような土地タイプ指定も含む
    const landWord = '\\b(?:land|plains|island|swamp|mountain|forest)\\b';
    const fetchMatch = text.match(new RegExp('search your library for ([^.]*?' + landWord + '[^.]*?)(?:\\.|,? and) ?(?:[^.]*?)onto the battlefield( tapped)?')) ||
                       text.match(new RegExp('search your library for ([^.]*?' + landWord + '[^.]*?)onto the battlefield( tapped)?'));
    if (fetchMatch && !/into your hand/.test(fetchMatch[0])) {
        const fetchCtx = manaSimContextAt(text, fetchMatch.index);
        const before = fetchCtx.before;
        const what = fetchMatch[1];
        const many = what.split(/,| where /)[0].match(/\b(two|three|four|five|six|seven|eight|nine|ten)\b/);
        const count = many && /put (them|those cards|both|that many)/.test(fetchMatch[0]) ? numbers[many[1]] : 1;
        // 土地の生け贄が必要なものは、その分を差し引く（差し引きで増えないものは数えない）
        const upTo = text.slice(0, fetchMatch.index + fetchMatch[0].length);
        const sac = /sacrifice any number of lands/.test(upTo) ? 99 : (/sacrifice two lands/.test(upTo) ? 2 : (/sacrifice a land\b/.test(upTo) ? 1 : 0));
        // 起きるかどうか分からないもの（対戦相手の土地の枚数しだい、死亡時、戦闘ダメージ時など）と、大きなマイナスの忠誠度能力は数えない
        const unsure = /controls more lands|opponent's control|\bdies\b|leaves the battlefield|turned face up|deals combat damage|is dealt damage|grandeur|from your graveyard:/.test(fetchCtx.line) ||
                       /^\s*[−-]([4-9]|\d\d):/.test(fetchCtx.line);
        if (!unsure) {
            if (count - sac <= 0) return desc;
            desc.kind = 'fetch';
            desc.count = count;
            desc.sacLands = sac;
            desc.basicOnly = /\bbasic\b/.test(what);
            const types = MANA_SIM_LAND_TYPES.filter(t => what.includes(t));
            desc.landTypes = (types.length > 0 && !/\bland\b/.test(what)) ? types : null;
            desc.landTapped = !!fetchMatch[2];
            desc.toHand = /the other into your hand/.test(text) ? 1 : 0;
            // 起動型能力で持ってくるものは、起動コストのマナも足す
            if (before.includes(':')) desc.cost = (/channel/.test(before) ? 0 : desc.cost) + symbolCost(before.slice(0, before.lastIndexOf(':')));
            return desc;
        }
    }
    // 着陸船トークン（{2} と生け贄で基本土地をタップ状態で出す）を無条件に生成するカード
    const lander = text.match(/(?:^|\n|\. )(?:when [^,.\n]* enters, )?(?:you )?create (a|two) lander tokens?/);
    if (lander) {
        desc.kind = 'fetch';
        desc.count = lander[1] === 'two' ? 2 : 1;
        desc.basicOnly = true;
        desc.cost += 2 * desc.count;
        return desc;
    }

    // 上陸（自分の土地が出るたび）でマナが出る・カードを引くパーマネント。宝物を生成するものも1マナとして数える
    const landfallMana = isPermanent && /whenever a land you control enters, (add one mana|add \{|create a treasure token|create a food token or a treasure token)/.test(text) ? 1 : 0;
    const landfallDraw = isPermanent && /whenever a land you control enters, (you gain 1 life and |you may )?draw a card/.test(text) ? 1 : 0;

    // 追加の土地プレイ。「各ターン」は置いてある間ずっと、「このターン」は1回かぎり
    let landNow = 0;
    const extra = text.match(/play (an|one|two|three|up to two|up to three) additional lands? (on each of (?:your|their) turns|during each of (?:your|their) turns|this turn)/);
    if (extra) {
        const ctx = manaSimContextAt(text, extra.index);
        const n = numbers[extra[1].replace('up to ', '')];
        if (extra[2] === 'this turn') {
            if (!isActivatedAbilityLine(ctx.line) && !/whenever|as long as/.test(ctx.line)) landNow = n;
        } else if (isPermanent && !/as long as/.test(ctx.before) && !/return it to its owner's hand/.test(text)) {
            desc.kind = 'extra';
            desc.count = n;
            desc.perTurn = parseDrawInfo(text, hasX).perTurn;
            desc.landfallDraw = landfallDraw;
            return desc;
        }
    }
    const putLand = text.match(/put (a|up to two) land cards? from your hand onto the battlefield/);
    if (putLand && landNow === 0) {
        const ctx = manaSimContextAt(text, putLand.index);
        if (!isActivatedAbilityLine(ctx.line) && !/whenever|at the beginning of/.test(ctx.before)) landNow = putLand[1] === 'a' ? 1 : 2;
    }

    if (isPermanent) {
        const tap = parseTapMana(text);
        // アンタップ・ステップにアンタップしないもの（魔力の櫃など）は、毎ターン使えるマナ源に数えない
        let mana = /doesn't untap during your untap step/.test(text) ? 0 : tap.base;
        // ルール文が手元に無いときは、「出せるマナ」の情報だけで1マナ出るものとして扱う
        if (mana === 0 && !rawText && produced.length > 0) mana = 1;
        // 土地につけて、その土地のマナを増やすオーラ（繁茂など）
        const aura = text.match(/enchanted (?:land|plains|island|swamp|mountain|forest) is tapped for mana, its controller adds an additional ([^.\n]*)/);
        if (mana === 0 && aura) mana = (aura[1].match(/\{[^}]+\}/g) || []).length || (/\btwo\b/.test(aura[1]) ? 2 : 1);
        // タップで土地（やパーマネント）をアンタップするもの（東屋のエルフなど）は、1マナ出るものとして数える
        if (mana === 0 && /(^|\n|\. ?)\{t\}: untap (another )?target (basic land|snow land|land|plains|island|swamp|mountain|forest|permanent)\b/.test(text)) mana = 1;
        // 自分の第1メイン・フェイズの開始時にマナが出るもの（次のターンから）
        const phase = text.match(/at the beginning of (?:your|each player's) (?:first|precombat) main phase, (?:that player adds|add) ([^.\n]*)/);
        if (mana === 0 && phase) mana = (phase[1].split(' for each ')[0].match(/\{[^}]+\}/g) || []).length || 1;
        if (mana > 0) {
            desc.kind = 'source';
            desc.mana = mana;
            // クリーチャーは出したターンには使えない（速攻持ちを除く）
            desc.delayed = !aura && (!!phase || (type.includes('creature') && !/\bhaste\b/.test(text)) || entersTappedUnconditionally(text));
            // 多重キッカーで蓄積カウンターを置くもの（永遠溢れの杯）は、1回キッカーしたものとして扱う
            const kick = text.match(/multikicker \{(\d+)\}/);
            if (kick && /for each charge counter/.test(text)) desc.cost += parseInt(kick[1], 10);
            return desc;
        }

        // 土地から出るマナを増やすパーマネント（土地1枚につき追加で perLand マナ）
        const more = text.match(/whenever (?:you tap|a player taps) an? (basic )?(land|plains|island|swamp|mountain|forest) for mana, (?:that player adds|add)/) ||
                     text.match(/whenever an? (basic )?(land|plains|island|swamp|mountain|forest) is tapped for mana, its controller adds/);
        const times = text.match(/if you tap an? (basic )?(permanent|land) for mana, it produces (twice|three times)/);
        if ((more && !/until end of turn/.test(manaSimContextAt(text, more.index).before)) || times) {
            desc.kind = 'boost';
            desc.perLand = times ? (times[3] === 'twice' ? 1 : 2) : 1;
            if (times) desc.landType = times[1] ? 'basic' : '';
            else desc.landType = more[2] !== 'land' ? more[2] : (more[1] ? 'basic' : '');
            desc.landfallMana = landfallMana;
            return desc;
        }
        if (landfallMana > 0) {
            desc.kind = 'boost';
            desc.landfallMana = landfallMana;
            return desc;
        }
    }

    // カードを引く呪文・パーマネント（毎ターン引けるのはパーマネントだけ）
    const drawInfo = parseDrawInfo(text, hasX);
    if (!isPermanent) drawInfo.perTurn = 0;
    if (drawInfo.draw !== 0 || drawInfo.perTurn > 0 || landfallDraw > 0) {
        desc.kind = 'draw';
        desc.landfallDraw = landfallDraw;
        desc.draw = drawInfo.draw;
        desc.perTurn = drawInfo.perTurn;
        desc.discard = drawInfo.discard;
        desc.putTop = drawInfo.putTop;
        desc.landNow = landNow;
        // 「土地を最大N枚アンタップする」は、その分のマナが戻ってくるものとして扱う
        const untap = text.match(/untap up to (two|three|four|five) lands/);
        if (untap) desc.refund = Math.min(numbers[untap[1]], desc.cost);
        return desc;
    }
    // そのターンだけ土地を追加で置けるカード
    if (landNow > 0) {
        desc.kind = 'extra';
        desc.once = true;
        desc.count = landNow;
    }
    return desc;
}

// 色マナ（W U B R G）と無色マナ（C）をビットで表す。マナ源が出せる色や、統率者の色マナ・{C} の支払いに使う。
// 「好きな色」は5色だけで、無色は含まない（{C} は無色マナを出せるマナ源でしか払えないため）
const MANA_SIM_COLORS = ['W', 'U', 'B', 'R', 'G', 'C'];
const MANA_SIM_ANY_COLOR = 31;

// カードが出せる色マナと無色マナ（ビット列）。Scryfall の「出せるマナ」が無いときはルール文と土地タイプから読む。
// 色の決まらない土地（フェッチランド、基本土地タイプを選ぶ土地など）は、好きな色を出せるものとして扱う
function manaColorMaskOf(card) {
    const c = createSafeCardObject(card);
    const type = manaSimTypeLine(c);
    const text = String(c.oracleText || '').toLowerCase();
    let mask = 0;
    const addColor = (letter) => { const i = MANA_SIM_COLORS.indexOf(String(letter).toUpperCase()); if (i >= 0) mask |= (1 << i); };
    if (Array.isArray(c.producedMana) && c.producedMana.length > 0) c.producedMana.forEach(addColor);
    else {
        (text.match(/add [^.\n]*/g) || []).forEach(clause => (clause.match(/\{([wubrgc])\}/g) || []).forEach(sym => addColor(sym.charAt(1))));
        if (/mana of any (one )?colou?r|any combination of colors/.test(text)) mask = MANA_SIM_ANY_COLOR;
    }
    MANA_SIM_LAND_TYPES.forEach((tp, i) => { if (type.includes(tp)) mask |= (1 << i); });
    if (mask === 0 && type.includes('land') && /search your library for|choose a basic land type|as a copy of/.test(text)) {
        const fetched = MANA_SIM_LAND_TYPES.map((tp, i) => (text.includes(tp) ? (1 << i) : 0)).reduce((a, b) => a | b, 0);
        mask = fetched && !/\bbasic land\b/.test(text) ? fetched : MANA_SIM_ANY_COLOR;
    }
    return mask;
}

// 統率者を唱えるのに要るもの。マナ・コスト（第1面）から、マナ総量と色マナの記号ごとの「払える色」（ビット列）を読む。
// 混成 {W/U} はどちらの色でも、{2/W} は色で払うものとして数える。{C} は無色マナでしか払えない記号として数える。
// ファイレクシア・マナ {W/P} は生命で払えるので数えない
function commanderCastRequirement(card) {
    const c = createSafeCardObject(card);
    const cost = String(c.manaCost || '').split(' // ')[0];
    const pips = [];
    (cost.match(/\{[^}]+\}/g) || []).forEach(sym => {
        const parts = sym.slice(1, -1).toUpperCase().split('/');
        if (parts.includes('P')) return;
        let mask = 0;
        parts.forEach(part => { const i = MANA_SIM_COLORS.indexOf(part); if (i >= 0) mask |= (1 << i); });
        if (mask > 0) pips.push(mask);
    });
    return { cmc: Math.max(0, Math.floor(Number(c.cmc) || 0)), pips: pips };
}

// 場にあるマナ源の色（units: マナ1つごとの色のビット列）で、色マナの記号 pips をすべて払えるか
function canPayColoredPips(pips, units) {
    if (pips.length === 0) return true;
    if (units.length < pips.length) return false;
    const counts = new Map();
    units.forEach(m => { if (m) counts.set(m, (counts.get(m) || 0) + 1); });
    const masks = [...counts.keys()];
    // 払える色が少ない記号から順に、マナ源を1つずつ割り当てる（行き詰まったら戻ってやり直す）
    const order = pips.slice().sort((a, b) => masks.filter(m => m & a).length - masks.filter(m => m & b).length);
    const assign = (k) => {
        if (k === order.length) return true;
        for (const m of masks) {
            if (!(m & order[k]) || counts.get(m) === 0) continue;
            counts.set(m, counts.get(m) - 1);
            if (assign(k + 1)) return true;
            counts.set(m, counts.get(m) + 1);
        }
        return false;
    };
    return assign(0);
}

// descs: メインデッキ各カードの分類。trials 回プレイして、ターンごとの出せるマナの平均を返す
function simulateManaByTurn(descs, trials, turns, random) {
    return simulateManaGames(descs, trials, turns, random, null).averages;
}

// simulateManaByTurn と同じゲームを回し、commander（commanderCastRequirement の戻り値）が渡されたときは
// 各ターンまでに統率者を唱えられたゲームの割合（castBy）も返す。trackColors が真なら、ターンごとに
// 各色（W U B R G）を出せるアンタップ状態のマナの数の平均（colorAverages[色][ターン]）も返す。
// 色の追跡は乱数を使わないので、averages は変わらない。
// 統率者を唱えられるのは、マナ加速を唱える前（土地を置いた後）か、唱えた後に残ったマナがマナ総量以上で、
// アンタップ状態のマナ源の色で色マナを払えるとき（マナ加速に使ったマナで統率者も唱えた、とは数えない）。
// trace（{ order }）を渡すと、山札を order の順（先頭7枚が初手。マリガンしない）に並べて1回だけ回し、
// ターンごとの出来事を trace.turns に書く（初手から数ターンを進めて見せるため）。trace が無いときの動きは変わらない
function simulateManaGames(descs, trials, turns, random, commander, trackColors, trace) {
    const n = descs.length;
    const totals = new Array(turns).fill(0);
    const lib = new Array(n);
    const isLand = descs.map(d => d.kind === 'land');
    // 土地を手札に戻す土地（バウンスランド）で戻ってくる土地。1マナ出るアンタップインの土地として扱う
    const RETURNED_LAND = { kind: 'land', mana: 1, delayed: false, boosted: 0, needLands: 0, tapBelow: 0, tapAbove: 0, bounce: 0, sacLands: 0, types: '', basic: false, typeMask: 0, needMask: 0, tapBasicBelow: 0, colors: MANA_SIM_ANY_COLOR };
    const castCounts = new Array(turns).fill(0);
    const tracking = !!commander || !!trackColors;
    const colorTotals = MANA_SIM_COLORS.map(() => new Array(turns).fill(0));

    const shuffle = () => {
        if (trace) { for (let i = 0; i < n; i++) lib[i] = trace.order[i]; return; }
        for (let i = 0; i < n; i++) lib[i] = i;
        for (let i = n - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            const tmp = lib[i]; lib[i] = lib[j]; lib[j] = tmp;
        }
    };
    const landsInOpening = () => { let k = 0; for (let i = 0; i < 7 && i < n; i++) if (isLand[lib[i]]) k++; return k; };

    for (let t = 0; t < trials; t++) {
        // マリガン: 土地が2〜5枚でなければ引き直す（1回目は7枚のまま、2回目は1枚を山札の下に送る）
        shuffle();
        let lands = landsInOpening();
        let bottomOne = false;
        if (!trace && (lands < 2 || lands > 5)) {
            shuffle();
            lands = landsInOpening();
            if (lands < 2 || lands > 5) { shuffle(); lands = landsInOpening(); bottomOne = true; }
        }

        const handLands = [];
        const handPlays = [];   // マナを伸ばすカード
        const handDraws = [];   // カードを引くカード
        let others = 0;         // それ以外の手札の枚数
        const topStack = [];    // 山札の上に戻したカード（null は不要なカード）。次に引くときはここから引く
        let libTop = 0;
        let libEnd = n;
        // trace のときだけ使う: 不要なカードは枚数でしか数えないので、名前は別に持つ（手札の分と、山札の上に戻した分）
        const otherNames = [];
        const topNames = [];
        let log = null;         // 今のターンの出来事（trace のときだけ）
        const nameOf = (d) => (d && d.name) || '戻した土地';
        const draw = () => {
            let d;
            if (topStack.length > 0) {
                d = topStack.pop();
                const name = trace ? topNames.pop() : '';
                if (log) log.drew.push(name);
                if (!d) { others++; if (trace) otherNames.push(name); return; }
            } else {
                if (libTop >= libEnd) return;
                d = descs[lib[libTop++]];
                if (log) log.drew.push(nameOf(d));
            }
            if (d.kind === 'land') handLands.push(d);
            else if (d.kind === 'draw') handDraws.push(d);
            else if (d.kind !== 'other') handPlays.push(d);
            else { others++; if (trace) otherNames.push(d.name); }
        };
        // 手札から k 枚を手放す。不要なカード → 引くカード → マナを伸ばすカード → 土地 の順に選ぶ
        const shed = (k) => {
            let shedOthers = 0;
            for (let i = 0; i < k; i++) {
                let gone = null;
                if (others > 0) { others--; shedOthers++; if (trace) gone = otherNames.pop(); }
                else if (handDraws.length > 0) gone = handDraws.pop();
                else if (handPlays.length > 0) gone = handPlays.pop();
                else if (handLands.length > 0) gone = handLands.pop();
                if (log && gone) log.discarded.push(typeof gone === 'string' ? gone : nameOf(gone));
            }
            return shedOthers;
        };
        // 手札から k 枚を山札の上に戻す（手放す順は shed と同じ）
        const putBack = (k) => {
            for (let i = 0; i < k; i++) {
                let back = null;
                if (others > 0) { others--; topStack.push(null); if (trace) back = otherNames.pop(); }
                else if (handDraws.length > 0) { back = handDraws.pop(); topStack.push(back); }
                else if (handPlays.length > 0) { back = handPlays.pop(); topStack.push(back); }
                else if (handLands.length > 0) { back = handLands.pop(); topStack.push(back); }
                else continue;
                if (trace) {
                    const name = typeof back === 'string' ? back : nameOf(back);
                    topNames.push(name);
                    if (log) log.putBack.push(name);
                }
            }
        };
        for (let i = 0; i < 7; i++) draw();
        // 2回目のマリガンで下に送る1枚: 土地が多すぎるときは土地、そうでなければ不要なカードから
        if (bottomOne) {
            if (lands > 5 && handLands.length > 0) handLands.pop();
            else shed(1);
        }

        let ready = 0;          // 毎ターン使えるマナ源の合計
        let pending = 0;        // 次のターンから使えるようになるマナ源の合計
        let landCount = 0;      // 戦場にある土地の枚数
        let readyLands = 0;     // そのうち、マナが出てアンタップしている土地の枚数
        let pendingLands = 0;   // 次のターンから使える土地の枚数
        let rate = 0;           // 土地1枚につき追加で出るマナ（マナを増やすパーマネントの分）
        let lfMana = 0;         // 土地が出るたびに出るマナ
        let lfDraw = 0;         // 土地が出るたびに引く枚数
        let fieldMask = 0;      // 戦場の土地が持っている基本土地タイプ
        let basicCount = 0;     // 戦場の基本土地の枚数
        let extraDrops = 0;
        let extraDraws = 0;     // 毎ターン追加で引ける枚数
        let pool = 0;           // このターンにまだ使っていないマナ
        let produced = 0;       // このターンに出せるマナの合計
        const boosts = [];      // 土地が一定枚数そろうとマナが増える土地
        // 統率者の色マナを払えるか調べるための、マナ源の色（マナ1つごとに1つ）。土地とそれ以外、使えるものと次のターンからのものに分ける
        const readyLandUnits = [], pendingLandUnits = [], readySrcUnits = [], pendingSrcUnits = [];
        let castTurn = -1;
        const addUnits = (list, mana, colors) => { for (let k = 0; k < mana; k++) list.push(colors || 0); };

        // 土地を k 枚失う（1マナの土地とみなす。先にタップしてマナを出しておけるので、このターンのマナは減らない）
        const loseLands = (k) => {
            landCount = Math.max(0, landCount - k);
            const fromReady = Math.min(k, readyLands);
            readyLands -= fromReady;
            ready -= Math.min(ready, fromReady);
            const fromPending = Math.min(k - fromReady, pendingLands);
            pendingLands -= fromPending;
            pending -= Math.min(pending, fromPending);
            if (tracking) {
                readyLandUnits.splice(Math.max(0, readyLandUnits.length - fromReady), fromReady);
                pendingLandUnits.splice(Math.max(0, pendingLandUnits.length - fromPending), fromPending);
            }
        };
        const entersTapped = (d) => d.delayed || (d.tapBelow > 0 && landCount < d.tapBelow) || (d.tapAbove > 0 && landCount > d.tapAbove) ||
            (d.needMask > 0 && (fieldMask & d.needMask) === 0) || (d.tapBasicBelow > 0 && basicCount < d.tapBasicBelow);
        const canEnter = (d) => d.bounce + d.sacLands <= landCount;
        const enterLand = (d, forceTapped) => {
            const tapped = forceTapped || entersTapped(d);
            if (d.sacLands > 0) loseLands(d.sacLands);
            if (d.bounce > 0) {
                loseLands(d.bounce);
                for (let k = 0; k < d.bounce; k++) handLands.push(RETURNED_LAND);
            }
            landCount++;
            fieldMask |= d.typeMask;
            if (d.basic) basicCount++;
            let mana = d.mana;
            if (d.needLands > 0) {
                if (landCount >= d.needLands) mana = d.boosted;
                else boosts.push({ need: d.needLands, add: d.boosted - d.mana, uncounted: d.mana <= 0 });
            }
            if (mana > 0) {
                if (tapped) { pending += mana; pendingLands++; }
                else { ready += mana; readyLands++; pool += mana + rate; produced += mana + rate; }
                if (tracking) addUnits(tapped ? pendingLandUnits : readyLandUnits, mana, d.colors);
            }
            for (let i = boosts.length - 1; i >= 0; i--) {
                if (landCount >= boosts[i].need) {
                    ready += boosts[i].add; pool += boosts[i].add; produced += boosts[i].add;
                    // それまでマナが出なかった土地は、ここからマナの出る土地として数える
                    if (boosts[i].uncounted) { readyLands++; pool += rate; produced += rate; }
                    boosts.splice(i, 1);
                }
            }
            pool += lfMana;
            produced += lfMana;
            for (let k = 0; k < lfDraw; k++) draw();
        };
        // 山札に残っている土地（デッキ内のカードだけ）から、条件に合うものを取り出す
        const takeLand = (p) => {
            for (let j = libTop; j < libEnd; j++) {
                const d = descs[lib[j]];
                if (d.kind !== 'land' || (d.mana <= 0 && d.needLands <= 0)) continue;
                if (p.basicOnly && !d.basic) continue;
                if (p.landTypes && !p.landTypes.some(tp => d.types.includes(tp))) continue;
                if (!canEnter(d)) continue;
                lib[j] = lib[libEnd - 1];
                libEnd--;
                return d;
            }
            return null;
        };

        if (trace) trace.turns = [];
        for (let turn = 0; turn < turns; turn++) {
            if (trace) {
                log = { turn: turn + 1, drew: [], lands: [], fetched: [], casts: [], putBack: [], discarded: [], commander: '', mana: 0, hand: [] };
                trace.turns.push(log);
            }
            ready += pending;
            pending = 0;
            readyLands += pendingLands;
            pendingLands = 0;
            if (tracking) {
                readyLandUnits.push(...pendingLandUnits.splice(0));
                readySrcUnits.push(...pendingSrcUnits.splice(0));
            }
            for (let k = 0; k < 1 + extraDraws; k++) draw();
            pool = ready + rate * readyLands;
            produced = pool;
            let landDrops = 1 + extraDrops;
            let checkedBeforePlays = false;
            const tryCast = (when) => {
                if (commander && castTurn < 0 && pool >= commander.cmc && canPayColoredPips(commander.pips, readyLandUnits.concat(readySrcUnits))) {
                    castTurn = turn;
                    if (log) log.commander = when;
                }
            };

            let progress = true;
            while (progress) {
                progress = false;

                // 土地を置く
                while (landDrops > 0) {
                    // bestWait: 今出すとタップインだが、他の土地を先に置けばアンタップで出せるようになる土地（後回しにする）
                    let bestUntapped = -1, bestTapped = -1, bestWait = -1;
                    // 統率者にまだ足りない色。マナの量が同じ土地なら、その色を出せる土地を先に置く（量の比較には影響しない小さな差を付ける）
                    let missing = 0;
                    if (commander && castTurn < 0) {
                        const have = readyLandUnits.concat(pendingLandUnits, readySrcUnits, pendingSrcUnits).reduce((a, m) => a | m, 0);
                        commander.pips.forEach(pip => { if (!(have & pip)) missing |= pip; });
                    }
                    const landValue = (i) => handLands[i].mana - handLands[i].bounce - handLands[i].sacLands + ((handLands[i].colors & missing) ? 0.01 : 0);
                    for (let i = 0; i < handLands.length; i++) {
                        const l = handLands[i];
                        if (!canEnter(l)) continue;
                        if (!entersTapped(l)) { if (bestUntapped < 0 || landValue(i) > landValue(bestUntapped)) bestUntapped = i; }
                        else if (l.delayed || (l.tapAbove > 0 && landCount > l.tapAbove)) { if (bestTapped < 0 || landValue(i) > landValue(bestTapped)) bestTapped = i; }
                        else if (bestWait < 0 || landValue(i) > landValue(bestWait)) bestWait = i;
                    }
                    if (bestUntapped < 0 && bestTapped < 0) bestTapped = bestWait;
                    if (bestUntapped < 0 && bestTapped < 0) break;
                    let pick = bestUntapped >= 0 ? bestUntapped : bestTapped;
                    if (bestUntapped >= 0 && bestTapped >= 0) {
                        // アンタップで出る土地のマナが今すぐ役に立たないなら、タップインの土地を先に置く
                        const gain = handLands[bestUntapped].mana;
                        let useful = false;
                        for (let i = 0; i < handPlays.length; i++) {
                            if (handPlays[i].cost > pool && handPlays[i].cost <= pool + gain) { useful = true; break; }
                        }
                        if (!useful) pick = bestTapped;
                    }
                    const land = handLands.splice(pick, 1)[0];
                    landDrops--;
                    if (log) log.lands.push({ name: nameOf(land), tapped: entersTapped(land) });
                    enterLand(land, false);
                    progress = true;
                }

                // 土地を置いた後、マナ加速を唱える前に統率者を唱えられるか
                if (!checkedBeforePlays) { checkedBeforePlays = true; tryCast('before'); }

                // マナを伸ばすカードを、払える範囲で効率の良い順に唱える
                let bestIdx = -1, bestScore = -1;
                for (let i = 0; i < handPlays.length; i++) {
                    const p = handPlays[i];
                    if (p.cost > pool) continue;
                    if (p.kind === 'fetch' && p.sacLands > landCount) continue;
                    // そのターンだけの追加の土地プレイは、置ける土地が手札に残っているときだけ使う
                    if (p.kind === 'extra' && p.once && !handLands.some(canEnter)) continue;
                    let gain = 1.5;
                    if (p.kind === 'source') gain = p.mana;
                    else if (p.kind === 'fetch') gain = p.count - p.sacLands + p.toHand * 0.5;
                    else if (p.kind === 'boost') gain = Math.max(p.perLand * landCount, 0.5) + p.landfallMana;
                    else if (p.once) gain = 1;
                    // すぐ使えてコスト以上のマナを出すものを最優先、次にコストあたりの伸びが大きいもの
                    const immediate = (p.kind === 'source' && !p.delayed && p.mana >= p.cost) ? 1000 : 0;
                    const score = immediate + gain / (p.cost + 0.5);
                    if (score > bestScore) { bestScore = score; bestIdx = i; }
                }
                if (bestIdx >= 0) {
                    const p = handPlays.splice(bestIdx, 1)[0];
                    if (log) log.casts.push(nameOf(p));
                    pool -= p.cost;
                    if (p.kind === 'source') {
                        if (p.delayed) pending += p.mana;
                        else { ready += p.mana; pool += p.mana; produced += p.mana; }
                        if (tracking) addUnits(p.delayed ? pendingSrcUnits : readySrcUnits, p.mana, p.colors);
                    } else if (p.kind === 'boost') {
                        // すでにタップした土地には効かないので、次のターンから（この後に出る土地にはすぐ）効く
                        rate += p.perLand;
                        lfMana += p.landfallMana;
                    } else if (p.kind === 'extra') {
                        landDrops += p.count;
                        if (!p.once) { extraDrops += p.count; extraDraws += p.perTurn; lfDraw += p.landfallDraw; }
                    } else if (p.kind === 'fetch') {
                        if (p.sacLands > 0) loseLands(p.sacLands);
                        // 山札を切り直すので、上に戻してあった不要なカードは混ざって無くなる
                        for (let k = topStack.length - 1; k >= 0; k--) if (!topStack[k]) { topStack.splice(k, 1); if (trace) topNames.splice(k, 1); }
                        for (let k = 0; k < p.count; k++) {
                            const d = takeLand(p);
                            if (!d) break;
                            if (log) log.fetched.push(nameOf(d));
                            enterLand(d, p.landTapped);
                        }
                        // 「もう1枚は手札に」（耕作など）
                        for (let k = 0; k < p.toHand; k++) {
                            const d = takeLand(p);
                            if (d) { handLands.push(d); if (log) log.fetched.push(nameOf(d) + '（手札へ）'); }
                        }
                    }
                    progress = true;
                    continue;
                }

                // マナを伸ばすカードが唱えられないときは、余ったマナでカードを引く
                let drawIdx = -1, drawScore = 0;
                for (let i = 0; i < handDraws.length; i++) {
                    const p = handDraws[i];
                    if (p.cost > pool) continue;
                    const cards = p.draw < 0 ? Math.floor(pool - p.cost) : p.draw;
                    if (cards <= 0 && p.perTurn <= 0 && p.landfallDraw <= 0) continue;
                    // 毎ターン引けるものは、残りのターン数ぶん引けるものとして評価する
                    const value = (cards - p.putTop) + (p.perTurn + p.landfallDraw * 0.7) * Math.min(turns - turn - 1, 6);
                    const score = (value + 0.01) / (p.cost + 0.5);
                    if (score > drawScore) { drawScore = score; drawIdx = i; }
                }
                if (drawIdx >= 0) {
                    const p = handDraws.splice(drawIdx, 1)[0];
                    if (log) log.casts.push(nameOf(p));
                    const cards = p.draw < 0 ? Math.floor(pool - p.cost) : p.draw;
                    pool = p.draw < 0 ? 0 : pool - p.cost + (p.refund || 0);
                    for (let k = 0; k < cards; k++) draw();
                    if (p.discard > 0) shed(p.discard);
                    if (p.putTop > 0) putBack(p.putTop);
                    extraDraws += p.perTurn;
                    lfDraw += p.landfallDraw;
                    landDrops += p.landNow || 0;
                    progress = true;
                }
            }
            // ターン終了時、手札が7枚を超えていたら捨てる
            const handSize = handLands.length + handPlays.length + handDraws.length + others;
            if (handSize > 7) shed(handSize - 7);
            totals[turn] += produced;
            // マナ加速やカードを引く呪文を唱えた後の残りで唱えられるか
            tryCast('after');
            if (log) {
                log.mana = produced;
                log.field = landCount;
                log.hand = handLands.concat(handPlays, handDraws).map(nameOf).concat(otherNames);
            }
            if (trackColors) {
                const units = readyLandUnits.concat(readySrcUnits);
                for (let ci = 0; ci < MANA_SIM_COLORS.length; ci++) {
                    const bit = 1 << ci;
                    let k = 0;
                    for (let u = 0; u < units.length; u++) if (units[u] & bit) k++;
                    colorTotals[ci][turn] += k;
                }
            }
        }
        if (castTurn >= 0) for (let k = castTurn; k < turns; k++) castCounts[k]++;
    }
    return {
        averages: totals.map(v => v / trials),
        castBy: commander ? castCounts.map(v => v / trials) : null,
        colorAverages: trackColors ? colorTotals.map(list => list.map(v => v / trials)) : null
    };
}
