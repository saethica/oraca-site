/* =====================================================================
   入力値の正規化（サニタイズ）
   ---------------------------------------------------------------------
   画面から受け取った文字列・数値を、DB に保存してよい形に整える。
   他モジュールに依存しない純粋な関数だけを置く。
   ===================================================================== */

// 制御文字（改行・タブを含む）
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
// 改行以外の制御文字
const CONTROL_CHARS_EXCEPT_NEWLINE = /[\u0000-\u0009\u000b-\u001f\u007f]/g;
// 見えない文字（ゼロ幅スペース・文字の向きを変える制御文字など）。
// 表示の偽装に使われることがあるため除去する
const INVISIBLE_CHARS = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/**
 * テキスト入力を正規化する
 *  - Unicode 正規化（NFC）・改行コードの統一（\n）
 *  - タブは半角スペースに、制御文字・見えない文字は除去
 *  - 前後の空白（全角スペース含む）を除去
 * @param {unknown} value
 * @param {{ multiline?: boolean }} [opts] multiline=true なら改行を残す
 */
export function normalizeText(value, { multiline = false } = {}) {
  let s = String(value ?? '')
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ');
  s = s.replace(multiline ? CONTROL_CHARS_EXCEPT_NEWLINE : CONTROL_CHARS, '')
       .replace(INVISIBLE_CHARS, '');
  if (multiline) {
    // 各行の行末の空白を除去（行頭の字下げは残す）
    s = s.split('\n').map(line => line.replace(/\s+$/u, '')).join('\n');
  }
  return s.trim();
}

/**
 * 文字数（DB の char_length と同じく、サロゲートペアも1文字と数える）
 */
export function textLength(value) {
  return [...String(value ?? '')].length;
}

/**
 * 整数として厳密に解釈する。全角数字も受け付ける。
 * 整数でなければ NaN を返す（'1.5' や '1e3' は NaN）
 */
export function parseInteger(value) {
  const s = String(value ?? '')
    .trim()
    .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  return /^\d+$/.test(s) ? Number(s) : NaN;
}

/** 整数または null（未選択）として解釈する。セレクトボックスの値の読み取り用 */
export function parseOptionalInteger(value) {
  if (value === '' || value == null) return null;
  const n = parseInteger(value);
  return Number.isNaN(n) ? null : n;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** UUID 形式か（DOM 属性などから受け取った ID の検証用） */
export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}
