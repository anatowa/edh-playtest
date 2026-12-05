// テスト用: js/ のファイルをブラウザと同じ「1つの共有スコープ」で読み込む。
// アプリはビルドなしの素のスクリプトで export を持たないため、vm の中で順に実行して関数を取り出す。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS_DIR = path.join(__dirname, '..', '..', 'js');

// files: 読み込む順のファイル名（拡張子なし）。戻り値の関数に名前を渡すと、その定義を取り出せる。
function loadApp(files) {
    // ブラウザにもある標準オブジェクトは、vm の中からも使えるようにする
    const context = vm.createContext({
        console, URL, URLSearchParams,
        Blob, TextEncoder, TextDecoder, CompressionStream, DecompressionStream, btoa, atob
    });
    for (const name of files) {
        const file = path.join(JS_DIR, name + '.js');
        vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
    }
    return (...names) => vm.runInContext('({' + names.join(',') + '})', context);
}

// デッキ順を固定したいときの乱数。シャッフルが「並べたまま」になる。
const keepOrder = () => 0.9999999;

module.exports = { loadApp, keepOrder };
