/* =====================================================================
   印刷モード（A4 シートへのカード配置・PNG 出力）
   ---------------------------------------------------------------------
   シートへのカード追加は一覧パネルの「追加」から行う（addToSheet）。
   シート上のカードごとに「オーバーフレーム」で出力するかを選べる（チップのチェックボックス）。
   PNG 出力は 300dpi 相当。デッキの PNG 出力（複数ページ）もここの関数を使う。
   ===================================================================== */
import { SHEET } from '../config.js';
import { $, escapeHtml, registerActions, showToast } from './dom.js';
import { on } from './events.js';
import { getMode, onModeChange } from './mode.js';
import { getClassLabel } from './master.js';
import { cloneCard } from './card-model.js';
import {
  A4_W, A4_H, CARD_W, CARD_H, SHEET_MARGIN, SHEET_CAPACITY, sheetSlotPosition,
} from './card-geometry.js';
import { drawCard } from './card-renderer.js';
import { getLoadedImage, loadCardImage } from './image-store.js';

/**
 * シートに並べるカード
 *   overframe: オーバーフレーム（図形を輪郭線だけ）で出力するか。DB には保存しない
 * @type {{ card: object, copies: number, overframe: boolean }[]}
 */
const entries = [];

export function getSheetCapacity() {
  return SHEET_CAPACITY;
}

function totalCopies() {
  return entries.reduce((sum, e) => sum + e.copies, 0);
}


/* ─── 追加・削除 ───────────────────────────────────────────── */

/**
 * カードをシートに追加する
 * @returns {number} 実際に追加できた枚数（シートの空きが足りなければ少なくなる、満杯なら 0）
 */
export function addToSheet(card, copies) {
  const allowed = Math.min(copies, SHEET_CAPACITY - totalCopies());
  if (allowed <= 0) return 0;

  const entry = {
    card: { ...cloneCard(card), image: getLoadedImage(card.imagePath) },
    copies: allowed,
    overframe: false,   // 印刷モードのチェックボックスで切り替える
  };
  entries.push(entry);
  updateChips();
  renderSheet();

  // 画像が未読み込みなら、読み込み後に描き直す
  if (card.imagePath && !entry.card.image) {
    loadCardImage(card.imagePath).then(img => {
      if (!img) return;
      entry.card.image = img;
      renderSheet();
    });
  }
  return allowed;
}

function removeEntry(index) {
  if (!Number.isInteger(index) || index < 0 || index >= entries.length) return;
  entries.splice(index, 1);
  updateChips();
  renderSheet();
}

function clearSheet() {
  if (entries.length === 0) return;
  if (!confirm('シートのカードをすべて削除しますか？')) return;
  entries.length = 0;
  updateChips();
  renderSheet();
}


/* ─── 画面表示 ─────────────────────────────────────────────── */

/** 上部のカードチップ一覧と枚数表示 */
function updateChips() {
  const chips = $('card-chips');
  const meta  = $('sheet-meta');
  if (!chips || !meta) return;

  if (entries.length === 0) {
    chips.replaceChildren();
    meta.textContent = 'シートにカードがありません';
    return;
  }
  const total = totalCopies();
  meta.innerHTML = `合計 <strong>${total}</strong> 枚 / 残り <strong>${SHEET_CAPACITY - total}</strong> 枚`;
  chips.innerHTML = entries.map(({ card, copies, overframe }, i) => `
    <div class="card-chip${overframe ? ' is-overframe' : ''}">
      <span class="chip-type v2-chip-cls cls-${card.cardClass}">${escapeHtml(getClassLabel(card.cardClass))}</span>
      <span>${escapeHtml(card.name || '名称未設定')}</span>
      <span class="v2-muted">x${copies}</span>
      ${card.id ? '<span class="chip-saved" title="DB保存済み">✓</span>' : ''}
      <label class="v2-chip-overframe" title="オーバーフレーム（図形を輪郭線だけ）で出力">
        <input type="checkbox" data-overframe-index="${i}" ${overframe ? 'checked' : ''}>オーバーフレーム
      </label>
      <button type="button" class="btn-del" data-action="sheet-remove" data-index="${i}" title="削除">✕</button>
    </div>`).join('');
}

/** チップのチェックボックスで、そのカードのオーバーフレームを切り替える */
function onOverframeToggle(e) {
  const input = e.target.closest?.('[data-overframe-index]');
  if (!input) return;
  const entry = entries[Number(input.dataset.overframeIndex)];
  if (!entry) return;
  entry.overframe = input.checked;
  input.closest('.card-chip')?.classList.toggle('is-overframe', entry.overframe);
  renderSheet();
}

/**
 * シートの展開（枚数分に並べる）
 * @returns {{ card: object, overframe: boolean }[]}
 */
function expandedItems() {
  return entries.flatMap(e => Array(e.copies).fill({ card: e.card, overframe: e.overframe }));
}

/** 切り取りガイド線（点線） */
function drawGuideLines(ctx, count, scale) {
  const pageW = A4_W * scale;
  const pageH = A4_H * scale;
  ctx.strokeStyle = '#cccccc';
  ctx.lineWidth   = 0.4 * scale;
  ctx.setLineDash([2 * scale, 5 * scale]);
  for (let i = 0; i < count; i++) {
    const { x, y } = sheetSlotPosition(i);
    const cx = x * scale;
    const cy = y * scale;
    const cw = CARD_W * scale;
    const ch = CARD_H * scale;
    for (const [x1, y1, x2, y2] of [
      [0, cy, pageW, cy], [0, cy + ch, pageW, cy + ch],
      [cx, 0, cx, pageH], [cx + cw, 0, cx + cw, pageH],
    ]) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
}

/**
 * A4 1ページ分を描画する
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ card: object, overframe: boolean }[]} items  このページに並べるカード（最大 SHEET_CAPACITY 枚）
 * @param {number} scale    基準解像度（SHEET.dpi）に対する倍率
 * @param {string} footer   ページ下部に入れる文字
 */
function drawPage(ctx, items, scale, footer) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, A4_W * scale, A4_H * scale);
  drawGuideLines(ctx, items.length, scale);

  items.forEach(({ card, overframe }, i) => {
    const { x, y } = sheetSlotPosition(i);
    ctx.save();
    ctx.scale(scale, scale);
    drawCard(ctx, card, x, y, { overframe });
    ctx.restore();
  });

  ctx.fillStyle    = '#aaaaaa';
  ctx.font         = `${10 * scale}px sans-serif`;
  ctx.textAlign    = 'left';
  ctx.textBaseline = 'bottom';
  // 外周カードが用紙の淵まで来るので、フッターは真ん中の行の上の隙間に置く
  ctx.fillText(footer, SHEET_MARGIN * scale, ((A4_H - CARD_H) / 2 - 6) * scale);
}

/** 印刷モードのプレビューを描画する */
export function renderSheet() {
  if (getMode() !== 'print') return;   // 表示していないときは描かない（切り替え時に描く）
  const canvas = $('print-sheet');
  const empty  = $('empty-state');
  if (!canvas || !empty) return;

  const items = expandedItems();
  canvas.hidden = items.length === 0;
  empty.hidden  = items.length > 0;
  if (items.length === 0) return;

  const scale = Math.min(SHEET.previewMaxScale, SHEET.previewMaxWidth / A4_W);
  canvas.width  = Math.round(A4_W * scale);
  canvas.height = Math.round(A4_H * scale);
  drawPage(canvas.getContext('2d'), items, scale, `オラカ作成ツール ver2 — ${items.length}枚 / 63×88mm`);
}


/* ─── PNG 出力 ─────────────────────────────────────────────── */

function downloadCanvasPng(canvas, filename) {
  return new Promise(resolve => {
    canvas.toBlob(blob => {
      if (!blob) { resolve(false); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.download = filename;
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      resolve(true);
    }, 'image/png');
  });
}

/** ファイル名に使えない文字を置き換える */
export function safeFileName(name) {
  return String(name || 'deck').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 60);
}

/**
 * カードを A4 シートに並べて PNG 出力する（入りきらなければ複数ページ）
 * @param {{ card: object, overframe: boolean }[]} items  枚数分に展開済みのカード（card は image を含む）
 * @param {string} fileBase  ファイル名の先頭部分
 */
export async function exportCardsAsPng(items, fileBase) {
  const scale  = SHEET.exportScale;
  const canvas = $('render-canvas');
  canvas.width  = A4_W * scale;
  canvas.height = A4_H * scale;
  const ctx = canvas.getContext('2d');

  const pageCount = Math.ceil(items.length / SHEET_CAPACITY);
  const stamp = Date.now();
  const dpi = SHEET.dpi * scale;

  for (let page = 0; page < pageCount; page++) {
    const pageItems = items.slice(page * SHEET_CAPACITY, (page + 1) * SHEET_CAPACITY);
    const pageLabel = pageCount > 1 ? ` (${page + 1}/${pageCount})` : '';
    drawPage(ctx, pageItems, scale,
      `オラカ作成ツール ver2 — ${items.length}枚 / 63×88mm / ${dpi}dpi${pageLabel}`);

    const suffix = pageCount > 1 ? `-p${page + 1}` : '';
    const ok = await downloadCanvasPng(canvas, `${fileBase}${suffix}-${stamp}.png`);
    if (!ok) throw new Error('PNG の作成に失敗しました');

    // ブラウザの連続ダウンロード制限を避けるため少し待つ
    if (page < pageCount - 1) await new Promise(r => setTimeout(r, 300));
  }
}

async function exportSheet() {
  const items = expandedItems();
  if (items.length === 0) {
    showToast('シートにカードがありません', true);
    return;
  }
  try {
    await exportCardsAsPng(items, 'oraka-v2-sheet');
  } catch (e) {
    showToast(e.message, true);
  }
}


/* ─── 初期化 ───────────────────────────────────────────────── */

export function initSheet() {
  registerActions({
    'sheet-remove': el => removeEntry(Number(el.dataset.index)),
    'sheet-clear':  () => clearSheet(),
    'sheet-export': () => exportSheet(),
  });

  $('card-chips').addEventListener('change', onOverframeToggle);
  onModeChange(mode => { if (mode === 'print') renderSheet(); });
  on('assets-ready', renderSheet);

  // 登録画面でカードが更新されたら、シート上の同じカードにも反映する（枚数・オーバーフレームは維持）
  on('card-saved', ({ card }) => {
    let touched = false;
    for (const entry of entries) {
      if (entry.card.id !== card.id) continue;
      entry.card = { ...cloneCard(card), image: getLoadedImage(card.imagePath) };
      touched = true;
      if (card.imagePath && !entry.card.image) {
        loadCardImage(card.imagePath).then(img => {
          if (img) { entry.card.image = img; renderSheet(); }
        });
      }
    }
    if (touched) { updateChips(); renderSheet(); }
  });

  updateChips();
}
