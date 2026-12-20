/* =====================================================================
   イラスト画像の読み込み・保存（Supabase Storage）
   ---------------------------------------------------------------------
   - 画像ファイルの検証（形式・サイズ・解像度）と読み込み
   - カード寸法に切り抜いた JPEG への変換（位置調整を焼き込む）
   - Storage へのアップロード・削除
   - 署名付きURLでの読み込みとキャッシュ
   保存先は「<ユーザーID>/ver2/<UUID>.jpg」。ver1 の画像とは混ざらない。
   ===================================================================== */
import { LIMITS, STORAGE } from '../config.js';
import { sb } from './supabase-client.js';
import { CARD_W, CARD_H } from './card-geometry.js';
import { isUuid } from './sanitize.js';

const SAVE_SCALE   = 2;      // 保存解像度 = カード寸法の2倍（300dpi 相当）
const JPEG_QUALITY = 0.92;
const MAX_PIXELS   = 60_000_000;  // 読み込める画像の最大画素数（巨大画像でのメモリ枯渇を防ぐ）

/** 読み込み済み画像（パス → 画像） */
const loadedImages = new Map();
/** 読み込み中の Promise（同じ画像を二重に取りに行かない） */
const pendingLoads = new Map();


/* ─── 画像ファイルの受け付け ─────────────────────────────────── */

/**
 * 利用者が選んだ画像ファイルを検証して読み込む
 * @param {File} file
 * @returns {Promise<HTMLImageElement>}
 * @throws {Error} 形式・サイズ・解像度が不正な場合（message は利用者向け）
 */
export async function readImageFile(file) {
  if (!file) throw new Error('画像ファイルを選択してください');
  if (!LIMITS.image.types.includes(file.type)) {
    throw new Error('JPEG / PNG / WebP / GIF の画像を選択してください');
  }
  if (file.size > LIMITS.image.maxMB * 1024 * 1024) {
    throw new Error(`画像サイズは${LIMITS.image.maxMB}MB以下にしてください`);
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    // 拡張子や MIME を偽った非画像ファイルはここでデコードに失敗する
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('画像を読み込めませんでした');
    if (img.naturalWidth * img.naturalHeight > MAX_PIXELS) {
      throw new Error('画像の解像度が大きすぎます。縮小してから登録してください');
    }
    return img;
  } catch (e) {
    throw e instanceof Error && e.message ? e : new Error('画像を読み込めませんでした');
  } finally {
    // デコード済みの画像は URL を破棄しても Canvas に描画できる
    URL.revokeObjectURL(url);
  }
}

function loadImage(src, { crossOrigin = null } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.decoding = 'async';
    img.onload  = () => resolve(img);
    img.onerror = () => reject(new Error('画像を読み込めませんでした'));
    img.src = src;
  });
}


/* ─── JPEG への変換（位置調整の焼き込み） ─────────────────────── */

/**
 * イラストをカード寸法に切り抜いて JPEG にする。
 * エディタでのドラッグ・拡縮（imgPos）を反映した見た目のまま保存される。
 * Canvas で描き直すので、元ファイルに含まれるメタデータ（位置情報など）は保存されない
 */
function bakeToJpeg(img, imgPos) {
  const w = CARD_W * SAVE_SCALE;
  const h = CARD_H * SAVE_SCALE;
  const canvas = document.createElement('canvas');
  canvas.width  = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);
  drawCover(ctx, img, w, h, imgPos);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob => (blob ? resolve(blob) : reject(new Error('画像の変換に失敗しました'))),
      'image/jpeg',
      JPEG_QUALITY,
    );
  });
}

/**
 * 画像を w×h の領域に「隙間なく覆う」ように配置して描く（CSS の object-fit: cover 相当）。
 * imgPos = { x, y, s } … x/y は領域寸法に対する移動量の割合、s は拡大率
 */
export function drawCover(ctx, img, w, h, imgPos) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const p = imgPos || { x: 0, y: 0, s: 1 };
  const scale = Math.max(w / iw, h / ih) * (p.s || 1);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, (w - dw) / 2 + (p.x || 0) * w, (h - dh) / 2 + (p.y || 0) * h, dw, dh);
}


/* ─── Storage ──────────────────────────────────────────────── */

/** 自分の ver2 用フォルダ内のパスか（他人・ver1 の画像を誤って消さないための確認） */
function isOwnVer2Path(path, userId) {
  const parts = String(path ?? '').split('/');
  return parts.length === 3
    && parts[0] === userId
    && parts[1] === STORAGE.folder
    && /^[0-9a-f-]{36}\.jpg$/i.test(parts[2]);
}

/**
 * イラストを JPEG にしてアップロードし、保存先パスを返す
 * @param {string} userId
 * @param {HTMLImageElement} img
 * @param {{x:number,y:number,s:number}} imgPos
 */
export async function uploadCardImage(userId, img, imgPos) {
  if (!isUuid(userId)) throw new Error('ログイン情報が不正です');
  const blob = await bakeToJpeg(img, imgPos);
  const path = `${userId}/${STORAGE.folder}/${crypto.randomUUID()}.jpg`;

  const { error } = await sb.storage
    .from(STORAGE.bucket)
    .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;

  // アップロードした画像をキャッシュしておき、一覧などですぐ表示できるようにする
  const url = URL.createObjectURL(blob);
  loadImage(url)
    .then(saved => loadedImages.set(path, saved))
    .catch(() => {})
    .finally(() => URL.revokeObjectURL(url));

  return path;
}

/**
 * 画像を削除する（失敗しても処理は止めない。孤立ファイルが残るだけなので）
 */
export async function removeCardImage(userId, path) {
  if (!path) return;
  loadedImages.delete(path);
  if (!isOwnVer2Path(path, userId)) {
    console.warn('自分の ver2 フォルダ外の画像は削除しません:', path);
    return;
  }
  const { error } = await sb.storage.from(STORAGE.bucket).remove([path]);
  if (error) console.warn('画像の削除に失敗しました:', error.message);
}

/** 読み込み済みなら画像を返す（未読み込みなら null） */
export function getLoadedImage(path) {
  return path ? loadedImages.get(path) ?? null : null;
}

/**
 * Storage の画像を読み込む（署名付きURL経由。結果はキャッシュ）
 * @returns {Promise<HTMLImageElement|null>} 失敗時は null
 */
export function loadCardImage(path) {
  if (!path) return Promise.resolve(null);
  if (loadedImages.has(path)) return Promise.resolve(loadedImages.get(path));
  if (pendingLoads.has(path)) return pendingLoads.get(path);

  const promise = (async () => {
    try {
      const { data, error } = await sb.storage
        .from(STORAGE.bucket)
        .createSignedUrl(path, STORAGE.signedUrlSec);
      if (error || !data?.signedUrl) return null;
      // crossOrigin を付けないと Canvas が汚染され PNG 出力できなくなる
      const img = await loadImage(data.signedUrl, { crossOrigin: 'anonymous' });
      loadedImages.set(path, img);
      return img;
    } catch {
      return null;
    } finally {
      pendingLoads.delete(path);
    }
  })();
  pendingLoads.set(path, promise);
  return promise;
}

/**
 * 複数の画像をまとめて読み込む（署名付きURLを1回のリクエストで発行する）。
 * 一覧表示でカードごとに発行すると枚数分の往復になるため。
 * @param {(string|null)[]} paths
 */
export async function preloadCardImages(paths) {
  const targets = [...new Set(paths.filter(p => p && !loadedImages.has(p) && !pendingLoads.has(p)))];
  if (targets.length === 0) return;

  // 個別読み込み（loadCardImage）が同じ画像を取りに行かないよう先に登録する
  const resolvers = new Map();
  for (const path of targets) {
    pendingLoads.set(path, new Promise(resolve => resolvers.set(path, resolve)));
  }
  const finish = (path, img) => {
    if (img) loadedImages.set(path, img);
    pendingLoads.delete(path);
    resolvers.get(path)?.(img ?? null);
  };

  let signed = [];
  try {
    const { data, error } = await sb.storage
      .from(STORAGE.bucket)
      .createSignedUrls(targets, STORAGE.signedUrlSec);
    if (error) throw error;
    signed = data ?? [];
  } catch {
    targets.forEach(path => { pendingLoads.delete(path); loadCardImage(path).then(img => resolvers.get(path)?.(img)); });
    return;
  }
  const seen = new Set();
  await Promise.allSettled(signed.map(async ({ path, signedURL, error }) => {
    seen.add(path);
    if (error || !signedURL) return finish(path, null);
    try {
      finish(path, await loadImage(signedURL, { crossOrigin: 'anonymous' }));
    } catch {
      finish(path, null);
    }
  }));
  targets.filter(path => !seen.has(path)).forEach(path => finish(path, null));
}