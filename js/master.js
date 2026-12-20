/* =====================================================================
   マスタデータ
   ---------------------------------------------------------------------
   - m_ver2_common … エリア・回数・フェーズ・カード種別・イベント種別
   - r_ver2_theme  … テーマ（全ユーザー共通。登録画面から追加できる）
   起動時に一度だけ読み込み、以降はメモリ上の値を使う。
   ===================================================================== */
import { TABLES, LIMITS } from '../config.js';
import { sb, friendlyError } from './supabase-client.js';
import { FALLBACK_CLASS_LABELS } from './card-model.js';
import { normalizeText, textLength } from './sanitize.js';
import { emit } from './events.js';

/** @type {{ cls: string, cd: number, name: string, visible: boolean }[]} */
let commonRows = [];

/** @type {{ id: string, name: string }[]} */
let themes = [];


/* ─── m_ver2_common ─────────────────────────────────────────── */

export async function loadMaster() {
  // 非表示（disp_flg=false）のコードも読み込む。
  // 既存カードが使っているコードの名称を表示できるようにするため
  const { data, error } = await sb
    .from(TABLES.common)
    .select('class, cd, name, disp_flg')
    .order('class')
    .order('cd');
  if (error) throw error;

  commonRows = (data ?? []).map(r => ({
    cls:     String(r.class),
    cd:      Number(r.cd),
    name:    String(r.name ?? ''),
    visible: r.disp_flg !== false,
  }));
  if (commonRows.length === 0) {
    // エラーにはならないが、RLS で読めていない可能性が高い
    console.warn('m_ver2_common が0件でした。RLS のポリシーを確認してください');
  }
}

/**
 * プルダウンの選択肢。表示フラグが true のものだけを返す。
 * 編集中カードがすでに非表示コードを使っている場合は、それも含める（includeCd）
 */
export function getOptions(cls, includeCd = null) {
  return commonRows.filter(r => r.cls === cls && (r.visible || r.cd === includeCd));
}

/** コード値の表示名（見つからなければ空文字） */
export function getLabel(cls, cd) {
  if (cd == null) return '';
  return commonRows.find(r => r.cls === cls && r.cd === Number(cd))?.name ?? '';
}

/** マスタに存在するコード値か */
export function isValidCode(cls, cd) {
  return cd != null && commonRows.some(r => r.cls === cls && r.cd === Number(cd));
}

/** カード種別の表示名（タブ・一覧に使う。マスタで名称を変えれば画面にも反映される） */
export function getClassLabel(cardClass) {
  return getLabel('card_class', cardClass) || FALLBACK_CLASS_LABELS[cardClass] || '不明';
}


/* ─── r_ver2_theme ──────────────────────────────────────────── */

const byName = (a, b) => a.name.localeCompare(b.name, 'ja');

export async function loadThemes() {
  const { data, error } = await sb.from(TABLES.theme).select('id, name');
  if (error) throw error;
  themes = (data ?? []).map(t => ({ id: t.id, name: String(t.name ?? '') })).sort(byName);
  emit('themes-changed');
}

export function getThemes() {
  return themes;
}

export function getThemeName(id) {
  if (!id) return '';
  return themes.find(t => t.id === id)?.name ?? previewThemes.get(id) ?? '';
}

// インポート承認画面用：まだDBに無いテーマ名をプレビュー表示だけに使う
const previewThemes = new Map();
export function setPreviewTheme(name) {
  const id = `preview:${name}`;
  previewThemes.set(id, name);
  return id;
}

/**
 * テーマを新規追加する。同名（大文字小文字の違いも同一扱い）が既にあればそれを返す
 * @returns {Promise<{ theme: { id: string, name: string }, existed: boolean }>}
 * @throws {Error} 入力不正・通信失敗時（message は利用者向けの日本語）
 */
export async function addTheme(rawName) {
  const name = normalizeText(rawName);
  if (!name) throw new Error('テーマ名を入力してください');
  if (textLength(name) > LIMITS.theme.maxLength) {
    throw new Error(`テーマ名は${LIMITS.theme.maxLength}文字以内で入力してください`);
  }

  const findSame = () => themes.find(t => t.name.toLowerCase() === name.toLowerCase());
  const existing = findSame();
  if (existing) return { theme: existing, existed: true };

  const { data, error } = await sb.from(TABLES.theme).insert({ name }).select('id, name').single();
  if (error) {
    // 他のユーザーが同時に同じ名前を追加した場合は、最新の一覧から拾う
    if (error.code === '23505') {
      await loadThemes();
      const same = findSame();
      if (same) return { theme: same, existed: true };
    }
    throw new Error(friendlyError(error));
  }

  themes = [...themes, { id: data.id, name: data.name }].sort(byName);
  emit('themes-changed');
  return { theme: data, existed: false };
}
