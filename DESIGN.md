# DESIGN.md — EDH デッキ構築 ＆ 一人回しツール

> このファイルは、このツールの見た目の決まりをまとめたものです。画面を足したり直したりするときは、ここにある値と考え方に合わせます。
> 書式は [awesome-design-md-jp](https://github.com/kzhrknt/awesome-design-md-jp) のテンプレート（9 節。日本語の文字組みの節つき）に沿っています。
> 色・余白・角丸・影の段階は、[OpenUI](https://www.openui.com/) の部品ライブラリの暗いテーマ（無彩色の面、白の透過で作る枠線と重なり、青のアクセント）を手本に、素の CSS で書き起こしました。OpenUI のライブラリそのものは使っていません（このツールはビルドなし・依存なしのため）。
> 実際の値は `css/style.css` の `:root` にあります。食い違ったら `:root` を正とし、このファイルを直してください。

---

## 1. Visual Theme & Atmosphere

- **デザイン方針**: カードの絵を主役にする暗い画面。面は無彩色（青みのない黒〜灰色）にして、カードの色がそのまま見えるようにする
- **密度**: 情報密度が高い道具の画面。文字は小さめ（本文 13px）で、余白は詰める
- **キーワード**: 暗い、無彩色、静か、カードが主役、道具らしい
- **色を付ける場所を絞る**: 青は「押すと実行する主なボタン」と入力中の枠に使う。「いま選んでいるもの」（タブや表示の切り替え）は白地に黒の文字で示す。絞り込みのチップは、薄い青の地に青の枠で示す

---

## 2. Color Palette & Roles

### Primary（アクセント）

- **Accent** (`#2e6bf0` / `--accent`): 主なボタンの地。白い文字を載せる
- **Accent Strong** (`#4c86ff` / `--accent-strong`): 主なボタンにカーソルを置いたとき、入力中の枠、フォーカスの輪
- **Accent Text** (`#7fb0ff` / `--accent-text`): 暗い面に置く青い文字（リンク、強調した数値）。`--accent` は暗い面の上では文字に使わない（読みにくい）
- **Accent Soft** (`rgba(59,130,246,0.16)` / `--accent-soft`): 選んだチップや行の薄い地

### Semantic（意味のある色）

- **Danger** (`#ff6b6b` / `--danger`): 削除、足りない、禁止
- **Warning** (`#f0a23b` / `--warn`): 注意、多すぎる
- **Success** (`#3ecf8e` / `--success`): 適正、そろっている。面を薄く染めるときは `--success-soft`（所持チェック中の帯）
- **Gold** (`#e2b84d` / `--gold`): 統率者、トークン

### Neutral（無彩色）

- **Background** (`#0a0a0a` / `--bg`): ページの地
- **Chrome** (`#101010` / `--chrome`): ヘッダーとサイドバー
- **Surface** (`#171717` / `--surface`): パネル、モーダル
- **Surface 2** (`#1f1f1f` / `--surface-2`): 面の上に重ねる面（表の見出し、行）
- **Surface 3** (`#2a2a2a` / `--surface-3`): さらに重ねる面、カーソルを置いたとき
- **Text Strong** (`#fafafa` / `--text-strong`): 見出し、強調した値
- **Text** (`#ededed` / `--text`): 本文
- **Text Dim** (`#b4b4b4` / `--text-dim`): 補足
- **Muted** (`#8a8a8a` / `--muted`): 注釈、ラベル
- **Border** (`rgba(255,255,255,0.09)` / `--border`): 区切り線、パネルの枠
- **Border Strong** (`rgba(255,255,255,0.18)` / `--border-strong`): 入力欄の枠、カーソルを置いたとき
- **On Inverse** (`#0a0a0a` / `--on-inverse`): 白地（選んでいるタブ）に載せる文字

### 一人回しの操作ボタン

行き先や種類を色で見分ける。`--act-green`（手札へ）、`--act-blue`（戦場へ・山札の上）、`--act-purple`（山札の下・カウンター・追放）、`--act-teal`（装着）、`--act-orange`（解除）、`--act-yellow`（裏返す・トークン）。

---

## 3. Typography Rules

### 3.1 和文フォント

- **ゴシック体**: Hiragino Sans、Hiragino Kaku Gothic ProN、BIZ UDPGothic、Yu Gothic UI、Meiryo、Noto Sans JP（利用者の端末にあるものを使う。Web フォントは読み込まない）

### 3.2 欧文フォント

- **サンセリフ**: Inter（端末にあれば）、-apple-system、BlinkMacSystemFont、Segoe UI
- **等幅**: ui-monospace、SFMono-Regular、Menlo、Consolas

### 3.3 font-family 指定

```css
/* 本文（--font-sans） */
font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "BIZ UDPGothic", "Yu Gothic UI", Meiryo, "Noto Sans JP", sans-serif;

/* 等幅（--font-mono） */
font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
```

**フォールバックの考え方**:
- 数字と英字を欧文フォントで出したいので、欧文を先に置く
- 和文は macOS → Windows → そのほかの順
- 最後に `sans-serif`

### 3.4 文字サイズ・ウェイト階層

ここにある段階だけを使う。半端な値（12.5px など）は使わない。

| Role | Token | Size | Weight | Line Height | Letter Spacing | 備考 |
|------|-------|------|--------|-------------|----------------|------|
| Display | `--fs-3xl` | 24px | 700 | 1.25 | 0.04em | 大きな数値 |
| Heading 1 | `--fs-2xl` | 20px | 700 | 1.25 | 0.04em | 大きな見出し |
| Heading 2 | `--fs-xl` | 18px | 700 | 1.25 | 0.04em | モーダルの題名（大） |
| Heading 3 | `--fs-lg` | 16px | 700 | 1.3 | 0.04em | モーダルの題名 |
| Body Large | `--fs-base` | 14px | 400 / 600 | 1.5 | 0 | ヘッダーの題名、読ませる文 |
| Body | `--fs-md` | 13px | 400 | 1.5 | 0 | 本文、ボタン |
| Caption | `--fs-sm` | 12px | 400 / 500 | 1.5 | 0 | 補足、小さなボタン |
| Small | `--fs-xs` | 11px | 400 / 600 | 1.4 | 0〜0.08em | ラベル、注釈 |
| Smallest | `--fs-2xs` | 10px | 400 | 1.4 | 0 | バッジ |

カードの大きさに合わせて変わる文字（`calc(var(--card-w) * …)`）は、この表の外でよい。

### 3.5 行間・字間

- **本文の行間**: 1.5（道具の画面なので詰める）。使い方のページ（`manual.html`）は読み物なので 1.8
- **見出しの行間**: 1.25〜1.3
- **本文の字間**: 0（幅が変わるとボタンや表が崩れるため、付けない）
- **見出しの字間**: 0.04em

### 3.6 禁則処理・改行ルール

```css
line-break: strict;
overflow-wrap: break-word;
```

カード名のように途中で切ってよい文字列は、個別に `overflow-wrap: anywhere` を付ける。

### 3.7 OpenType 機能

```css
font-feature-settings: "palt" 1;  /* 見出しだけ */
font-variant-numeric: tabular-nums;  /* 数値を縦にそろえる表や確率 */
```

- **palt** は見出し（モーダルの題名、節の見出し、ヘッダーの題名）にだけ使う。本文には使わない

### 3.8 縦書き

該当なし

---

## 4. Component Stylings

### Buttons

**Primary**（`.primary-btn`、`.viewer-open-btn`）
- Background: `--accent`（hover: `--accent-strong`）
- Text: `#fff`
- Padding: 9px 14px
- Border Radius: `--r-md`（8px）
- Font Size: `--fs-md`、Font Weight: 600
- 1つの場所に主なボタンは1つまで

**Secondary**（`.secondary-btn`、`.icon-btn`、`.viewer-open-btn.hand`）
- Background: `rgba(255,255,255,0.05)`（hover: `0.1`）
- Text: `--text`
- Border: 1px solid `--border`（hover: `--border-strong`）
- Padding: 6px 10px
- Border Radius: `--r-md`

**選んでいる状態**
- 画面や表示の切り替え（`.tab-btn`、`.analysis-tab`、`.view-mode-btn` など）: 地が `--text`、文字が `--on-inverse`
- 絞り込みのチップ（`.stat-badge` など）: 地が `--accent-soft`、枠が `--accent`

### Inputs

- Background: `rgba(255,255,255,0.04)`
- Border: 1px solid `--border-strong`
- Border (focus): `--accent-strong` と、外側に `0 0 0 3px rgba(59,130,246,0.25)`
- Border Radius: `--r-md`
- Padding: 7px 10px
- Font Size: `--fs-md`
- Height: 32px（`select`）

### Cards

- **パネル**（`.filter-card`、`.analysis-panel`）: Background `--surface`、Border 1px solid `--border`、Border Radius `--r-lg`（12px）
- **モーダル**（`.modal-card`）: Background `--surface`、Border 1px solid `--border-strong`、Border Radius `--r-xl`（16px）、Shadow `--shadow`
- **カードの絵**: 角丸は実物に合わせて `4.75% / 3.5%`。デッキ構築の一覧では箱で囲まず、カーソルを置いたときだけ面を出す

---

## 5. Layout Principles

### Spacing Scale

2px 刻みで、次の値を主に使う。

| Token | Value |
|-------|-------|
| XS | 4px |
| S | 6px |
| M | 8px |
| L | 12px |
| XL | 16px |
| XXL | 24px |

### Radius Scale

| Token | Value | 用途 |
|-------|-------|------|
| `--r-xs` | 4px | バッジ、小さな札 |
| `--r-sm` | 6px | 小さなボタン、行 |
| `--r-md` | 8px | ボタン、入力欄 |
| `--r-lg` | 12px | パネル |
| `--r-xl` | 16px | モーダル |
| — | 999px | チップ（丸薬の形） |

### Container

- サイドバー: 340px 固定。残りがカードの一覧
- 一覧の格子: `repeat(auto-fill, minmax(122px, 1fr))`

---

## 6. Depth & Elevation

暗い面では影が見えにくいので、重なりは主に「面を1段明るくする」と「枠線」で示す。影は浮いているものにだけ使う。

| Level | Shadow | 用途 |
|-------|--------|------|
| 0 | none | パネル、行 |
| 1 | `--shadow-s` | カードの絵 |
| 2 | `--shadow-m` | メニュー、ポップオーバー |
| 3 | `--shadow-l` | 浮いているボタン |
| 4 | `--shadow` | モーダル |

---

## 7. Do's and Don'ts

### Do（推奨）

- 色・文字の大きさ・角丸は `:root` の変数を使う
- 面は `--bg` → `--surface` → `--surface-2` → `--surface-3` の順に重ねる
- 暗い面に置く青い文字は `--accent-text` を使う
- 数値が並ぶところは `font-variant-numeric: tabular-nums` を付ける
- 幅 400px 前後でも崩れないことを確かめる

### Don't（禁止）

- 面に青みのある灰色（`#1c202b` など）を使わない。無彩色にする
- 文字に純粋な `#ffffff` を使わない（`--text-strong` を使う）。例外は青いボタンの上の文字
- 青い地（`--accent`）を「選んでいる」印に使わない。主なボタンと見分けがつかなくなる
- 文字の大きさに半端な値（11.5px、12.5px など）を使わない
- Web フォントや外部の CSS ライブラリを足さない（ビルドなし・依存なしを保つ）
- 本文に `letter-spacing` や `palt` を掛けない

---

## 8. Responsive Behavior

### Breakpoints

| Name | Width | 説明 |
|------|-------|------|
| Phone | ≤ 640px | ヘッダーの題名とタブを2段に分ける |
| Narrow | ≤ 900px | サイドバーを上に置き、ページ全体を縦にスクロールする |
| Desktop | > 900px | サイドバーを左に固定する |
| Wide | ≥ 1700px | 分析（すべて）を3列にする |

### タッチターゲット

- 道具の画面なので、ボタンの高さは 28〜36px。カーソルの無い端末では、カーソルを置いたときだけ出る操作を常に出す

---

## 9. Agent Prompt Guide

### クイックリファレンス

```
Accent (button): #2e6bf0   Accent (text on dark): #7fb0ff
Text: #ededed   Text strong: #fafafa   Muted: #8a8a8a
Background: #0a0a0a   Surface: #171717   Border: rgba(255,255,255,0.09)
Font: var(--font-sans)
Body Size: 13px (--fs-md)   Line Height: 1.5
Radius: button 8px / panel 12px / modal 16px
```

### プロンプト例

```
DESIGN.md に従って、デッキ構築の画面に小窓を1つ足してください。
- 面は --surface、枠は --border-strong、角丸は --r-xl
- 題名は --fs-lg / 700 / palt、本文は --fs-md
- 主なボタンは1つだけ（.primary-btn）。ほかは .secondary-btn
- 選んでいる切り替えは白地に黒（--text / --on-inverse）
- 色や大きさの値を直接書かず、:root の変数を使う
```
