/* =====================================================================
   一覧（カード一覧・デッキ一覧）の共通部品
   ---------------------------------------------------------------------
   - 最大3キーの複合ソート（列の定義は r_ver2_card の列に対応）
   - 列幅のリサイズ（Excel 方式。幅は localStorage に保存）
   - カードのサムネイル描画（画像は非同期で読み込んで描き直す）
   - ギャラリーのマウス追従チルト
   ===================================================================== */
import { $, escapeHtml, formatDate } from './dom.js';
import { getClassLabel, getLabel, getThemeName } from './master.js';
import { DIRECTION_BITS, directionSortRank, isMonsterClass } from './card-model.js';
import { drawCardToCanvas } from './card-renderer.js';
import { getLoadedImage, loadCardImage } from './image-store.js';


/* =====================================================================
   ソート
   ===================================================================== */

/**
 * ソートできる列（キー名は r_ver2_card の列名）
 *   type: 'number' | 'string' | 'date'  比較方法
 *   value: カードから比較用の値を取り出す（null は常に末尾）
 */
export const SORT_COLUMNS = [
  { key: 'card_class',  label: '種別',        type: 'number', value: c => c.cardClass },
  { key: 'name',        label: 'カード名',     type: 'string', value: c => c.name },
  { key: 'cost',        label: 'コスト',       type: 'number', value: c => c.cost },
  { key: 'theme',       label: 'テーマ',       type: 'string', value: c => getThemeName(c.themeId) || null },
  { key: 'power',       label: 'パワー',       type: 'number', value: c => (isMonsterClass(c.cardClass) ? c.power : null) },
  { key: 'direction',   label: '攻撃方向',     type: 'number', value: c => (isMonsterClass(c.cardClass) ? directionSortRank(c.direction) : null) },
  { key: 'event_class', label: 'イベント種別', type: 'number', value: c => c.eventClass },
  { key: 'created_at',  label: '登録日',       type: 'date',   value: c => c.createdAt },
];
const SORT_COLUMN_MAP = new Map(SORT_COLUMNS.map(c => [c.key, c]));

/** ソートキー3つの初期状態 */
export function createSortKeys(firstCol, firstDir = 'asc') {
  return [
    { col: firstCol, dir: firstDir },
    { col: '', dir: 'asc' },
    { col: '', dir: 'asc' },
  ];
}

/**
 * ソートキーのセレクト・向きボタンを初期化する
 * @param {string} prefix  要素 id の接頭辞（例: 'sort' → sort-col-1, sort-dir-1）
 */
export function initSortControls(prefix, sortKeys) {
  for (let i = 1; i <= 3; i++) {
    const select = $(`${prefix}-col-${i}`);
    if (!select) continue;
    if (select.options.length === 0) {
      select.innerHTML = '<option value="">--</option>' +
        SORT_COLUMNS.map(c => `<option value="${c.key}">${escapeHtml(c.label)}</option>`).join('');
    }
    select.value = sortKeys[i - 1].col;
    updateSortDirButton(prefix, sortKeys, i);
  }
}

/** セレクトの値をソートキーに読み込む（未知の値は無視） */
export function readSortKeys(prefix, sortKeys) {
  for (let i = 1; i <= 3; i++) {
    const value = $(`${prefix}-col-${i}`)?.value || '';
    sortKeys[i - 1].col = SORT_COLUMN_MAP.has(value) ? value : '';
  }
}

export function toggleSortDir(prefix, sortKeys, i) {
  const key = sortKeys[i - 1];
  if (!key) return;
  key.dir = key.dir === 'asc' ? 'desc' : 'asc';
  updateSortDirButton(prefix, sortKeys, i);
}

function updateSortDirButton(prefix, sortKeys, i) {
  const btn = $(`${prefix}-dir-${i}`);
  if (!btn) return;
  const asc = sortKeys[i - 1].dir === 'asc';
  btn.textContent = asc ? '↑' : '↓';
  btn.title = asc ? '昇順（クリックで降順に）' : '降順（クリックで昇順に）';
}

/** カード同士をソートキー1→2→3の優先順で比較する */
export function compareCards(a, b, sortKeys) {
  for (const { col, dir } of sortKeys) {
    const column = SORT_COLUMN_MAP.get(col);
    if (!column) continue;
    const va = column.value(a);
    const vb = column.value(b);
    const aEmpty = va == null || va === '';
    const bEmpty = vb == null || vb === '';
    if (aEmpty && bEmpty) continue;
    if (aEmpty) return 1;   // 空の値は昇順・降順に関係なく末尾
    if (bEmpty) return -1;

    let cmp;
    if (column.type === 'string') cmp = String(va).localeCompare(String(vb), 'ja');
    else cmp = va < vb ? -1 : va > vb ? 1 : 0;   // 数値・ISO 日付文字列
    if (cmp !== 0) return dir === 'asc' ? cmp : -cmp;
  }
  return 0;
}

export function sortCards(cards, sortKeys, getCard = c => c) {
  const keys = sortKeys.filter(k => k.col);
  if (keys.length === 0) return [...cards];
  return [...cards].sort((a, b) => compareCards(getCard(a), getCard(b), keys));
}


/* =====================================================================
   表のセル（カード一覧・デッキ一覧で共通の列）
   ===================================================================== */

const DASH = '<span class="v2-muted">—</span>';

/** 種別バッジ */
export function classBadgeHtml(cardClass) {
  return `<span class="v2-class-badge cls-${Number(cardClass) || 0}">${escapeHtml(getClassLabel(cardClass))}</span>`;
}

/** 攻撃方向（左・中・右のうち ON の方向を強調） */
export function directionCellHtml(card) {
  if (!isMonsterClass(card.cardClass)) return DASH;
  const labels = ['左', '中', '右'];
  return `<span class="v2-dir-cell">${DIRECTION_BITS.map((bit, i) =>
    `<span class="${(card.direction & bit) ? 'on' : ''}">${labels[i]}</span>`).join('')}</span>`;
}

/** カード一覧・デッキ一覧で共通のデータ列（r_ver2_card の列） */
export const CARD_COLUMNS = [
  { label: '種別',        width: 96,  html: c => classBadgeHtml(c.cardClass) },
  { label: 'カード名',    width: 180, html: c => escapeHtml(c.name || '名称未設定'), cls: 'db-td-name' },
  { label: 'コスト',      width: 56,  html: c => escapeHtml(c.cost ?? '—') },
  { label: 'テーマ',      width: 110, html: c => escapeHtml(getThemeName(c.themeId) || '—') },
  { label: 'パワー',      width: 60,  html: c => (isMonsterClass(c.cardClass) ? escapeHtml(c.power ?? 0) : DASH) },
  { label: '攻撃方向',    width: 76,  html: directionCellHtml },
  { label: 'イベント種別', width: 104, html: c => (c.eventClass != null ? escapeHtml(getLabel('event_class', c.eventClass) || c.eventClass) : DASH) },
  { label: '登録日',      width: 68,  html: c => escapeHtml(formatDate(c.createdAt)) },
];

export function headerCellsHtml(columns) {
  return columns.map(c => `<th class="db-th" style="width:${Number(c.width) || 80}px">${escapeHtml(c.label)}</th>`).join('');
}

export function dataCellsHtml(columns, card) {
  return columns.map(c => `<td class="db-td ${c.cls ?? ''}">${c.html(card)}</td>`).join('');
}


/* =====================================================================
   列幅のリサイズ（Excel 方式）
   ---------------------------------------------------------------------
   列幅は JS 側の配列で一元管理する。DOM の幅を読み戻すと、
   テーブル幅確定前に再配分された値を拾って他の列が連動してしまうため。
   ===================================================================== */
const MIN_COL_WIDTH = 36;

export function makeTableResizable(table, storageKey) {
  if (!table) return;
  const headers = [...table.querySelectorAll('thead th')];
  if (headers.length === 0) return;

  // 保存済みの幅を復元（列数が違う・値が壊れている場合は使わない）
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { /* 無視 */ }
  if (!Array.isArray(saved) || saved.length !== headers.length) saved = null;

  const widths = headers.map((th, i) => {
    const w = saved?.[i];
    return typeof w === 'number' && Number.isFinite(w) && w >= MIN_COL_WIDTH ? w : th.offsetWidth;
  });

  const applyWidths = () => {
    headers.forEach((th, i) => { th.style.width = `${widths[i]}px`; });
    // テーブル幅 = 列幅の合計。1列を広げてもテーブルが伸びるだけで、他の列は動かない
    table.style.width = `${widths.reduce((s, w) => s + w, 0)}px`;
  };
  table.style.tableLayout = 'fixed';
  table.style.minWidth = '0';
  applyWidths();

  headers.forEach((th, i) => {
    th.querySelector('.col-resize-handle')?.remove();
    const handle = document.createElement('div');
    handle.className = 'col-resize-handle';
    th.appendChild(handle);

    handle.addEventListener('mousedown', e => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.pageX;
      const startW = widths[i];
      handle.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = ev => {
        widths[i] = Math.max(MIN_COL_WIDTH, startW + ev.pageX - startX);
        applyWidths();
      };
      const onUp = () => {
        handle.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        try { localStorage.setItem(storageKey, JSON.stringify(widths)); } catch { /* 無視 */ }
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}


/* =====================================================================
   カードのサムネイル
   ===================================================================== */

// 一覧・デッキ画面のオーバーフレーム表示（両画面で共有。DB には保存しない）
let thumbnailOverframe = false;
export const isThumbnailOverframe = () => thumbnailOverframe;
export function setThumbnailOverframe(on) { thumbnailOverframe = !!on; }

/**
 * カードを canvas に描く。画像が未読み込みなら、読み込み後に描き直す
 * @param {HTMLCanvasElement} canvas
 * @param {object} card
 * @param {number} widthPx  表示幅
 * @param {() => boolean} [isCurrent]  描き直してよいか（別カードに切り替わっていたら false）
 */
export function renderCardThumbnail(canvas, card, widthPx, isCurrent = () => true) {
  const image = getLoadedImage(card.imagePath);
  drawCardToCanvas(canvas, { ...card, image }, widthPx, { overframe: thumbnailOverframe });
  if (card.imagePath && !image) {
    loadCardImage(card.imagePath).then(img => {
      if (img && canvas.isConnected && isCurrent()) {
        drawCardToCanvas(canvas, { ...card, image: img }, widthPx, { overframe: thumbnailOverframe });
      }
    });
  }
}

/** ギャラリーのカードをマウス位置に合わせて傾ける */
export function attachTilt(item, canvas) {
  item.addEventListener('mousemove', e => {
    const r  = item.getBoundingClientRect();
    const rx = ((e.clientY - r.top) / r.height - 0.5) * -14;
    const ry = ((e.clientX - r.left) / r.width - 0.5) * 14;
    canvas.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg) scale(1.05)`;
  });
  item.addEventListener('mouseleave', () => { canvas.style.transform = ''; });
}

/**
 * 一覧の右側に出す拡大プレビュー（カードにカーソルを合わせると表示）
 * @returns {{ show(card): void, hide(): void, refresh(findCard): void }}
 */
export function createHoverPreview(canvasId, hintId, width) {
  let currentId = null;
  return {
    show(card) {
      if (!card || currentId === card.id) return;
      currentId = card.id;
      const canvas = $(canvasId);
      if (!canvas) return;
      canvas.hidden = false;
      const hint = $(hintId);
      if (hint) hint.hidden = true;
      renderCardThumbnail(canvas, card, width, () => currentId === card.id);
    },
    hide() {
      currentId = null;
      const canvas = $(canvasId);
      if (canvas) canvas.hidden = true;
      const hint = $(hintId);
      if (hint) hint.hidden = false;
    },
    /** 表示中のカードを描き直す（画像・テンプレートの読み込み後など） */
    refresh(findCard) {
      if (!currentId) return;
      const card = findCard(currentId);
      const id = currentId;
      currentId = null;
      if (card) this.show(card);
      else currentId = id;
    },
  };
}
