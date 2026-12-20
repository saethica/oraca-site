/* =====================================================================
   カード登録モード（設計図風エディタ）
   ---------------------------------------------------------------------
   - 画面中央に編集中カードのライブプレビュー
   - 左右の入力欄から、カード上の該当パーツへ設計図のような引き出し線
   - イラストはカード上でドラッグ移動・ホイール拡縮・ダブルクリックでリセット
   - タブ（通常モンスター / 神獣モンスター / イベント）を切り替えても入力は失われない
   - テーマはプルダウンから選択。その場で新規追加もできる
   - 効果は最大3つ。使用条件（エリア / フェーズ）と特殊効果（永続 / 割込）はプルダウンから選択
   ===================================================================== */
import { LIMITS, CARD_TEMPLATES, UI } from '../config.js';
import { $, escapeHtml, registerActions, showToast, isMobileLayout, isOverlayOpen } from './dom.js';
import { on, emit } from './events.js';
import { getMode, switchMode, onModeChange } from './mode.js';
import { getCurrentUser, isMine, isAdmin } from './supabase-client.js';
import {
  CARD_CLASS, CARD_CLASSES, MAX_EFFECTS, TEMPLATE_KEY, DIRECTION_BITS, DIRECTION_LABELS,
  createBlankCard, isMonsterClass, encodeDirection, decodeDirection, cloneCard, baselinePower,
} from './card-model.js';
import { getOptions, getLabel, getClassLabel, getThemes, addTheme } from './master.js';
import { normalizeText, textLength, parseInteger, parseOptionalInteger } from './sanitize.js';
import { validateCard } from './validation.js';
import { CARD_W, CARD_H, CARD_H_MM } from './card-geometry.js';
import { drawCard } from './card-renderer.js';
import {
  readImageFile, uploadCardImage, removeCardImage, getLoadedImage, loadCardImage, drawCover,
} from './image-store.js';
import { saveCard } from './repository.js';


/* =====================================================================
   定数・状態
   ===================================================================== */

const IMG_ZOOM_MIN  = 0.3;    // イラスト拡縮の下限
const IMG_ZOOM_MAX  = 4;      // イラスト拡縮の上限
const IMG_ZOOM_STEP = 1.08;   // ホイール1ノッチあたりの倍率

// 引き出し線の縦の経路（レーン）。線同士が重ならないよう、項目ごとにずらして折る
const LANE_BASE = 16;   // カード辺から最初のレーンまでの距離（px）
const LANE_STEP = 13;   // レーン同士の間隔（px）

// 効果の使用条件（m_ver2_common の class 名と表示名）
// 回数は全効果ターン1回で固定のため入力欄はない（旧 count 列は特殊効果の保存に使う）
const CONDITION_FIELDS = [
  { cls: 'area',  label: 'エリア' },
  { cls: 'phase', label: 'フェーズ' },
];

// 特殊効果（カード上は（永続）のように括弧書きで表示される）
// 値は旧 count 列のコード: 1=永続 / 14=割込
const SPECIAL_OPTIONS = [
  { cd: '',   name: '（なし）' },
  { cd: '1',  name: '永続' },
  { cd: '14', name: '割込' },
];

// 他の入力が開いているときは Ctrl+Enter の保存を発火させない
const BLOCKING_OVERLAYS = ['db-panel', 'deck-panel', 'deck-dialog', 'sim-panel', 'analysis-panel'];

const defaultImgPos = () => ({ x: 0, y: 0, s: 1 });

const state = {
  cardClass: CARD_CLASS.NORMAL,
  /** 編集中の既存カード（null = 新規登録）
   *  @type {{ id: string, userId: string, imagePath: string|null, createdAt: string|null } | null} */
  editing: null,
  readOnly: false,      // 他ユーザーのカードは変更できない（管理者は除く）
  dirty: false,         // 未保存の入力があるか
  saving: false,
  image: null,          // 編集中のイラスト（HTMLImageElement）
  imgPos: defaultImgPos(),
  imageChanged: false,  // イラストの差し替え・位置調整があった（保存時にアップロードが必要）
  // タブを切り替えても入力を失わないよう、種別専用の項目を覚えておく
  carry: { power: null, direction: null, eventClass: null },
  focusedLine: null,    // フォーカス中の入力欄（引き出し線のハイライト用）
  // オーバーフレームでプレビューするか（表示の切り替えだけで DB には保存しない。
  // 別のカードを開いても維持する）
  overframe: false,
};

// DB に保存しない入力（変更しても「未保存」扱いにしない）
const NON_CARD_INPUTS = new Set(['f-theme-new', 'f-image', 'f-overframe']);


/* =====================================================================
   フォームの HTML
   ===================================================================== */

function counterHtml(forId) {
  return `<span class="ed-counter" data-counter-for="${forId}"></span>`;
}

/** m_ver2_common の選択肢 */
function codeOptionsHtml(cls, emptyLabel) {
  const empty = emptyLabel != null ? `<option value="">${escapeHtml(emptyLabel)}</option>` : '';
  return empty + getOptions(cls)
    .map(o => `<option value="${o.cd}">${escapeHtml(o.name)}</option>`)
    .join('');
}

function themeOptionsHtml() {
  return '<option value="">（テーマなし）</option>' + getThemes()
    .map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`)
    .join('');
}

/* ─── 入力欄（1項目ずつ）。data-line は引き出し線の接続先（anchorRatio を参照） ─── */

function nameFieldHtml(cardClass) {
  const placeholder = isMonsterClass(cardClass) ? '例: 炎竜ヴァルカン' : '例: 業火の呪文';
  return `
    <div class="ed-field" data-line="name">
      <label for="f-name">カード名 <span class="v2-required">必須</span>${counterHtml('f-name')}</label>
      <input type="text" id="f-name" maxlength="${LIMITS.name.maxLength}" data-limit="${LIMITS.name.maxLength}"
             placeholder="${escapeHtml(placeholder)}" autocomplete="off" required>
    </div>`;
}

function themeFieldHtml() {
  return `
    <div class="ed-field" data-line="theme">
      <label for="f-theme">テーマ</label>
      <div class="v2-theme-row">
        <select id="f-theme" class="v2-select">${themeOptionsHtml()}</select>
        <button type="button" class="v2-btn-mini" data-action="theme-add-open" title="テーマを新規追加">＋ 新規</button>
      </div>
      <div class="v2-theme-add" id="theme-add-row" hidden>
        <input type="text" id="f-theme-new" maxlength="${LIMITS.theme.maxLength}"
               placeholder="新しいテーマ名（${LIMITS.theme.maxLength}文字まで）" autocomplete="off">
        <button type="button" class="v2-btn-mini is-primary" id="btn-theme-add" data-action="theme-add-submit">追加</button>
        <button type="button" class="v2-btn-mini" data-action="theme-add-cancel">取消</button>
      </div>
    </div>`;
}

function costFieldHtml() {
  return `
    <div class="ed-field" data-line="cost">
      <label for="f-cost">コスト <span class="v2-range">${LIMITS.cost.min}〜${LIMITS.cost.max}</span></label>
      <input type="number" id="f-cost" min="${LIMITS.cost.min}" max="${LIMITS.cost.max}" step="1"
             inputmode="numeric" data-clamp-min="${LIMITS.cost.min}" data-clamp-max="${LIMITS.cost.max}">
    </div>`;
}

/** モンスター専用: パワー（右列に置く） */
function powerFieldHtml() {
  return `
    <div class="ed-field" data-line="power">
      <label for="f-power">パワー <span class="v2-range">${LIMITS.power.min}〜${LIMITS.power.max}</span></label>
      <input type="number" id="f-power" min="${LIMITS.power.min}" max="${LIMITS.power.max}" step="1"
             inputmode="numeric" data-clamp-min="${LIMITS.power.min}" data-clamp-max="${LIMITS.power.max}">
    </div>`;
}

/** モンスター専用: 攻撃方向 */
function monsterFieldsHtml() {
  return `
    <div class="ed-field" data-line="direction">
      <label>攻撃方向</label>
      <div class="atk-dir-group" role="group" aria-label="攻撃方向">
        ${DIRECTION_LABELS.map((label, i) => `
          <label class="dir-pill"><input type="checkbox" id="f-dir-${i}"><span>${escapeHtml(label)}</span></label>`).join('')}
      </div>
    </div>`;
}

/** イベント専用: イベント種別 */
function eventFieldsHtml() {
  return `
    <div class="ed-field" data-line="eventClass">
      <label for="f-event-class">イベント種別</label>
      <select id="f-event-class" class="v2-select">${codeOptionsHtml('event_class', null)}</select>
    </div>`;
}

function imageFieldHtml() {
  const accept = LIMITS.image.types.join(',');
  return `
    <div class="ed-field" data-line="image">
      <label for="f-image">イラスト</label>
      <input type="file" id="f-image" accept="${escapeHtml(accept)}">
      <canvas id="f-image-thumb" class="v2-image-thumb" hidden></canvas>
    </div>`;
}

function flavorFieldHtml() {
  return `
    <div class="ed-field" data-line="flavor">
      <label for="f-flavor">フレーバーテキスト ${counterHtml('f-flavor')}</label>
      <textarea id="f-flavor" rows="2" maxlength="${LIMITS.flavor.maxLength}" data-limit="${LIMITS.flavor.maxLength}"
                placeholder="カードの世界観を表す一文（任意）"></textarea>
    </div>`;
}

function effectFieldHtml(slot) {
  const id = part => `f-eff${slot}-${part}`;
  return `
    <div class="ed-field v2-effect" data-line="effect${slot}">
      <label for="${id('sentence')}">効果${slot} ${counterHtml(id('sentence'))}</label>
      <div class="v2-effect-conds">
        ${CONDITION_FIELDS.map(f => `
          <label class="v2-mini-field">
            <span>${escapeHtml(f.label)}</span>
            <select id="${id(f.cls)}" class="v2-select">${codeOptionsHtml(f.cls, '（なし）')}</select>
          </label>`).join('')}
        <label class="v2-mini-field">
          <span>特殊効果</span>
          <select id="${id('special')}" class="v2-select">
            ${SPECIAL_OPTIONS.map(o => `<option value="${o.cd}">${escapeHtml(o.name)}</option>`).join('')}
          </select>
        </label>
      </div>
      <textarea id="${id('sentence')}" rows="2" maxlength="${LIMITS.sentence.maxLength}"
                data-limit="${LIMITS.sentence.maxLength}"
                placeholder="${slot === 1 ? '効果文を入力（行頭に「・」で箇条書き）' : '効果文（任意）'}"></textarea>
    </div>`;
}

/**
 * 左列: カードの基本項目（上から カード名 → テーマ → コスト → 種別専用 → イラスト → フレーバー）
 *   モンスター: 種別専用 = パワー・攻撃方向
 *   イベント  : 種別専用 = イベント種別
 */
function leftColumnHtml(cardClass) {
  const classFields = isMonsterClass(cardClass) ? monsterFieldsHtml() : eventFieldsHtml();
  return nameFieldHtml(cardClass) + themeFieldHtml() + costFieldHtml()
    + classFields + imageFieldHtml() + flavorFieldHtml();
}

/** 右列: （モンスターはパワー）→ 効果1〜3 */
function rightColumnHtml(cardClass) {
  const power = isMonsterClass(cardClass) ? powerFieldHtml() : '';
  return power + Array.from({ length: MAX_EFFECTS }, (_, i) => effectFieldHtml(i + 1)).join('');
}

/** 現在の種別に合わせて左右の入力欄を作り直す（値は writeForm で入れる） */
function buildForm() {
  $('editor-left').innerHTML  = leftColumnHtml(state.cardClass);
  $('editor-right').innerHTML = rightColumnHtml(state.cardClass);
  applyReadOnly();
}


/**
 * コスト・攻撃方向から基準パワーを自動入力する。
 * パワー欄は手で上書きできる（固有効果の分を下げたいときなど）。
 * 次にコストか攻撃方向を変えたら、また基準パワーに戻る。
 */
function applyBaselinePower() {
  if (!isMonsterClass(state.cardClass) || state.readOnly) return;
  const cost = parseInteger(val('f-cost'));
  const dirs = DIRECTION_BITS.filter((_, i) => $(`f-dir-${i}`)?.checked).length;
  const power = baselinePower(cost, dirs);
  if (power != null) setVal('f-power', power);
}

/* =====================================================================
   フォームの読み書き
   ===================================================================== */

const val = id => $(id)?.value ?? '';

function setVal(id, value) {
  const el = $(id);
  if (el) el.value = value ?? '';
}

/**
 * コード値のプルダウンに値を設定する。
 * マスタで非表示にされたコードを既存カードが使っている場合は、選択肢に追加して表示する
 */
function setCodeSelect(id, cls, value) {
  const select = $(id);
  if (!select) return;
  const v = value == null ? '' : String(value);
  if (v && ![...select.options].some(o => o.value === v)) {
    select.add(new Option(`${getLabel(cls, value) || `コード${v}`}（非表示）`, v));
  }
  select.value = v;
}

function setThemeSelect(themeId) {
  const select = $('f-theme');
  if (!select) return;
  const v = themeId ?? '';
  if (v && ![...select.options].some(o => o.value === v)) {
    select.add(new Option('（不明なテーマ）', v));
  }
  select.value = v;
}

/**
 * 入力欄の値からカードを組み立てる（プレビュー・保存の両方で使う）
 * @returns {{ card: object, effectSlots: number[] }}
 *   effectSlots: card.effects[i] が画面上の何番目の効果欄か（入力チェックの表示用）
 */
function readForm() {
  const cardClass = state.cardClass;
  const card = createBlankCard(cardClass);
  card.id        = state.editing?.id ?? null;
  card.userId    = state.editing?.userId ?? null;
  card.imagePath = state.editing?.imagePath ?? null;
  card.createdAt = state.editing?.createdAt ?? null;
  card.name      = normalizeText(val('f-name'));
  card.cost      = parseInteger(val('f-cost'));
  card.themeId   = val('f-theme') || null;
  card.flavor    = normalizeText(val('f-flavor'), { multiline: true });

  if (isMonsterClass(cardClass)) {
    card.power      = parseInteger(val('f-power'));
    card.direction  = encodeDirection(DIRECTION_BITS.map((_, i) => $(`f-dir-${i}`)?.checked ?? false));
    card.eventClass = null;
  } else {
    card.eventClass = parseOptionalInteger(val('f-event-class'));
    card.power      = null;
    card.direction  = null;
  }

  // 何か1つでも入力された効果欄だけを、上から順に効果として扱う
  const effectSlots = [];
  card.effects = [];
  for (let slot = 1; slot <= MAX_EFFECTS; slot++) {
    const effect = {
      area:     parseOptionalInteger(val(`f-eff${slot}-area`)),
      // 特殊効果（永続=1 / 割込=14）を旧 count 列に保存する。回数はターン1回で固定
      count:    parseOptionalInteger(val(`f-eff${slot}-special`)),
      phase:    parseOptionalInteger(val(`f-eff${slot}-phase`)),
      target:   '',
      sentence: normalizeText(val(`f-eff${slot}-sentence`), { multiline: true }),
    };
    const used = effect.sentence
      || effect.area != null || effect.count != null || effect.phase != null;
    if (used) {
      card.effects.push(effect);
      effectSlots.push(slot);
    }
  }

  card.image  = state.image;
  card.imgPos = { ...state.imgPos };
  return { card, effectSlots };
}

/** カードの値を入力欄に入れる */
function writeForm(card) {
  setVal('f-name', card.name);
  setVal('f-cost', card.cost);
  setThemeSelect(card.themeId);
  setVal('f-flavor', card.flavor);

  if (isMonsterClass(state.cardClass)) {
    setVal('f-power', card.power ?? state.carry.power ?? baselinePower(card.cost, 1) ?? 500);
    const flags = decodeDirection(card.direction ?? state.carry.direction ?? DIRECTION_BITS[1]);
    flags.forEach((checked, i) => { const el = $(`f-dir-${i}`); if (el) el.checked = checked; });
  } else {
    const fallback = getOptions('event_class')[0]?.cd ?? null;
    setCodeSelect('f-event-class', 'event_class', card.eventClass ?? state.carry.eventClass ?? fallback);
  }

  for (let slot = 1; slot <= MAX_EFFECTS; slot++) {
    const e = card.effects[slot - 1] ?? {};
    for (const { cls } of CONDITION_FIELDS) setCodeSelect(`f-eff${slot}-${cls}`, cls, e[cls] ?? null);
    // 旧データの回数コード（2回・∞回など）は特殊効果ではないので「なし」として表示する
    setVal(`f-eff${slot}-special`, [1, 14].includes(e.count) ? String(e.count) : '');
    setVal(`f-eff${slot}-sentence`, e.sentence);
  }

  updateAllCounters();
  updateImageThumb();
  clearInvalidMarks();
}

/** タブ切り替えで消える項目を覚えておく */
function rememberCarry(card) {
  if (isMonsterClass(card.cardClass)) {
    if (Number.isInteger(card.power)) state.carry.power = card.power;
    state.carry.direction = card.direction;
  } else if (card.eventClass != null) {
    state.carry.eventClass = card.eventClass;
  }
}


/* =====================================================================
   文字数カウンター・数値のクランプ・入力エラー表示
   ===================================================================== */

function updateCounter(el) {
  const limit = Number(el?.dataset?.limit);
  if (!limit) return;
  const counter = document.querySelector(`[data-counter-for="${el.id}"]`);
  if (!counter) return;
  const len = textLength(el.value);
  counter.textContent = `${len}/${limit}`;
  counter.classList.toggle('over-limit', len > limit);
}

function updateAllCounters() {
  document.querySelectorAll('#editor-stage [data-limit]').forEach(updateCounter);
}

/** 数値入力を範囲内に丸める（入力途中の空欄はそのまま） */
function clampNumberInput(el) {
  if (el.value === '' || el.dataset.clampMin == null) return;
  const min = Number(el.dataset.clampMin);
  const max = Number(el.dataset.clampMax);
  const n = parseInteger(el.value);
  const clamped = Number.isNaN(n) ? min : Math.max(min, Math.min(max, n));
  if (String(clamped) !== el.value) el.value = clamped;
}

function clearInvalidMarks() {
  document.querySelectorAll('#editor-stage .is-invalid').forEach(el => {
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
  });
}

function showValidationErrors(errors) {
  clearInvalidMarks();
  for (const { field } of errors) {
    const el = field && $(field);
    if (el) {
      el.classList.add('is-invalid');
      el.setAttribute('aria-invalid', 'true');
    }
  }
  const [first] = errors;
  showToast(errors.length > 1 ? `${first.message}（ほか${errors.length - 1}件）` : first.message, true);
  const target = first.field && $(first.field);
  if (target) {
    target.focus();
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}


/* =====================================================================
   ライブプレビュー
   ===================================================================== */

let previewQueued = false;

/** 次のフレームでプレビューを描き直す（連続入力・ドラッグ中も1フレーム1回だけ） */
function refreshPreview() {
  if (previewQueued) return;
  previewQueued = true;
  requestAnimationFrame(() => {
    previewQueued = false;
    renderPreview();
  });
}

function renderPreview() {
  const canvas = $('editor-card');
  if (!canvas) return;
  const scale = UI.editorPreviewScale;
  canvas.width  = CARD_W * scale;
  canvas.height = CARD_H * scale;

  const { card } = readForm();
  // 入力途中の不正値（空欄など）はプレビューでは描かない
  if (!Number.isInteger(card.cost)) card.cost = '';
  if (!Number.isInteger(card.power)) card.power = null;

  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(scale, scale);
  drawCard(ctx, card, 0, 0, { overframe: state.overframe });
  ctx.restore();
}

/** 左の入力欄のイラスト縮小表示 */
function updateImageThumb() {
  const thumb = $('f-image-thumb');
  if (!thumb) return;
  if (!state.image) {
    thumb.hidden = true;
    return;
  }
  thumb.hidden = false;
  thumb.width  = 560;
  thumb.height = 220;
  const ctx = thumb.getContext('2d');
  ctx.clearRect(0, 0, thumb.width, thumb.height);
  drawCover(ctx, state.image, thumb.width, thumb.height, null);
}


/* =====================================================================
   引き出し線（設計図風）
   ===================================================================== */

/**
 * 入力欄の線が指す、カード上の高さ（カード高さに対する割合 0〜1）。
 * config.js の文字枠の位置から自動で求めるので、文字位置を変えれば線も追従する
 */
function anchorRatio(line) {
  const cfg  = CARD_TEMPLATES[TEMPLATE_KEY[state.cardClass]];
  const text = cfg?.text ?? {};
  const mid  = box => (box ? (box.y + box.h / 2) / CARD_H_MM : null);
  const at   = mm => (mm != null ? mm / CARD_H_MM : null);

  const effectMatch = /^effect(\d)$/.exec(line);
  if (effectMatch) {
    // 効果1〜3は、効果枠を縦に3等分した位置をそれぞれ指す
    const n = Number(effectMatch[1]);
    const box = text.effect;
    return box ? (box.y + (box.h * (2 * n - 1)) / (2 * MAX_EFFECTS)) / CARD_H_MM : null;
  }
  switch (line) {
    case 'name':       return mid(text.name);
    case 'cost':       return mid(text.cost);
    case 'theme':      return mid(text.theme);
    case 'power':      return mid(text.power);
    case 'eventClass': return mid(text.eventMark);
    case 'flavor':     return mid(text.flavor);
    case 'image':      return at(cfg?.anchors?.image);
    case 'direction':  return at(cfg?.anchors?.direction);
    default:           return null;
  }
}

let linesQueued = false;
function scheduleLines() {
  if (linesQueued) return;
  linesQueued = true;
  requestAnimationFrame(() => {
    linesQueued = false;
    updateEditorLines();
  });
}

function updateEditorLines() {
  const svg    = $('editor-lines');
  const stage  = $('editor-stage');
  const cardEl = $('editor-card');
  if (!svg || !stage || !cardEl) return;

  // モバイルは縦積みレイアウトなので線は描かない
  if (isMobileLayout() || getMode() !== 'edit') {
    svg.replaceChildren();
    return;
  }

  const sr = stage.getBoundingClientRect();
  const cr = cardEl.getBoundingClientRect();
  if (sr.width === 0 || cr.width === 0) return;

  // スクロールしてもずれないよう、ステージのコンテンツ座標系で描く
  const ox = stage.scrollLeft - sr.left;
  const oy = stage.scrollTop - sr.top;
  const w  = stage.scrollWidth;
  const h  = stage.scrollHeight;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.style.width  = `${w}px`;
  svg.style.height = `${h}px`;

  // 線を引く入力欄を左右に分けて集める（上から順）
  const entries = { left: [], right: [] };
  stage.querySelectorAll('.ed-field[data-line]').forEach(field => {
    const ratio = anchorRatio(field.dataset.line);
    if (ratio == null) return;
    const isLeft = !!field.closest('#editor-left');
    entries[isLeft ? 'left' : 'right'].push({ field, line: field.dataset.line, ratio, isLeft });
  });
  // 左列は線が上へ伸びるので下の項目ほどカード寄り、右列は下へ伸びるので上の項目ほどカード寄りで折る
  entries.left.forEach((e, i) => { e.lane = entries.left.length - 1 - i; });
  entries.right.forEach((e, i) => { e.lane = i; });

  const ns = 'http://www.w3.org/2000/svg';
  const nodes = [];
  for (const { field, line, ratio, isLeft, lane } of [...entries.left, ...entries.right]) {
    const fr = field.getBoundingClientRect();
    const sx = (isLeft ? fr.right : fr.left) + ox;           // 始点: 入力欄のカード側の辺
    const sy = fr.top + fr.height / 2 + oy;
    const ex = (isLeft ? cr.left : cr.right) + ox;           // 終点: カードの辺 × 対象パーツの高さ
    const ey = cr.top + ratio * cr.height + oy;
    const offset = LANE_BASE + lane * LANE_STEP;
    const bend = isLeft ? ex - offset : ex + offset;

    const path = document.createElementNS(ns, 'path');
    path.setAttribute('class', 'ed-line');
    path.dataset.for = line;
    path.setAttribute('d', `M ${sx} ${sy} L ${bend} ${sy} L ${bend} ${ey} L ${ex} ${ey}`);

    const start = document.createElementNS(ns, 'circle');
    start.setAttribute('class', 'ed-dot ed-dot-start');
    start.dataset.for = line;
    start.setAttribute('cx', sx); start.setAttribute('cy', sy); start.setAttribute('r', 3);

    const end = document.createElementNS(ns, 'circle');
    end.setAttribute('class', 'ed-dot');
    end.dataset.for = line;
    end.setAttribute('cx', ex); end.setAttribute('cy', ey); end.setAttribute('r', 4);

    nodes.push(path, start, end);
  }
  svg.replaceChildren(...nodes);
  highlightLine(state.focusedLine);
}

function highlightLine(line) {
  state.focusedLine = line;
  $('editor-lines')?.querySelectorAll('[data-for]').forEach(el =>
    el.classList.toggle('hot', !!line && el.dataset.for === line));
}


/* =====================================================================
   イラスト（ファイル選択・ドロップ・ドラッグ移動・ホイール拡縮）
   ===================================================================== */

async function acceptImageFile(file) {
  if (state.readOnly) return;
  try {
    const img = await readImageFile(file);
    state.image        = img;
    state.imgPos       = defaultImgPos();
    state.imageChanged = true;
    markDirty();
    updateImageThumb();
    refreshPreview();
  } catch (e) {
    showToast(e.message, true);
    const input = $('f-image');
    if (input) input.value = '';
  }
}

function setupCardInteraction() {
  const canvas = $('editor-card');
  const wrap   = $('editor-card-wrap');
  if (!canvas || !wrap) return;

  let drag = null;
  const canEdit = () => !!state.image && !state.readOnly;

  canvas.addEventListener('pointerdown', e => {
    if (!canEdit()) return;
    e.preventDefault();
    drag = { x: e.clientX, y: e.clientY, px: state.imgPos.x, py: state.imgPos.y };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const rect = canvas.getBoundingClientRect();
    state.imgPos.x = drag.px + (e.clientX - drag.x) / rect.width;
    state.imgPos.y = drag.py + (e.clientY - drag.y) / rect.height;
    state.imageChanged = true;
    markDirty();
    refreshPreview();
  });
  const endDrag = () => {
    drag = null;
    canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener('wheel', e => {
    if (!canEdit()) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? IMG_ZOOM_STEP : 1 / IMG_ZOOM_STEP;
    state.imgPos.s = Math.min(IMG_ZOOM_MAX, Math.max(IMG_ZOOM_MIN, state.imgPos.s * factor));
    state.imageChanged = true;
    markDirty();
    refreshPreview();
  }, { passive: false });

  canvas.addEventListener('dblclick', () => {
    if (!canEdit()) return;
    state.imgPos = defaultImgPos();
    state.imageChanged = true;
    markDirty();
    refreshPreview();
  });

  // 画像ファイルをカードの上にドロップして登録
  wrap.addEventListener('dragover', e => {
    if (state.readOnly || ![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
    e.preventDefault();
    wrap.classList.add('drop-hover');
  });
  wrap.addEventListener('dragleave', () => wrap.classList.remove('drop-hover'));
  wrap.addEventListener('drop', e => {
    e.preventDefault();
    wrap.classList.remove('drop-hover');
    const file = e.dataTransfer?.files?.[0];
    if (file) acceptImageFile(file);
  });
}


/* =====================================================================
   テーマの新規追加
   ===================================================================== */

function openThemeAdd() {
  if (state.readOnly) return;
  const row = $('theme-add-row');
  if (!row) return;
  row.hidden = false;
  const input = $('f-theme-new');
  input.value = '';
  input.focus();
}

function closeThemeAdd() {
  const row = $('theme-add-row');
  if (row) row.hidden = true;
}

async function submitThemeAdd() {
  const input = $('f-theme-new');
  const btn   = $('btn-theme-add');
  if (!input || btn?.disabled) return;
  btn.disabled = true;
  try {
    const { theme, existed } = await addTheme(input.value);
    rebuildThemeOptions();
    setThemeSelect(theme.id);
    closeThemeAdd();
    markDirty();
    refreshPreview();
    showToast(existed
      ? `テーマ「${theme.name}」は登録済みのため、それを選択しました`
      : `テーマ「${theme.name}」を追加しました`);
  } catch (e) {
    showToast(e.message, true);
    input.focus();
  } finally {
    btn.disabled = false;
  }
}

/** テーマ一覧が変わったら選択肢を作り直す（選択中の値は維持） */
function rebuildThemeOptions() {
  const select = $('f-theme');
  if (!select) return;
  const current = select.value;
  select.innerHTML = themeOptionsHtml();
  setThemeSelect(current || null);
}


/* =====================================================================
   状態表示・読み取り専用
   ===================================================================== */

function markDirty() {
  if (!state.readOnly) state.dirty = true;
}

/** 状態バッジと保存ボタンを現在の状態に合わせる */
function updateStatus() {
  const badge = $('editor-status');
  const btn   = $('btn-save-one');
  let label = '新規登録';
  let cls   = 'is-new';
  if (state.readOnly) {
    label = '閲覧のみ（他ユーザーのカード）';
    cls   = 'is-readonly';
  } else if (state.editing) {
    label = isMine(state.editing.userId) ? 'カード更新' : 'カード更新（他ユーザーのカード・管理者）';
    cls   = 'is-edit';
  }
  if (badge) {
    badge.textContent = label;
    badge.className = `editor-status ${cls}`;
  }
  if (btn) {
    btn.disabled = state.saving || state.readOnly;
    if (!state.saving) btn.textContent = state.readOnly ? '閲覧のみ' : state.editing ? '更新' : '登録';
  }
}

/** 他ユーザーのカードを開いたときは入力を受け付けない */
function applyReadOnly() {
  document.querySelectorAll('#editor-left :is(input, select, textarea, button), #editor-right :is(input, select, textarea, button)')
    .forEach(el => { el.disabled = state.readOnly; });
  $('editor-card')?.classList.toggle('is-readonly', state.readOnly);
}

function syncTabs() {
  document.querySelectorAll('#type-toggle button').forEach(btn => {
    const active = Number(btn.dataset.class) === state.cardClass;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
    btn.disabled = state.readOnly && !active;
  });
}


/* =====================================================================
   新規作成・種別切り替え・既存カードの読み込み
   ===================================================================== */

/** 未保存の入力を破棄してよいか確認する（未入力なら確認なしで true） */
export function confirmDiscard() {
  if (!state.dirty) return true;
  return confirm('編集中の内容が保存されていません。破棄してよろしいですか？');
}

/** 新規作成: 現在の種別の空のカードに戻す */
function newCard() {
  if (!confirmDiscard()) return;
  resetEditor(state.cardClass);
}

function resetEditor(cardClass) {
  state.cardClass    = cardClass;
  state.editing      = null;
  state.readOnly     = false;
  state.image        = null;
  state.imgPos       = defaultImgPos();
  state.imageChanged = false;
  state.carry        = { power: null, direction: null, eventClass: null };
  syncTabs();
  buildForm();
  writeForm(createBlankCard(cardClass));
  state.dirty = false;
  updateStatus();
  refreshPreview();
  scheduleLines();
}

/**
 * タブで種別を切り替える。入力済みの値はそのまま引き継ぐ
 * （イベント ⇔ モンスターで使わない項目も覚えておき、戻したときに復元する）
 */
function switchClass(nextClass) {
  if (!CARD_CLASSES.includes(nextClass) || nextClass === state.cardClass || state.readOnly) return;
  const { card } = readForm();
  rememberCarry(card);
  card.cardClass  = nextClass;
  state.cardClass = nextClass;
  syncTabs();
  buildForm();
  writeForm(card);
  markDirty();
  refreshPreview();
  scheduleLines();
}

/**
 * 一覧・デッキから既存カードを開く
 * @param {object}  card
 * @param {object}  [opts]
 * @param {boolean} [opts.skipConfirm]  呼び出し側で破棄確認済みなら true
 * @returns {boolean} 開いたら true（破棄確認でキャンセルされたら false）
 */
export function openCardInEditor(card, { skipConfirm = false } = {}) {
  if (!skipConfirm && !confirmDiscard()) return false;

  state.cardClass    = card.cardClass;
  state.editing      = { id: card.id, userId: card.userId, imagePath: card.imagePath, createdAt: card.createdAt };
  state.readOnly     = !isMine(card.userId) && !isAdmin();
  state.image        = getLoadedImage(card.imagePath);
  state.imgPos       = defaultImgPos();
  state.imageChanged = false;
  state.carry        = { power: null, direction: null, eventClass: null };

  syncTabs();
  buildForm();
  writeForm(card);
  state.dirty = false;
  updateStatus();
  switchMode('edit');
  refreshPreview();
  scheduleLines();

  // 保存済みイラストを非同期で読み込む（別のカードに切り替わっていたら反映しない）
  if (card.imagePath && !state.image) {
    loadCardImage(card.imagePath).then(img => {
      if (!img || state.editing?.id !== card.id) return;
      state.image = img;
      updateImageThumb();
      refreshPreview();
    });
  }
  return true;
}


/* =====================================================================
   登録・更新
   ===================================================================== */

async function saveCurrentCard() {
  if (state.saving || state.readOnly) return;

  const { card, effectSlots } = readForm();
  const errors = validateCard(card, { effectSlots });
  if (errors.length > 0) {
    showValidationErrors(errors);
    return;
  }
  const user = getCurrentUser();
  if (!user) {
    showToast('ログインが必要です', true);
    return;
  }

  const isNew   = !state.editing;
  const verb    = isNew ? '登録' : '更新';
  const oldPath = state.editing?.imagePath ?? null;
  // 管理者が他ユーザーのカードを編集する場合は、画像も所有者のフォルダに置く
  // （image_path の制約が「所有者ID/ver2/...」のため）
  const ownerId = state.editing?.userId ?? user.id;
  let uploadedPath = null;

  state.saving = true;
  const btn = $('btn-save-one');
  if (btn) btn.textContent = '保存中...';
  updateStatus();

  try {
    // イラストを差し替え・位置調整した場合だけアップロードする
    if (state.image && state.imageChanged) {
      uploadedPath = await uploadCardImage(ownerId, state.image, state.imgPos);
      card.imagePath = uploadedPath;
    }

    const id = await saveCard(card);

    // 差し替え前の画像は、DB の更新が成功してから削除する（失敗時に画像を失わないため）
    if (uploadedPath && oldPath && oldPath !== uploadedPath) removeCardImage(ownerId, oldPath);

    card.id        = id;
    card.userId    = ownerId;
    card.createdAt = card.createdAt ?? new Date().toISOString();
    state.editing      = { id, userId: ownerId, imagePath: card.imagePath, createdAt: card.createdAt };
    state.imageChanged = false;
    state.dirty        = false;
    clearInvalidMarks();
    emit('card-saved', { card: { ...cloneCard(card), image: null, imgPos: null } });
    showToast(`「${card.name}」を${verb}しました`);
  } catch (e) {
    // DB に保存できなかったら、今回アップロードした画像は不要なので消す
    if (uploadedPath) removeCardImage(ownerId, uploadedPath);
    showToast(`${verb}に失敗しました：${e.message}`, true);
  } finally {
    state.saving = false;
    updateStatus();
  }
}


/* =====================================================================
   初期化
   ===================================================================== */

/**
 * 未保存の入力を破棄してよいか確認し、OK なら未保存フラグを下ろす。
 * ログアウトなど、この後ページを離れる操作の前に使う（beforeunload で二重に確認しないため）
 */
export function confirmLeave() {
  if (!confirmDiscard()) return false;
  state.dirty = false;
  return true;
}

export function initEditor() {
  const stage = $('editor-stage');
  if (!stage) return;

  // 種別タブ（名称はマスタ m_ver2_common の card_class から）
  $('type-toggle').innerHTML = CARD_CLASSES.map(cls => `
    <button type="button" role="tab" data-action="editor-class" data-class="${cls}">
      ${escapeHtml(getClassLabel(cls))}
    </button>`).join('');

  registerActions({
    'editor-class':      el => switchClass(Number(el.dataset.class)),
    'editor-new':        () => newCard(),
    'editor-save':       () => saveCurrentCard(),
    'theme-add-open':    () => openThemeAdd(),
    'theme-add-submit':  () => submitThemeAdd(),
    'theme-add-cancel':  () => closeThemeAdd(),
  });

  // 入力のたびにプレビュー更新・未保存フラグ・文字数カウンター
  stage.addEventListener('input', e => {
    const el = e.target;
    if (NON_CARD_INPUTS.has(el.id)) return;
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
    updateCounter(el);
    if (el.id === 'f-cost') applyBaselinePower();
    markDirty();
    refreshPreview();
  });
  stage.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'f-image') {
      if (el.files?.[0]) acceptImageFile(el.files[0]);
      return;
    }
    if (el.id === 'f-overframe') {
      // 見た目の切り替えだけなので、未保存フラグは立てない
      state.overframe = el.checked;
      refreshPreview();
      return;
    }
    if (NON_CARD_INPUTS.has(el.id)) return;
    if (el.dataset.clampMin != null) clampNumberInput(el);
    if (el.id === 'f-cost' || el.id.startsWith('f-dir-')) applyBaselinePower();
    el.classList.remove('is-invalid');
    markDirty();
    refreshPreview();
  });

  // テーマ名入力欄: Enter で追加、Esc で取消
  stage.addEventListener('keydown', e => {
    if (e.target.id !== 'f-theme-new') return;
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submitThemeAdd(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeThemeAdd(); }
  });

  // フォーカス中の入力欄の引き出し線をハイライト
  stage.addEventListener('focusin', e => highlightLine(e.target.closest?.('.ed-field')?.dataset.line ?? null));
  stage.addEventListener('focusout', () => highlightLine(null));

  // レイアウト変化に追従して引き出し線を引き直す
  window.addEventListener('resize', scheduleLines);
  stage.addEventListener('scroll', scheduleLines, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleLines);
    ro.observe(stage);
    ro.observe(stage.querySelector('.editor-grid'));
  }

  // Ctrl+Enter（Mac は Cmd+Enter）で登録 / 更新
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
    if (getMode() !== 'edit' || BLOCKING_OVERLAYS.some(isOverlayOpen)) return;
    e.preventDefault();
    saveCurrentCard();
  });

  // 未保存の入力があるままページを離れようとしたら確認
  window.addEventListener('beforeunload', e => {
    if (!state.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  // 他の画面からの通知
  onModeChange(mode => {
    if (mode === 'edit') { refreshPreview(); scheduleLines(); }
  });
  on('assets-ready', refreshPreview);
  on('themes-changed', () => { rebuildThemeOptions(); refreshPreview(); });
  on('card-deleted', ({ id }) => {
    // 編集中のカードが削除されたら、入力内容を残したまま「新規登録」に戻す
    if (state.editing?.id !== id) return;
    state.editing      = null;
    state.readOnly     = false;
    state.imageChanged = !!state.image;   // 画像も削除されたので、保存時に再アップロードする
    state.dirty        = true;
    applyReadOnly();
    syncTabs();
    updateStatus();
  });

  setupCardInteraction();
  resetEditor(CARD_CLASS.NORMAL);
}
