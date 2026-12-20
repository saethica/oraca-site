/* =====================================================================
   カードの入力チェック
   ---------------------------------------------------------------------
   保存前に画面側で検証し、問題のある入力欄を利用者に示す。
   DB 側（CHECK 制約・トリガー・RLS）でも同等の検証をしているので、
   ここを通り抜けた不正な値も最終的には保存されない。
   ===================================================================== */
import { LIMITS } from '../config.js';
import { CARD_CLASSES, MAX_EFFECTS, isMonsterClass } from './card-model.js';
import { isValidCode, getThemeName } from './master.js';
import { textLength } from './sanitize.js';

/**
 * @typedef {{ field: string|null, message: string }} ValidationError
 *   field: 問題のある入力欄の id（フォーカスを当てるため。特定できなければ null）
 */

/**
 * カードを検証し、見つかったエラーを入力欄の並び順で返す（問題なければ空配列）
 * @param {object} card   readForm() で組み立てたカード
 * @param {object} [opts]
 * @param {number[]} [opts.effectSlots] effects[i] が画面上の何番目の効果欄か（1始まり）
 * @returns {ValidationError[]}
 */
export function validateCard(card, { effectSlots = [] } = {}) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });

  if (!CARD_CLASSES.includes(card.cardClass)) add(null, 'カード種別が不正です');

  // カード名
  if (!card.name) {
    add('f-name', 'カード名を入力してください');
  } else if (textLength(card.name) > LIMITS.name.maxLength) {
    add('f-name', `カード名は${LIMITS.name.maxLength}文字以内で入力してください`);
  }

  // コスト
  checkInteger(add, 'f-cost', 'コスト', card.cost, LIMITS.cost);

  // テーマ（未選択は可。選択している場合は存在すること）
  if (card.themeId && !getThemeName(card.themeId)) {
    add('f-theme', 'テーマが見つかりません。画面を再読み込みしてください');
  }

  // 種別ごとの項目
  if (isMonsterClass(card.cardClass)) {
    checkInteger(add, 'f-power', 'パワー', card.power, LIMITS.power);
    if (!Number.isInteger(card.direction) || card.direction < 0 || card.direction > 7) {
      add('f-dir-0', '攻撃方向が不正です');
    }
  } else if (!isValidCode('event_class', card.eventClass)) {
    add('f-event-class', 'イベント種別を選択してください');
  }

  // フレーバー
  if (textLength(card.flavor) > LIMITS.flavor.maxLength) {
    add('f-flavor', `フレーバーテキストは${LIMITS.flavor.maxLength}文字以内で入力してください`);
  }

  // 効果（最大3つ）
  if (card.effects.length > MAX_EFFECTS) add(null, `効果は${MAX_EFFECTS}つまでです`);
  card.effects.forEach((effect, i) => {
    const slot = effectSlots[i] ?? i + 1;
    const id   = part => `f-eff${slot}-${part}`;
    const label = `効果${slot}`;

    if (!effect.sentence) {
      add(id('sentence'), `${label}：条件や対象を入力した場合は、効果文も入力してください`);
    } else if (textLength(effect.sentence) > LIMITS.sentence.maxLength) {
      add(id('sentence'), `${label}：効果文は${LIMITS.sentence.maxLength}文字以内で入力してください`);
    }
    for (const [cls, name] of [['area', 'エリア'], ['phase', 'フェーズ']]) {
      if (effect[cls] != null && !isValidCode(cls, effect[cls])) {
        add(id(cls), `${label}：${name}の値が不正です`);
      }
    }
  });

  return errors;
}

function checkInteger(add, field, label, value, { min, max }) {
  if (!Number.isInteger(value)) {
    add(field, `${label}は整数で入力してください`);
  } else if (value < min || value > max) {
    add(field, `${label}は${min}〜${max}の範囲で入力してください`);
  }
}

/**
 * デッキ名の検証（エラーならメッセージ、問題なければ null）
 */
export function validateDeckName(name) {
  if (!name) return 'デッキ名を入力してください';
  if (textLength(name) > LIMITS.deckName.maxLength) {
    return `デッキ名は${LIMITS.deckName.maxLength}文字以内で入力してください`;
  }
  return null;
}
