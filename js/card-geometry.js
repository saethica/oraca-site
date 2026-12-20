/* =====================================================================
   カード・印刷シートの寸法
   ---------------------------------------------------------------------
   描画の基準解像度は config.js の SHEET.dpi（既定 150dpi）。
   カード1枚は 63mm × 88mm。以降の px はすべてこの基準解像度での値。
   ===================================================================== */
import { SHEET } from '../config.js';

const MM_PER_INCH = 25.4;

/** 1mm あたりの px（基準解像度） */
export const PX_PER_MM = SHEET.dpi / MM_PER_INCH;

export const CARD_W_MM = 63;
export const CARD_H_MM = 88;

/** カード1枚の大きさ（px） */
export const CARD_W = Math.round(CARD_W_MM * PX_PER_MM);
export const CARD_H = Math.round(CARD_H_MM * PX_PER_MM);

/** A4 用紙の大きさ（px） */
export const A4_W = Math.round(210 * PX_PER_MM);
export const A4_H = Math.round(297 * PX_PER_MM);

/** 用紙外周の余白・カード間の隙間（px） */
export const SHEET_MARGIN = Math.round(SHEET.marginMm * PX_PER_MM);
export const SHEET_GAP    = Math.round(SHEET.gapMm * PX_PER_MM);

/** A4 1枚に並ぶカードの列数・行数・最大枚数 */
export const SHEET_COLS = Math.floor((A4_W - SHEET_MARGIN * 2 + SHEET_GAP) / (CARD_W + SHEET_GAP));
export const SHEET_ROWS = Math.floor((A4_H - SHEET_MARGIN * 2 + SHEET_GAP) / (CARD_H + SHEET_GAP));
export const SHEET_CAPACITY = SHEET_COLS * SHEET_ROWS;

/**
 * シート上 i 枚目のカードの左上座標（px）
 * 真ん中以外のカードは用紙の淵にくっつけて配置する。
 * 外周は用紙の辺そのものがカードの辺になるので、裁断の回数を減らせる。
 */
export function sheetSlotPosition(i) {
  const col = i % SHEET_COLS;
  const row = Math.floor(i / SHEET_COLS);
  const xs = [0, Math.round((A4_W - CARD_W) / 2), A4_W - CARD_W];
  const ys = [0, Math.round((A4_H - CARD_H) / 2), A4_H - CARD_H];
  return { x: xs[col] ?? xs[xs.length - 1], y: ys[row] ?? ys[ys.length - 1] };
}
