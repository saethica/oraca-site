/* =====================================================================
   テキストレイアウト（mm 指定の文字枠へ Canvas で描画）
   ---------------------------------------------------------------------
   文字枠の仕様（位置・フォント等）は config.js の CARD_TEMPLATES[*].text。
   関数には「1mm あたりの px（k）」を渡し、mm → px の換算はすべてここで行う。

   ■ 1行テキスト（drawTextLine）
       枠の幅に収まらなければ minSize まで縮小 → それでも溢れる分は「…」で省略
   ■ 数字マス（drawDigitCells）
       パワーのように、数字を1桁ずつ決まったマスへ右詰めで置く
   ■ 複数行テキスト（drawTextBlock）
       禁則処理つきで折り返し、枠の高さに収まるまで縮小 → 溢れた行は「…」で打ち切り
       数値（+500 / -2 / ３ など）は太字で強調し、行の途中で分割しない
   ===================================================================== */
import { FONTS, TEXT_DEFAULTS } from '../config.js';

const SHRINK_STEP = 0.94;   // 縮小1回あたりの倍率
const ELLIPSIS    = '…';
const EPSILON     = 0.01;   // 浮動小数の誤差吸収（px）

// 行頭に来てはいけない文字（句読点・閉じ括弧・小書き文字・長音など）→ 前の行末にぶら下げる
const NO_LINE_START = new Set([
  ...'。、，．,.!?！？」』）)]］｝}】〉》〕：:;；・ー～〜…‥',
  ...'ゝゞヽヾぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ',
]);
// 行末に来てはいけない文字（開き括弧）→ 次の行の先頭へ送る
const NO_LINE_END = new Set([...'「『（([［｛{【〈《〔']);

// 強調する数値（符号付き可・全角数字も対象）
const NUMBER_RE = /[+\-＋－]?[0-9０-９]+/g;

// valign → Canvas の textBaseline
const BASELINE = { top: 'top', middle: 'middle', bottom: 'bottom' };


/* ─── 共通 ─────────────────────────────────────────────────── */

/** 文字枠の設定に既定値を補う */
function resolveSpec(spec) {
  const s = { ...TEXT_DEFAULTS, ...spec };
  s.minSize = Math.min(s.minSize ?? s.size, s.size);
  if (!(s.align in { left: 1, center: 1, right: 1 })) s.align = 'left';
  if (!(s.valign in BASELINE)) s.valign = 'top';
  return s;
}

/** Canvas 用のフォント指定文字列（フォント名は引用符で囲み、記号を除去して安全にする） */
function fontString(spec, sizePx, bold = false) {
  const family = String(FONTS[spec.font]?.family ?? spec.font ?? 'serif').replace(/["\\;{}]/g, '');
  const weight = bold ? 'bold' : (spec.weight === 'bold' ? 'bold' : 'normal');
  const style  = spec.style === 'italic' ? 'italic' : 'normal';
  return `${style} ${weight} ${sizePx.toFixed(2)}px "${family}", serif`;
}

/** 字間を設定（対応していないブラウザでは何もしない） */
function setLetterSpacing(ctx, px) {
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`;
}

/** 文字枠内の描画基準点（px） */
function anchorX(spec, k) {
  if (spec.align === 'center') return (spec.x + spec.w / 2) * k;
  if (spec.align === 'right')  return (spec.x + spec.w) * k;
  return spec.x * k;
}
function anchorY(spec, k) {
  if (spec.valign === 'middle') return (spec.y + spec.h / 2) * k;
  if (spec.valign === 'bottom') return (spec.y + spec.h) * k;
  return spec.y * k;
}

/** 縁取り → 塗りの順で文字を描く */
function strokeText(ctx, str, x, y, spec, k) {
  if (!(spec.strokeWidth > 0)) return;
  ctx.lineJoin    = 'round';
  ctx.strokeStyle = spec.strokeColor;
  // 線は輪郭の内外に半分ずつ乗るため、外側の太さが strokeWidth になるよう 2 倍にする
  ctx.lineWidth   = spec.strokeWidth * k * 2;
  ctx.strokeText(str, x, y);
}
function fillText(ctx, str, x, y, spec) {
  ctx.fillStyle = spec.color;
  ctx.fillText(str, x, y);
}

/** 末尾を削って「…」を付け、maxW に収める */
function ellipsize(ctx, text, maxW) {
  const chars = [...text];
  while (chars.length > 0 && ctx.measureText(chars.join('') + ELLIPSIS).width > maxW) chars.pop();
  return chars.join('') + ELLIPSIS;
}


/* ─── 1行テキスト ──────────────────────────────────────────── */

/**
 * 1行のテキストを文字枠に描画する
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {object} rawSpec 文字枠の設定（mm）
 * @param {number} k       1mm あたりの px
 */
export function drawTextLine(ctx, text, rawSpec, k) {
  const str = String(text ?? '').replace(/\s*\n\s*/g, ' ');
  if (!str) return;
  const spec = resolveSpec(rawSpec);
  const maxW = spec.w * k;

  ctx.save();
  setLetterSpacing(ctx, (spec.letterSpacing || 0) * k);

  // 枠幅に収まるまで縮小（minSize が下限）
  let size = spec.size;
  ctx.font = fontString(spec, size * k);
  while (ctx.measureText(str).width > maxW + EPSILON && size > spec.minSize) {
    size = Math.max(spec.minSize, size * SHRINK_STEP);
    ctx.font = fontString(spec, size * k);
  }
  const fitted = ctx.measureText(str).width > maxW + EPSILON ? ellipsize(ctx, str, maxW) : str;

  ctx.textAlign    = spec.align;
  ctx.textBaseline = BASELINE[spec.valign];
  const x = anchorX(spec, k);
  const y = anchorY(spec, k);
  strokeText(ctx, fitted, x, y, spec, k);
  fillText(ctx, fitted, x, y, spec);
  ctx.restore();
}


/* ─── 数字マス ─────────────────────────────────────────────── */

/**
 * 数字を1桁ずつマス（spec.cells の中心X座標）に右詰めで置く。
 * cells が無い・桁数がマスより多い場合は通常の1行テキストとして描画する
 */
export function drawDigitCells(ctx, text, rawSpec, k) {
  const chars = [...String(text ?? '')];
  const cells = Array.isArray(rawSpec.cells) ? rawSpec.cells : null;
  if (!cells || chars.length === 0 || chars.length > cells.length) {
    drawTextLine(ctx, text, rawSpec, k);
    return;
  }
  const spec = resolveSpec(rawSpec);

  ctx.save();
  setLetterSpacing(ctx, 0);
  ctx.font         = fontString(spec, spec.size * k);
  ctx.textAlign    = 'center';
  ctx.textBaseline = BASELINE[spec.valign];
  // align: 'left' なら左詰め、それ以外は右詰め
  const offset = spec.align === 'left' ? 0 : cells.length - chars.length;
  const y = anchorY(spec, k);
  chars.forEach((ch, i) => strokeText(ctx, ch, cells[offset + i] * k, y, spec, k));
  chars.forEach((ch, i) => fillText(ctx, ch, cells[offset + i] * k, y, spec));
  ctx.restore();
}


/* ─── 複数行テキスト ───────────────────────────────────────── */

/**
 * 段落（Paragraph）の配列を文字枠に描画する
 *
 * @typedef {object} Run  同じ書式の文字列
 * @property {string}  text
 * @property {boolean} [bold]       太字にする
 * @property {boolean} [emphasize]  数値を太字で強調する
 *
 * @typedef {object} Paragraph
 * @property {Run[]}   runs
 * @property {number}  [gapBefore]  段落の前に空ける余白（mm）
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {Paragraph[]} paragraphs
 * @param {object} rawSpec  文字枠の設定（mm）
 * @param {number} k        1mm あたりの px
 * @param {object} [opts]
 * @param {string[]} [opts.bullets]  行頭がこの文字なら、折り返し行をその幅だけ字下げする
 */
export function drawTextBlock(ctx, paragraphs, rawSpec, k, { bullets = [] } = {}) {
  const paras = paragraphs.filter(p => p.runs.some(r => r.text));
  if (paras.length === 0) return;
  const spec  = resolveSpec(rawSpec);
  const maxH  = spec.h * k;
  const bulletSet = new Set(bullets);

  ctx.save();
  setLetterSpacing(ctx, 0);

  // 枠の高さに収まるまで縮小（minSize が下限）
  let size = spec.size;
  let layout = layoutBlock(ctx, paras, spec, size, k, bulletSet);
  while (layout.height > maxH + EPSILON && size > spec.minSize) {
    size = Math.max(spec.minSize, size * SHRINK_STEP);
    layout = layoutBlock(ctx, paras, spec, size, k, bulletSet);
  }
  // 最小サイズでも溢れる場合は、入りきる行までで打ち切って「…」
  if (layout.height > maxH + EPSILON) truncateLayout(layout, maxH, spec.w * k);

  drawLayout(ctx, layout, spec, k);
  ctx.restore();
}

/** Run の配列を「描画単位（1文字 or 数値トークン）」の配列にする。改行は { br: true } */
function tokenize(runs) {
  const units = [];
  const pushChars = (text, bold) => {
    for (const ch of text) units.push(ch === '\n' ? { br: true } : { str: ch, bold, token: false });
  };
  for (const run of runs) {
    const text = String(run.text ?? '');
    const bold = !!run.bold;
    if (!run.emphasize) { pushChars(text, bold); continue; }

    let last = 0;
    for (const m of text.matchAll(NUMBER_RE)) {
      pushChars(text.slice(last, m.index), bold);
      units.push({ str: m[0], bold: true, token: true });  // 数値は分割しない1単位
      last = m.index + m[0].length;
    }
    pushChars(text.slice(last), bold);
  }
  return units;
}

/**
 * 指定サイズで折り返しを計算する
 * @returns {{ lines: {units, indent, width, y}[], height: number, lineH: number, fonts, measure }}
 */
function layoutBlock(ctx, paragraphs, spec, size, k, bulletSet) {
  const ratio  = size / spec.size;                 // 縮小率（行送り・段落間隔も同じ比率で縮める）
  const sizePx = size * k;
  const lineH  = (spec.lineHeight ?? spec.size * 1.25) * ratio * k;
  const maxW   = spec.w * k;
  const fonts  = { normal: fontString(spec, sizePx, false), bold: fontString(spec, sizePx, true) };

  // 同じ文字の幅は何度も測らない
  const cache = new Map();
  const measure = unit => {
    const key = (unit.bold ? 'b' : 'n') + unit.str;
    let w = cache.get(key);
    if (w === undefined) {
      ctx.font = unit.bold ? fonts.bold : fonts.normal;
      w = ctx.measureText(unit.str).width;
      cache.set(key, w);
    }
    return w;
  };

  const lines = [];
  let y = 0;
  paragraphs.forEach((p, i) => {
    if (i > 0 && p.gapBefore) y += p.gapBefore * ratio * k;

    // 改行で「論理行」に分け、それぞれを枠幅で折り返す
    let logical = [];
    const flushLogical = () => {
      // 行頭が箇条書き記号なら、折り返した行はその幅だけ字下げ（ぶら下げインデント）
      const first  = logical[0];
      const hanging = first && !first.token && bulletSet.has(first.str) ? measure(first) : 0;
      for (const line of wrapUnits(logical, maxW, hanging, measure)) {
        lines.push({ ...line, y });
        y += lineH;
      }
      logical = [];
    };
    for (const unit of tokenize(p.runs)) {
      if (unit.br) flushLogical();
      else logical.push(unit);
    }
    flushLogical();
  });

  return { lines, height: y, lineH, fonts, measure };
}

/**
 * 描画単位の列を maxW で折り返す（禁則処理つき）
 *  - 行頭禁則文字は前の行末にぶら下げる（多少はみ出してよい）
 *  - 行末禁則文字（開き括弧）は次の行の先頭へ送る
 */
function wrapUnits(units, maxW, hanging, measure) {
  const lines = [];
  let cur = [];
  let curW = 0;
  let indent = 0;   // 1行目は字下げなし、2行目以降は hanging

  const widthOf = arr => arr.reduce((sum, u) => sum + measure(u), 0);
  const pushLine = () => {
    lines.push({ units: cur, indent, width: curW });
    cur = [];
    curW = 0;
    indent = hanging;
  };

  for (const unit of units) {
    const w = measure(unit);
    if (cur.length > 0 && indent + curW + w > maxW + EPSILON) {
      if (!unit.token && NO_LINE_START.has(unit.str)) {
        cur.push(unit);
        curW += w;
        pushLine();
        continue;
      }
      const carry = [];
      while (cur.length > 1 && !cur[cur.length - 1].token && NO_LINE_END.has(cur[cur.length - 1].str)) {
        carry.unshift(cur.pop());
      }
      curW = widthOf(cur);
      pushLine();
      cur  = carry;
      curW = widthOf(carry);
    }
    cur.push(unit);
    curW += w;
  }
  // 空行（連続改行）も1行として残す
  if (cur.length > 0 || lines.length === 0) lines.push({ units: cur, indent, width: curW });
  return lines;
}

/** maxH に入りきる行までで打ち切り、最終行の末尾を「…」にする */
function truncateLayout(layout, maxH, maxW) {
  const { lines, lineH, measure } = layout;
  let keep = lines.findIndex(line => line.y + lineH > maxH + EPSILON);
  if (keep === -1) keep = lines.length;
  keep = Math.max(1, keep);
  lines.length = keep;

  const last = lines[keep - 1];
  const ellipsis = { str: ELLIPSIS, bold: false, token: false };
  const ellipsisW = measure(ellipsis);
  while (last.units.length > 0 && last.indent + last.width + ellipsisW > maxW + EPSILON) {
    last.width -= measure(last.units.pop());
  }
  last.units.push(ellipsis);
  last.width += ellipsisW;
  layout.height = last.y + lineH;
}

/** 折り返し済みのレイアウトを描画する */
function drawLayout(ctx, layout, spec, k) {
  const boxX = spec.x * k;
  const boxY = spec.y * k;
  const boxW = spec.w * k;
  const boxH = spec.h * k;
  const offsetY = spec.valign === 'middle' ? (boxH - layout.height) / 2
                : spec.valign === 'bottom' ? boxH - layout.height
                : 0;

  ctx.textAlign    = 'left';
  ctx.textBaseline = 'middle';   // 行の高さの中央に置く（上下に行間が均等につく）

  // 縁取りが隣の文字の塗りに被らないよう、全行の縁取り → 全行の塗り の順で描く
  for (const pass of ['stroke', 'fill']) {
    if (pass === 'stroke' && !(spec.strokeWidth > 0)) continue;
    for (const line of layout.lines) {
      const lineW = line.indent + line.width;
      let x = boxX + line.indent
            + (spec.align === 'center' ? (boxW - lineW) / 2
             : spec.align === 'right'  ? boxW - lineW
             : 0);
      const y = boxY + offsetY + line.y + layout.lineH / 2;
      for (const unit of line.units) {
        ctx.font = unit.bold ? layout.fonts.bold : layout.fonts.normal;
        if (pass === 'stroke') strokeText(ctx, unit.str, x, y, spec, k);
        else fillText(ctx, unit.str, x, y, spec);
        x += layout.measure(unit);
      }
    }
  }
}
