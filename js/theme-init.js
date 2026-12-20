/* =====================================================================
   テーマ（ライト / ダーク）の初期適用
   ---------------------------------------------------------------------
   描画前に <html data-theme> を決めて、読み込み時のちらつきを防ぐ。
   そのため module ではなく通常スクリプトとして <head> で同期実行する。
   保存キーは ver1 と共通（どちらで切り替えても同じ設定になる）。
   ===================================================================== */
(function () {
  'use strict';
  var KEY = 'oraka-theme';
  var theme = null;
  try { theme = localStorage.getItem(KEY); } catch (e) { /* ストレージ無効環境 */ }

  // 保存値が不正なら OS の配色設定に従う
  if (theme !== 'dark' && theme !== 'light') {
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    theme = prefersDark ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();
