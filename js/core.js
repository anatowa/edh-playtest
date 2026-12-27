// 共有する状態と設定。
// デッキ・一人回しの状態（グローバル変数）、役割やアーキタイプの定義、どこからでも使う小さな関数を置く。
// 他のすべてのファイルより先に読み込む。

let decksData = {};
let currentDeckId = '';
// 共有 URL で開いたデッキを表示中か。表示中はデッキを localStorage に保存しない
let sharedDeckViewActive = false;

let masterCommander = null;
let masterDeck = [];
let candidateDeck = [];
let currentFilterType = 'all';
let currentTagFilter = 'all';
// デッキ一覧の絞り込み（カード名・マナ総量・色）と並べ替え。表示だけに効き、デッキリストの順番は変えない
let currentNameFilter = '';
let currentCmcFilter = 'all';
let currentColorFilter = 'all';
let currentSortMode = 'list';
// 決まりごとに合わないカード（固有色外・同名の重複）だけを出しているか
let currentIssueFilter = false;
// メインデッキの見せ方。'grid' = カード画像の格子、'list' = 名前とマナ・コストだけの列
let currentViewMode = 'split';
// 所持チェック中か（カードを押すと、持ってる／持ってないが切り替わる）と、そのときの絞り込み（'all' / 'owned' / 'missing'）
let ownedCheckMode = false;
let currentOwnedFilter = 'all';
let editingCardUid = null;
let currentCandidateToSwap = null;
let attachingSourceUid = null;

let library = [];
let hand = [];
let battlefield = [];
let graveyard = [];
let exile = [];
let commanderInZone = true;
let draggedCardUid = null;

// ライブラリー上部操作用の一時保持配列
let topPeekCards = [];

let manaPool = { w: 0, u: 0, b: 0, r: 0, g: 0, c: 0 };
let commanderCastCount = 0;
let opponentLife = 40;

let turnNumber = 1;
const stepsOrder = [
    'untap', 'upkeep', 'draw', 
    'main1', 
    'combat_begin', 'combat_attacker', 'combat_blocker', 'combat_damage', 'combat_end', 
    'main2', 
    'ending', 'cleanup'
];
let currentStepIndex = 0;

const archetypeConfig = {
    land: { label: '土地', min: 36, max: 38 },
    ramp: { label: 'マナ加速', min: 10, max: 14 },
    draw: { label: 'ドロー', min: 10, max: 14 },
    removal_single: { label: '単体除去', min: 6, max: 8 },
    removal_board: { label: '全体除去', min: 2, max: 4 },
    wincon: { label: '勝ち手段', min: 2, max: 6 },
    synergy: { label: 'シナジー枠', min: 10, max: 30 }
};

const roleMeta = {
    land: { label: '土地', icon: '<i class="ms ms-land"></i>' },
    ramp: { label: 'マナ加速', icon: '<i class="ms ms-ability-duels-haste"></i>' },
    draw: { label: 'ドロー', icon: '<i class="ms ms-ability-duels-copy"></i>' },
    removal_single: { label: '単体除去', icon: '<i class="ms ms-ability-duels-battle-cry"></i>' },
    removal_board: { label: '全体除去', icon: '<i class="ms ms-ability-duels-fear"></i>' },
    wincon: { label: '勝ち手段', icon: '<i class="ms ms-ability-duels-rally"></i>' },
    synergy: { label: 'シナジー', icon: '<i class="ms ms-ability-duels-dfc"></i>' }
};

const manaSourceMeta = {
    source_w: { label: '白マナソース', icon: '<i class="ms ms-w"></i>' },
    source_u: { label: '青マナソース', icon: '<i class="ms ms-u"></i>' },
    source_b: { label: '黒マナソース', icon: '<i class="ms ms-b"></i>' },
    source_r: { label: '赤マナソース', icon: '<i class="ms ms-r"></i>' },
    source_g: { label: '緑マナソース', icon: '<i class="ms ms-g"></i>' }
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

function escapeHtml(str) {
    return String(str == null ? '' : str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
