/* =====================================================================
   DOM ユーティリティ
   ---------------------------------------------------------------------
   - HTML エスケープ（innerHTML に差し込む値は必ずここを通す）
   - data-action 属性によるクリックイベントの委譲
     （インライン onclick を使わないので、CSP で inline script を禁止できる）
   - トースト通知・オーバーレイ開閉の共通処理
   ===================================================================== */
import { UI } from '../config.js';

/** id で要素を取得する短縮形 */
export const $ = id => document.getElementById(id);

/**
 * HTML に差し込む文字列をエスケープする（XSS 対策）。
 * テキストノードで済む場所は textContent を使い、これは innerHTML を使う場所専用
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}


/* ─── クリックの委譲（data-action） ─────────────────────────────
   <button data-action="close-panel" data-id="...">
   のように書いたボタンは、registerActions で登録した関数が呼ばれる。
   関数には (押された要素, イベント) が渡る。 */
const actionHandlers = new Map();

export function registerActions(handlers) {
  for (const [name, fn] of Object.entries(handlers)) {
    if (actionHandlers.has(name)) console.warn(`data-action "${name}" が重複登録されました`);
    actionHandlers.set(name, fn);
  }
}

document.addEventListener('click', e => {
  const el = e.target.closest?.('[data-action]');
  if (!el || el.disabled) return;
  const handler = actionHandlers.get(el.dataset.action);
  if (!handler) return;
  e.preventDefault();
  handler(el, e);
});


/* ─── オーバーレイ（パネル・ダイアログ）の開閉 ─────────────────── */

export function showOverlay(id) { const el = $(id); if (el) el.hidden = false; }
export function hideOverlay(id) { const el = $(id); if (el) el.hidden = true; }
export function isOverlayOpen(id) { const el = $(id); return !!el && !el.hidden; }

/**
 * オーバーレイの「背景部分」をクリックしたときだけ onClose を呼ぶ
 * （パネル本体の中をクリックしても閉じないようにする）
 */
export function closeOnBackdrop(id, onClose) {
  $(id)?.addEventListener('click', e => { if (e.target.id === id) onClose(); });
}


/* ─── トースト通知 ───────────────────────────────────────────── */
let toastTimer = null;

export function showToast(message, isError = false) {
  let toast = $('save-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'save-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  toast.textContent = message;   // textContent なので HTML は解釈されない
  toast.className = 'save-toast' + (isError ? ' error' : '');
  // クラス付け直し直後に show を付けてアニメーションさせる
  requestAnimationFrame(() => toast.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), UI.toastMs);
}


/* ─── その他 ─────────────────────────────────────────────────── */

/** 登録日などの表示用（MM/DD） */
export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('ja-JP', { month: '2-digit', day: '2-digit' });
}

/** 画面幅がモバイルレイアウトか */
export function isMobileLayout() {
  return window.matchMedia(`(max-width: ${UI.mobileBreakpointPx}px)`).matches;
}
