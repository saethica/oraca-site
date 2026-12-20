/* =====================================================================
   カードのデータモデル
   ---------------------------------------------------------------------
   DB の行（r_ver2_card / r_ver2_card_effects）と、画面で扱うカードオブジェクトの相互変換。

   画面で扱うカードオブジェクト:
   {
     id:         string | null   カードID（未登録なら null）
     userId:     string | null   所有者
     cardClass:  1 | 2 | 3       1=通常モンスター 2=神獣モンスター 3=イベント
     eventClass: number | null   イベント種別（イベントのみ）
     name:       string          カード名
     themeId:    string | null   テーマID（DB の列名は theme）
     cost:       number
     power:      number | null   パワー（モンスターのみ）
     direction:  number | null   攻撃方向 0〜7（モンスターのみ）
     flavor:     string
     imagePath:  string | null   Storage 上の画像パス
     createdAt:  string | null
     effects:    Effect[]        最大3つ
     image:      HTMLImageElement | null   描画用（DB には保存しない）
     imgPos:     { x, y, s } | null        イラストの位置調整（描画用）
   }
   Effect: { area, count, phase: number | null, target: string, sentence: string }
   ===================================================================== */

export const CARD_CLASS = Object.freeze({ NORMAL: 1, ULTRA: 2, EVENT: 3 });
export const CARD_CLASSES = Object.freeze([CARD_CLASS.NORMAL, CARD_CLASS.ULTRA, CARD_CLASS.EVENT]);

// マスタ（m_ver2_common）が読めなかったときの表示名
export const FALLBACK_CLASS_LABELS = Object.freeze({ 1: '通常モンスター', 2: '神獣モンスター', 3: 'イベント' });

// card_class → config.js の CARD_TEMPLATES のキー
export const TEMPLATE_KEY = Object.freeze({ 1: 'normal', 2: 'ultra', 3: 'event' });

// 1枚あたりの効果の最大数（DB の seq も 1〜3 に制限している）
export const MAX_EFFECTS = 3;

/** パワー・攻撃方向を持つ種別か */
export function isMonsterClass(cardClass) {
  return cardClass === CARD_CLASS.NORMAL || cardClass === CARD_CLASS.ULTRA;
}


/* ─── 攻撃方向 ────────────────────────────────────────────────
   チェックボックス [左, 中央, 右] を 3 桁の 2 進数として保存する。
     左 = 100(4)  中央 = 010(2)  右 = 001(1)
   例) 左 + 右 = 101 = 5 */
export const DIRECTION_BITS   = Object.freeze([4, 2, 1]);
export const DIRECTION_LABELS = Object.freeze(['左', '中央', '右']);

/** [左, 中央, 右] の真偽値 → 0〜7 */
export function encodeDirection(flags) {
  return DIRECTION_BITS.reduce((value, bit, i) => (flags[i] ? value | bit : value), 0);
}

/** 0〜7 → [左, 中央, 右] の真偽値 */
export function decodeDirection(value) {
  const v = Number(value) || 0;
  return DIRECTION_BITS.map(bit => (v & bit) !== 0);
}

// 一覧で「攻撃方向」を昇順に並べたときの順番（ver1 と同じ並び）
//   なし → 左 → 中央 → 右 → 左中央 → 中央右 → 左右 → 全方向
const DIRECTION_SORT_RANK = Object.freeze({ 0: 0, 4: 1, 2: 2, 1: 3, 6: 4, 3: 5, 5: 6, 7: 7 });

export function directionSortRank(value) {
  return DIRECTION_SORT_RANK[Number(value) || 0] ?? 0;
}


/* ─── 基準パワー ─────────────────────────────────────────────
   形式化付録のデッキ構築ルール:
   バニラ基準パワーはコスト1で300、コスト10で2000。
   攻撃方向は1方向≒200パワーの価値として基準から差し引く。
   固有効果があるカードは、ここから手で下げて調整する想定。 */
export const BASELINE_POWER = Object.freeze({
  1: 300, 2: 500, 3: 700, 4: 900, 5: 1100,
  6: 1200, 7: 1400, 8: 1600, 9: 1800, 10: 2000,
});
export const DIRECTION_POWER = 200;

/** コストと攻撃方向の数から基準パワーを返す（範囲外のコストは null） */
export function baselinePower(cost, directionCount = 0) {
  const base = BASELINE_POWER[cost];
  if (base == null) return null;
  return Math.max(0, base - DIRECTION_POWER * directionCount);
}


/* ─── 変換 ─────────────────────────────────────────────────── */

const toInt = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};
const toIntOrNull = v => (v == null || v === '' ? null : toInt(v, null));

/** 空のカード（新規作成時の初期値） */
export function createBlankCard(cardClass = CARD_CLASS.NORMAL) {
  const monster = isMonsterClass(cardClass);
  return {
    id: null,
    userId: null,
    cardClass,
    eventClass: monster ? null : 1,
    name: '',
    themeId: null,
    cost: monster ? 3 : 2,
    power: monster ? baselinePower(3, 1) : null,  // 中央1方向の基準パワー
    direction: monster ? DIRECTION_BITS[1] : null,  // 既定は「中央」のみ
    flavor: '',
    imagePath: null,
    createdAt: null,
    effects: [],
    image: null,
    imgPos: null,
  };
}

/** DB の行（効果を effects として埋め込んだもの）→ カードオブジェクト */
export function fromDbRow(row) {
  const effects = Array.isArray(row.effects) ? [...row.effects] : [];
  effects.sort((a, b) => Number(a.seq) - Number(b.seq));
  return {
    id:         row.id,
    userId:     row.user_id ?? null,
    cardClass:  toInt(row.card_class, CARD_CLASS.NORMAL),
    eventClass: toIntOrNull(row.event_class),
    name:       row.name ?? '',
    themeId:    row.theme ?? null,
    cost:       toInt(row.cost),
    power:      toIntOrNull(row.power),
    direction:  toIntOrNull(row.direction),
    flavor:     row.flavor ?? '',
    imagePath:  row.image_path ?? null,
    createdAt:  row.created_at ?? null,
    effects: effects.slice(0, MAX_EFFECTS).map(e => ({
      area:     toIntOrNull(e.area),
      count:    toIntOrNull(e.count),
      phase:    toIntOrNull(e.phase),
      target:   e.target ?? '',
      sentence: e.sentence ?? '',
    })),
    image:  null,
    imgPos: null,
  };
}

/**
 * カードオブジェクト → RPC v2_save_card の引数。
 * 種別に関係しない項目（イベントのパワー等）は null にして送る
 */
export function toSavePayload(card) {
  const monster = isMonsterClass(card.cardClass);
  return {
    p_card: {
      id:          card.id ?? null,
      card_class:  card.cardClass,
      event_class: monster ? null : card.eventClass,
      name:        card.name,
      theme:       card.themeId || null,
      cost:        card.cost,
      power:       monster ? card.power : null,
      direction:   monster ? card.direction : null,
      flavor:      card.flavor || null,
      image_path:  card.imagePath || null,
    },
    p_effects: card.effects
      .filter(e => e.sentence)
      .slice(0, MAX_EFFECTS)
      .map(e => ({
        area:     e.area,
        count:    e.count,
        phase:    e.phase,
        target:   e.target || null,
        sentence: e.sentence,
      })),
  };
}

/** 描画・一覧用に、画像などの実行時情報を除いたコピーを作る */
export function cloneCard(card) {
  return {
    ...card,
    effects: card.effects.map(e => ({ ...e })),
    imgPos: card.imgPos ? { ...card.imgPos } : null,
  };
}
