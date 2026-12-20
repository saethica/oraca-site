/* =====================================================================
   DB アクセス（カード・デッキ）
   ---------------------------------------------------------------------
   画面側のモジュールは Supabase を直接触らず、ここの関数を使う。
   失敗時は利用者向けの日本語メッセージを持つ Error を投げる。
   閲覧・変更できる範囲は DB 側の RLS が決めている（ver2/sql/ver2_setup.sql）。
   ===================================================================== */
import { TABLES, RPC } from '../config.js';
import { sb, getCurrentUser, friendlyError } from './supabase-client.js';
import { fromDbRow, toSavePayload } from './card-model.js';
import { isUuid } from './sanitize.js';

// カード + 効果（埋め込み）を1回の問い合わせで取る select 句
const CARD_SELECT = `*, effects:${TABLES.effects}(seq, area, count, phase, target, sentence)`;

/** Supabase のエラーを日本語メッセージの Error にして投げる */
function fail(error) {
  throw new Error(friendlyError(error));
}

function requireUuid(value, label) {
  if (!isUuid(value)) throw new Error(`${label}が不正です`);
}


/* =====================================================================
   カード
   ===================================================================== */

/** 閲覧できるカードをすべて取得（本人のもの。管理者は全員分） */
export async function fetchCards() {
  const { data, error } = await sb
    .from(TABLES.card)
    .select(CARD_SELECT)
    .order('created_at', { ascending: false });
  if (error) fail(error);
  return (data ?? []).map(fromDbRow);
}

/**
 * カードと効果を登録・更新する（RPC で1トランザクション）
 * @returns {Promise<string>} カード ID
 */
export async function saveCard(card) {
  if (card.id) requireUuid(card.id, 'カードID');
  const { data, error } = await sb.rpc(RPC.saveCard, toSavePayload(card));
  if (error) fail(error);
  if (!isUuid(data)) throw new Error('保存結果が不正です');
  return data;
}

/** カードを削除する（効果・デッキ内の登録は DB 側で連鎖削除される） */
export async function deleteCard(cardId) {
  requireUuid(cardId, 'カードID');
  const { data, error } = await sb.from(TABLES.card).delete().eq('id', cardId).select('id');
  if (error) fail(error);
  if (!data?.length) throw new Error('カードが見つからないか、削除する権限がありません');
}


/* =====================================================================
   デッキ
   ===================================================================== */

const toDeck = row => ({
  id:     row.id,
  name:   row.name ?? '',
  seq:    row.deck_seq ?? null,
  userId: row.user_id ?? null,
});

/** 閲覧できるデッキをすべて取得（本人のもの。管理者は全員分） */
export async function fetchDecks() {
  const { data, error } = await sb
    .from(TABLES.deck)
    .select('id, name, deck_seq, user_id')
    .order('deck_seq', { ascending: true });
  if (error) fail(error);
  return (data ?? []).map(toDeck);
}

/** 自分のデッキだけを取得（「デッキへ追加」ダイアログ用） */
export async function fetchOwnDecks() {
  const user = getCurrentUser();
  if (!user) throw new Error('ログインが必要です');
  const { data, error } = await sb
    .from(TABLES.deck)
    .select('id, name, deck_seq, user_id')
    .eq('user_id', user.id)
    .order('deck_seq', { ascending: false });
  if (error) fail(error);
  return (data ?? []).map(toDeck);
}

/**
 * 指定デッキのカードを、カード本体・効果ごと取得する
 * @returns {Promise<{ deckId: string, cardId: string, counts: number, card: object|null }[]>}
 */
export async function fetchDeckCards(deckIds) {
  if (deckIds.length === 0) return [];
  deckIds.forEach(id => requireUuid(id, 'デッキID'));
  const { data, error } = await sb
    .from(TABLES.deckCard)
    .select(`deck_id, card_id, counts, card:${TABLES.card}(${CARD_SELECT})`)
    .in('deck_id', deckIds);
  if (error) fail(error);
  return (data ?? []).map(row => ({
    deckId: row.deck_id,
    cardId: row.card_id,
    counts: Number(row.counts) || 1,
    card:   row.card ? fromDbRow(row.card) : null,
  }));
}

/**
 * デッキへカードを追加する（newDeckName を指定すると新しいデッキを作って追加）
 * @returns {Promise<string>} 追加先デッキ ID
 */
export async function addCardToDeck({ deckId = null, newDeckName = '', cardId, counts }) {
  requireUuid(cardId, 'カードID');
  if (!newDeckName) requireUuid(deckId, 'デッキID');
  const { data, error } = await sb.rpc(RPC.addCardToDeck, {
    p_deck_id:       newDeckName ? null : deckId,
    p_new_deck_name: newDeckName || null,
    p_card_id:       cardId,
    p_counts:        counts,
  });
  if (error) fail(error);
  return data;
}

/**
 * デッキ内の除外・枚数変更をまとめて反映する（RPC で1トランザクション）
 * @param {string}   deckId
 * @param {string[]} removals  除外するカード ID
 * @param {{ card_id: string, counts: number }[]} updates
 */
export async function applyDeckChanges(deckId, removals, updates) {
  requireUuid(deckId, 'デッキID');
  removals.forEach(id => requireUuid(id, 'カードID'));
  updates.forEach(u => requireUuid(u.card_id, 'カードID'));
  const { error } = await sb.rpc(RPC.applyDeckChanges, {
    p_deck_id:  deckId,
    p_removals: removals,
    p_updates:  updates,
  });
  if (error) fail(error);
}

export async function renameDeck(deckId, name) {
  requireUuid(deckId, 'デッキID');
  const { data, error } = await sb.from(TABLES.deck).update({ name }).eq('id', deckId).select('id');
  if (error) fail(error);
  if (!data?.length) throw new Error('デッキが見つからないか、変更する権限がありません');
}

/** @returns {Promise<string>} 複製先デッキ ID */
export async function duplicateDeck(deckId, name) {
  requireUuid(deckId, 'デッキID');
  const { data, error } = await sb.rpc(RPC.duplicateDeck, { p_deck_id: deckId, p_new_name: name });
  if (error) fail(error);
  return data;
}

/** デッキを削除する（デッキ内の登録は DB 側で連鎖削除。カード本体は残る） */
export async function deleteDeck(deckId) {
  requireUuid(deckId, 'デッキID');
  const { data, error } = await sb.from(TABLES.deck).delete().eq('id', deckId).select('id');
  if (error) fail(error);
  if (!data?.length) throw new Error('デッキが見つからないか、削除する権限がありません');
}
