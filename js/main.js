/* =====================================================================
   オラカ作成ツール ver2 ─ 起動処理
   ---------------------------------------------------------------------
   1. ログイン確認（未ログインならログイン画面へ戻す）
   2. マスタ（m_ver2_common・テーマ）の読み込み
   3. SVG テンプレート・フォントの読み込み開始（完了次第カードを描き直す）
   4. 各画面モジュールの初期化・ヘッダーの操作・キーボード操作
   ===================================================================== */
import { $, registerActions, isOverlayOpen } from './dom.js';
import { requireSession, signOut, isAdmin } from './supabase-client.js';
import { loadMaster, loadThemes } from './master.js';
import { loadRenderAssets } from './card-renderer.js';
import { switchMode } from './mode.js';
import { initEditor, confirmLeave } from './editor.js';
import { initSheet } from './sheet.js';
import { initCardPanel, openCardPanel, closeCardPanel } from './card-panel.js';
import { initDeckPanel, openDeckPanel, closeDeckPanel, closeTopDeckOverlay } from './deck-panel.js';
import { initDeckTools, closeTopToolOverlay } from './deck-tools.js';

const THEME_STORAGE_KEY = 'oraka-theme';   // ver1 と共通

/** 起動中の画面に状態を表示する */
function setBootMessage(message, isError = false) {
  const el = $('boot-message');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('v2-error-text', isError);
}

/** ライト / ダークの切り替え（ver1 と設定を共有） */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('theme-switch').checked = theme === 'dark';
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* 無視 */ }
  applyTheme(next);
}

/** ヘッダー・パネル切り替えなど、画面全体の操作 */
function registerGlobalActions() {
  registerActions({
    'mode':           el => switchMode(el.dataset.mode),
    'open-list':      () => openCardPanel(),
    'logout':         () => { if (confirmLeave()) signOut(); },
    // カード一覧 ⇔ デッキ一覧のタブ切り替え
    'panel-tab-deck':  () => { closeCardPanel(); openDeckPanel(); },
    'panel-tab-cards': async () => { if (await closeDeckPanel()) openCardPanel(); },
  });
  $('theme-switch').addEventListener('change', toggleTheme);
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

  // Esc キーで、いちばん手前のパネル・ダイアログから順に閉じる
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (closeTopToolOverlay()) return;
    if (closeTopDeckOverlay()) return;
    if (isOverlayOpen('db-panel')) closeCardPanel();
  });
}

async function boot() {
  const user = await requireSession();
  if (!user) return;   // ログイン画面へ遷移中

  $('user-email-display').textContent = user.email ?? '';
  $('admin-badge').hidden = !isAdmin();

  try {
    await Promise.all([loadMaster(), loadThemes()]);
  } catch (e) {
    console.error(e);
    setBootMessage(
      `マスタデータの取得に失敗しました（${e.message ?? e}）。` +
      'ver2 のテーブル・ポリシーが設定済みか確認してください。', true);
    return;
  }

  loadRenderAssets();   // 完了を待たずに画面を出す（読み込み次第、描き直される）

  registerGlobalActions();
  initSheet();
  initCardPanel();
  initDeckPanel();
  initDeckTools();
  initEditor();

  $('boot-screen').hidden = true;
  $('app-root').hidden = false;
  switchMode('edit');
}

boot().catch(e => {
  console.error(e);
  setBootMessage(`起動に失敗しました：${e.message ?? e}`, true);
});
