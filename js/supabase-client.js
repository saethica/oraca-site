/* =====================================================================
   Supabase クライアント・ログイン状態
   ---------------------------------------------------------------------
   ログイン画面は ver1 と共通（リポジトリ直下の index.html）。
   ログインセッションは同じオリジンの localStorage に保存されるため、
   ver2 はそれをそのまま引き継ぐ。未ログインならログイン画面へ戻す。
   ===================================================================== */
import { SUPABASE, ADMIN_EMAILS, ENTRY_PAGE_URL } from '../config.js';

if (!window.supabase?.createClient) {
  throw new Error('supabase-js が読み込まれていません（index.html の script タグを確認）');
}

export const sb = window.supabase.createClient(SUPABASE.url, SUPABASE.anonKey);

// ログイン中のユーザー（onAuthStateChange で更新）。
// sb.auth.getUser() は毎回 Auth サーバーに問い合わせるため、ここに保持して使い回す
let currentUser = null;

export function getCurrentUser() {
  return currentUser;
}

/**
 * 管理者かどうか（画面表示の切り替え専用）。
 * 実際のデータ閲覧範囲は DB の RLS（v2_is_admin）が決めるので、
 * ここを書き換えても他人のデータが見えるようにはならない
 */
export function isAdmin() {
  return !!currentUser && ADMIN_EMAILS.includes(currentUser.email);
}

/** 指定の user_id が自分か */
export function isMine(userId) {
  return !!currentUser && userId === currentUser.id;
}

/** ログイン画面（バージョン選択）へ戻る */
export function goToEntryPage() {
  location.replace(ENTRY_PAGE_URL);
}

/**
 * ログイン済みかを確認する。未ログインならログイン画面へ遷移して null を返す。
 * 以降、別タブでのログアウト等でセッションが切れた場合もログイン画面へ戻す
 */
export async function requireSession() {
  const { data, error } = await sb.auth.getSession();
  const user = data?.session?.user;
  if (error || !user) {
    goToEntryPage();
    return null;
  }
  currentUser = user;

  sb.auth.onAuthStateChange((_event, session) => {
    if (!session?.user) {
      currentUser = null;
      goToEntryPage();
      return;
    }
    currentUser = session.user;
  });
  return currentUser;
}

export async function signOut() {
  try {
    await sb.auth.signOut();
  } finally {
    goToEntryPage();
  }
}

/**
 * Supabase / PostgreSQL のエラーを利用者向けの日本語に変換する。
 * DB の関数が日本語で raise したメッセージはそのまま使う
 */
export function friendlyError(error) {
  if (!error) return '不明なエラーです';
  const code = error.code || '';
  const msg  = String(error.message || error);
  // 日本語（ひらがな・カタカナ・漢字）を含むメッセージは DB 関数が返したものなのでそのまま使う
  if (/[぀-ヿ一-鿿]/.test(msg)) return msg;
  if (code === '23505') return 'すでに同じ名前が登録されています';
  if (code === '23514') return '入力値が許可されていない形式です（文字数・範囲を確認してください）';
  if (code === '23503') return '参照先のデータが見つかりません（再読み込みしてください）';
  if (code === '42501' || /row-level security|permission denied/i.test(msg)) {
    return '操作する権限がありません';
  }
  if (code === 'PGRST116') return '対象のデータが見つからないか、操作する権限がありません';
  if (/Failed to fetch|NetworkError/i.test(msg)) return '通信に失敗しました。ネットワークを確認してください';
  return msg;
}
