/* =====================================================================
   カード描画（SVG テンプレート + イラスト + テキスト）
   ---------------------------------------------------------------------
   SVG に用意されたレイアウトをそのまま使い、JS で図形は一切生成しない。

   描画順（config.js の CARD_TEMPLATES）:
     ① SVG の背景レイヤー（backgroundIds の要素だけ）
          … SVG では背景がカード全面を覆っているため、そのまま描くとイラストが隠れる。
            背景だけを切り出してイラストの「下」に敷く
     ② イラスト
     ③ SVG の前景（背景と hideIds を除いた全要素。枠・攻撃方向ボタンなど）
     ④ テキスト（位置・フォント等は config.js の mm 指定）

   攻撃方向は、SVG 内のボタン要素（directionIds）の表示スタイルを切り替えるだけ。
   方向の組み合わせ 8 通り分の前景画像を起動時に作っておき、描画時は選ぶだけにする。

   オーバーフレーム（config.js の OVERFRAME_STYLE）は、前景の図形の塗りを透明にして
   輪郭線だけを描いたもの。これも起動時に通常版と同じ組み合わせ分を作っておく。
   ===================================================================== */
import {
  CARD_TEMPLATES, CARD_STYLE, DIRECTION_STYLE, SVG_ALPHA, OVERFRAME_STYLE, FONTS,
  EFFECT_FORMAT, EVENT_CLASS_MARK,
} from '../config.js';
import { CARD_W, CARD_H, CARD_W_MM, PX_PER_MM } from './card-geometry.js';
import { TEMPLATE_KEY, CARD_CLASS, DIRECTION_BITS, isMonsterClass } from './card-model.js';
import { getLabel, getThemeName } from './master.js';
import { drawTextLine, drawDigitCells, drawTextBlock } from './text-layout.js';
import { drawCover } from './image-store.js';
import { emit } from './events.js';

const SVG_NS   = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

// 描画しない（レイアウトに関係しない）要素
const NON_RENDERED_TAGS = new Set(['defs', 'metadata', 'title', 'desc', 'style', 'namedview']);

// オーバーフレームで輪郭線だけにする図形要素
const SHAPE_TAGS = ['rect', 'path', 'circle', 'ellipse', 'polygon', 'polyline', 'line'];

/**
 * 読み込み済みテンプレート
 *   foreground: 通常の前景（添字 = 攻撃方向 0〜7。方向なしのテンプレートは [0] のみ）
 *   overframe:  オーバーフレームの前景（添字は foreground と同じ）
 * @type {Record<string, {
 *   background: HTMLImageElement|null,
 *   foreground: HTMLImageElement[],
 *   overframe:  HTMLImageElement[],
 * }>}
 */
const templates = {};

let assetsPromise = null;


/* =====================================================================
   読み込み（SVG テンプレート・フォント）
   ===================================================================== */

/**
 * SVG テンプレートとフォントを読み込む（1回だけ実行される）。
 * 読み込みが進むたびに 'assets-ready' を通知するので、各画面はそれを受けて描き直す
 */
export function loadRenderAssets() {
  assetsPromise ??= Promise.allSettled([
    loadFonts(),
    ...Object.entries(CARD_TEMPLATES).map(([key, cfg]) =>
      buildTemplate(cfg)
        .then(tpl => {
          templates[key] = tpl;
          emit('assets-ready');
        })
        .catch(e => console.error(`SVG テンプレート「${key}」の読み込みに失敗しました:`, e))),
  ]);
  return assetsPromise;
}

/** config.js の FONTS を FontFace API で登録する */
async function loadFonts() {
  const tasks = Object.values(FONTS)
    .filter(f => f?.family && f?.src)
    .map(async f => {
      try {
        const face = new FontFace(f.family, `url("${encodeURI(f.src)}")`);
        document.fonts.add(await face.load());
      } catch (e) {
        console.error(`フォント「${f.family}」の読み込みに失敗しました:`, e);
      }
    });
  await Promise.all(tasks);
  emit('assets-ready');
}

/** SVG ファイルを読み込み、背景画像と前景画像（攻撃方向の組み合わせ分）を作る */
async function buildTemplate(cfg) {
  const res = await fetch(cfg.svg, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${cfg.svg} を取得できません（HTTP ${res.status}）`);
  const doc = new DOMParser().parseFromString(await res.text(), 'image/svg+xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error(`${cfg.svg} の形式が不正です`);
  }

  sanitizeSvg(doc);
  inlineUseElements(doc);   // <use> を実体化（攻撃方向ボタンを個別に切り替えるため）

  const backgroundIds = cfg.backgroundIds ?? [];
  const hideIds       = cfg.hideIds ?? [];
  const directionIds  = cfg.directionIds ?? [];
  warnMissingIds(doc, cfg.svg, [...backgroundIds, ...hideIds, ...directionIds]);

  // ① 背景レイヤー: 背景要素だけを残す
  let background = null;
  if (backgroundIds.length > 0) {
    const bgDoc = doc.cloneNode(true);
    keepOnly(bgDoc, backgroundIds);
    background = await svgDocToImage(bgDoc);
  }

  // ③ 前景: 背景と hideIds を消し、攻撃方向の 8 通り（方向なしなら 1 通り）を作る
  const fgBase = doc.cloneNode(true);
  for (const id of [...backgroundIds, ...hideIds]) hideElement(fgBase.getElementById(id));

  // オーバーフレーム版の土台: 通常版の土台の図形を輪郭線だけにしたもの
  const ofBase = fgBase.cloneNode(true);
  applyOverframeStyle(ofBase, directionIds);

  const variants = directionIds.length > 0 ? 8 : 1;
  const buildVariants = base => Promise.all(
    Array.from({ length: variants }, (_, direction) => {
      const variantDoc = base.cloneNode(true);
      applyDirectionStyle(variantDoc, directionIds, direction);
      return svgDocToImage(variantDoc);
    }));
  const [foreground, overframe] = await Promise.all([buildVariants(fgBase), buildVariants(ofBase)]);

  return { background, foreground, overframe };
}

/**
 * 念のため SVG から実行可能な要素・外部参照を取り除く（リポジトリ内のファイルでも多層防御）。
 * <foreignObject> は Canvas を汚染して PNG 出力を妨げるためこれも除去する
 */
function sanitizeSvg(doc) {
  for (const tag of ['script', 'foreignObject', 'iframe']) {
    for (const el of [...doc.getElementsByTagNameNS('*', tag)]) el.remove();
  }
  for (const el of doc.getElementsByTagName('*')) {
    for (const attr of [...el.attributes]) {
      const isEventHandler = /^on/i.test(attr.localName);
      const isExternalRef  = attr.localName === 'href' && !attr.value.startsWith('#');
      if (isEventHandler || isExternalRef) el.removeAttributeNode(attr);
    }
  }
}

/**
 * <use> 要素を、参照先を複製した <g> に置き換える。
 * <use> は参照先の見た目を丸ごと写すため、参照先（例: 左ボタン）の透明度を変えると
 * 複製側（中央・右ボタン）まで変わってしまう。実体化して個別に切り替えられるようにする
 */
function inlineUseElements(doc) {
  // <use> を参照する <use> や、後方参照にも対応するため、無くなるまで繰り返す（循環参照対策に上限あり）
  for (let pass = 0; pass < 10; pass++) {
    const uses = [...doc.getElementsByTagNameNS(SVG_NS, 'use')];
    if (uses.length === 0) return;

    for (const use of uses) {
      const href = use.getAttribute('href') || use.getAttributeNS(XLINK_NS, 'href') || '';
      const ref  = href.startsWith('#') ? doc.getElementById(href.slice(1)) : null;

      const group = doc.createElementNS(SVG_NS, 'g');
      for (const attr of [...use.attributes]) {
        if (['x', 'y', 'width', 'height', 'href'].includes(attr.localName)) continue;
        group.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
      }
      // <use> の x / y は transform の後に適用される平行移動
      const x = parseFloat(use.getAttribute('x')) || 0;
      const y = parseFloat(use.getAttribute('y')) || 0;
      if (x || y) {
        group.setAttribute('transform', `${use.getAttribute('transform') ?? ''} translate(${x} ${y})`.trim());
      }
      if (ref) {
        const clone = ref.cloneNode(true);
        // 複製側の id は消す（元要素と id が重複しないように）
        clone.removeAttribute('id');
        for (const el of clone.querySelectorAll('[id]')) el.removeAttribute('id');
        group.appendChild(clone);
      }
      use.replaceWith(group);
    }
  }
  console.warn('SVG の <use> が循環参照している可能性があります');
}

/** 指定 id の要素（とその祖先・子孫）だけを残し、それ以外を非表示にする */
function keepOnly(doc, ids) {
  const keep = ids.map(id => doc.getElementById(id)).filter(Boolean);
  const visit = parent => {
    for (const child of [...parent.children]) {
      if (NON_RENDERED_TAGS.has(child.localName)) continue;
      if (keep.includes(child)) continue;                         // 残す要素（子孫ごと）
      if (keep.some(el => child.contains(el))) visit(child);      // 残す要素の祖先 → 中を調べる
      else hideElement(child);
    }
  };
  visit(doc.documentElement);
}

/** 要素を非表示にする（style は表示属性より優先されるので確実に消える） */
function hideElement(el) {
  if (!el) return;
  if (el.style) el.style.setProperty('display', 'none');
  else el.setAttribute('display', 'none');   // SVG 名前空間外の要素（念のため）
}

/**
 * オーバーフレーム: 図形の塗りを透明にし、輪郭線だけを描くスタイルを当てる。
 * 線の太さは mm 指定なので、SVG の座標単位（viewBox）に換算して設定する
 */
function applyOverframeStyle(doc, directionIds = []) {
  const unitsPerMm = svgUnitsPerMm(doc);
  // 攻撃方向ボタンはオーバーフレームでも通常表示のまま残す
  const exclude = new Set([...(OVERFRAME_STYLE.excludeIds ?? []), ...directionIds]
    .map(id => doc.getElementById(id))
    .filter(Boolean));
  const isExcluded = el => [...exclude].some(ex => ex === el || ex.contains(el));

  for (const tag of SHAPE_TAGS) {
    for (const el of doc.getElementsByTagNameNS(SVG_NS, tag)) {
      if (!el.style || isExcluded(el)) continue;
      el.style.setProperty('fill-opacity', String(OVERFRAME_STYLE.fillOpacity ?? 0));
      el.style.setProperty('stroke', OVERFRAME_STYLE.strokeColor);
      el.style.setProperty('stroke-opacity', '1');
      el.style.setProperty('stroke-width', String((OVERFRAME_STYLE.strokeWidth ?? 0) * unitsPerMm));
      el.style.setProperty('stroke-linejoin', 'round');
    }
  }
}

/** SVG の座標 1mm あたりの単位数（viewBox の幅 ÷ カード幅 63mm） */
function svgUnitsPerMm(doc) {
  const viewBox = (doc.documentElement.getAttribute('viewBox') ?? '')
    .trim().split(/[\s,]+/).map(Number);
  if (viewBox.length === 4 && viewBox[2] > 0) return viewBox[2] / CARD_W_MM;
  return 96 / 25.4;   // viewBox が無ければ CSS px（96dpi）とみなす
}

/** 攻撃方向（0〜7）に応じて、ボタン要素に ON / OFF のスタイルを当てる */
function applyDirectionStyle(doc, directionIds, direction) {
  directionIds.forEach((id, i) => {
    const el = doc.getElementById(id);
    if (!el) return;
    const on = (direction & DIRECTION_BITS[i]) !== 0;
    for (const [prop, value] of Object.entries(on ? DIRECTION_STYLE.on : DIRECTION_STYLE.off)) {
      el.style.setProperty(prop, String(value));
    }
  });
}

function warnMissingIds(doc, file, ids) {
  const missing = ids.filter(id => !doc.getElementById(id));
  if (missing.length > 0) {
    console.warn(`${file} に次の id が見つかりません（config.js を確認）:`, missing.join(', '));
  }
}

/** SVG ドキュメント → <img>（Canvas に拡大縮小しても劣化しないベクター画像として描ける） */
function svgDocToImage(doc) {
  const xml  = new XMLSerializer().serializeToString(doc);
  const url  = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }));
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload  = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('SVG の画像化に失敗しました')); };
    img.src = url;
  });
}


/* =====================================================================
   描画
   ===================================================================== */

/**
 * カード1枚を描画する（座標・大きさは基準解像度の px。拡大は呼び出し側で ctx.scale する）
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} card  card-model.js のカードオブジェクト
 * @param {number} [x]   左上X（px）
 * @param {number} [y]   左上Y（px）
 * @param {object}  [opts]
 * @param {boolean} [opts.overframe]  オーバーフレーム（図形を輪郭線だけ）で描く
 */
export function drawCard(ctx, card, x = 0, y = 0, { overframe = false } = {}) {
  const key = TEMPLATE_KEY[card.cardClass] ?? TEMPLATE_KEY[CARD_CLASS.NORMAL];
  const cfg = CARD_TEMPLATES[key];
  const tpl = templates[key];

  ctx.save();
  ctx.translate(x, y);

  // カードの外形でクリップ（角丸は config で指定）
  const radius = Math.max(0, (CARD_STYLE.cornerRadius || 0) * PX_PER_MM);
  ctx.beginPath();
  if (radius > 0 && ctx.roundRect) ctx.roundRect(0, 0, CARD_W, CARD_H, radius);
  else ctx.rect(0, 0, CARD_W, CARD_H);
  ctx.clip();

  // ① 背景レイヤー
  if (tpl?.background) {
    ctx.drawImage(tpl.background, 0, 0, CARD_W, CARD_H);
  } else {
    ctx.fillStyle = CARD_STYLE.fallbackBackground;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
  }

  // ② イラスト
  if (card.image && card.image.complete !== false) {
    drawCover(ctx, card.image, CARD_W, CARD_H, card.imgPos);
  }

  // ③ 前景（枠・攻撃方向ボタン）。オーバーフレームなら輪郭線だけの版を使う
  if (tpl) {
    const direction = isMonsterClass(card.cardClass) ? clampDirection(card.direction) : 0;
    const variants  = overframe ? tpl.overframe : tpl.foreground;
    const fg = variants[direction] ?? variants[0];
    if (fg) {
      // 通常表示では前景 SVG 全体を SVG_ALPHA の不透明度で重ねる
      if (!overframe) ctx.globalAlpha = Math.min(1, Math.max(0, SVG_ALPHA ?? 1));
      ctx.drawImage(fg, 0, 0, CARD_W, CARD_H);
      ctx.globalAlpha = 1;
    }
  }

  // ④ テキスト
  drawCardTexts(ctx, card, overframe ? withOverframeTextStroke(cfg.text) : cfg.text);

  ctx.restore();
}

function clampDirection(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 7 ? n : 0;
}

/**
 * オーバーフレームでは文字の下に図形の塗りが無くなるため、
 * イラストに埋もれないよう全テキストに縁取りを付けた設定を返す（元の設定の方が太ければそちら）
 */
function withOverframeTextStroke(text) {
  const width = OVERFRAME_STYLE.textStrokeWidth ?? 0;
  if (!(width > 0)) return text;
  return Object.fromEntries(Object.entries(text).map(([key, spec]) => [key,
    (spec.strokeWidth ?? 0) >= width
      ? spec
      : { ...spec, strokeColor: OVERFRAME_STYLE.textStrokeColor, strokeWidth: width },
  ]));
}

/** テキスト類を描画する（位置は config の mm 指定） */
function drawCardTexts(ctx, card, text) {
  const k = PX_PER_MM;

  if (text.cost)  drawTextLine(ctx, String(card.cost ?? 0), text.cost, k);
  if (text.name)  drawTextLine(ctx, card.name || '名称未設定', text.name, k);
  if (text.theme) drawTextLine(ctx, getThemeName(card.themeId), text.theme, k);

  if (text.power && isMonsterClass(card.cardClass) && card.power != null) {
    drawDigitCells(ctx, String(card.power), text.power, k);
  }
  if (text.eventMark && card.cardClass === CARD_CLASS.EVENT) {
    drawTextLine(ctx, EVENT_CLASS_MARK[card.eventClass] ?? '', text.eventMark, k);
  }
  if (text.effect) {
    drawTextBlock(ctx, buildEffectParagraphs(card.effects ?? []), text.effect, k,
      { bullets: EFFECT_FORMAT.bullets ?? [] });
  }
  if (text.flavor && card.flavor) {
    drawTextBlock(ctx, [{ runs: [{ text: card.flavor }] }], text.flavor, k);
  }
}

/**
 * 効果（最大3つ）を描画用の段落に組み立てる
 *   【エリア／フェーズ】（永続）   ← 使用条件の段落（特殊効果・条件が無ければ省略）
 *   効果文                                  ← 本文の段落
 */
export function buildEffectParagraphs(effects) {
  const F = EFFECT_FORMAT;
  const paragraphs = [];

  effects.filter(e => e.sentence).forEach((effect, i) => {
    const gap = i > 0 ? F.effectGap : 0;

    const conditions = [
      getLabel('area', effect.area),
      getLabel('phase', effect.phase),
    ].filter(Boolean);

    const head = [];
    if (conditions.length > 0) {
      head.push({
        text: F.conditionOpen + conditions.join(F.conditionSeparator) + F.conditionClose,
        bold: !!F.conditionBold,
      });
    }
    // 特殊効果（永続 / 割込）は使用条件の後に括弧書き。旧 count 列の 1=永続 / 14=割込 だけを拾う
    const special = { 1: '永続', 14: '割込' }[effect.count];
    if (special) head.push({ text: `（${special}）`, bold: !!F.conditionBold });

    if (head.length > 0) paragraphs.push({ runs: head, gapBefore: gap });
    paragraphs.push({
      runs: [{ text: effect.sentence, emphasize: !!F.emphasizeNumbers }],
      gapBefore: head.length > 0 ? 0 : gap,
    });
  });
  return paragraphs;
}

/**
 * Canvas をカード1枚ぶんの大きさにして描画する（一覧・プレビュー用）
 * @param {HTMLCanvasElement} canvas
 * @param {object} card
 * @param {number} widthPx  表示幅（CSS px）。高解像度画面ではその倍率で描く
 */
export function drawCardToCanvas(canvas, card, widthPx, { overframe = false } = {}) {
  const dpr   = Math.min(window.devicePixelRatio || 1, 3);
  const scale = (widthPx * dpr) / CARD_W;
  canvas.width  = Math.round(CARD_W * scale);
  canvas.height = Math.round(CARD_H * scale);
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(scale, scale);
  drawCard(ctx, card, 0, 0, { overframe });
  ctx.restore();
}
