/* =====================================================================
   画面モード（カード登録 / 印刷）の切り替え
   ===================================================================== */
import { $ } from './dom.js';

/** @type {'edit' | 'print'} */
let mode = 'edit';
const listeners = new Set();

export function getMode() {
  return mode;
}

/** モードが切り替わったら呼ばれる関数を登録する */
export function onModeChange(fn) {
  listeners.add(fn);
}

export function switchMode(next) {
  if (next !== 'edit' && next !== 'print') return;
  mode = next;
  $('edit-view').hidden  = mode !== 'edit';
  $('print-view').hidden = mode !== 'print';
  $('mode-btn-edit')?.classList.toggle('active',  mode === 'edit');
  $('mode-btn-print')?.classList.toggle('active', mode === 'print');
  $('mode-btn-edit')?.setAttribute('aria-pressed',  String(mode === 'edit'));
  $('mode-btn-print')?.setAttribute('aria-pressed', String(mode === 'print'));
  listeners.forEach(fn => fn(mode));
}
