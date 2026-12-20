/* =====================================================================
   カード一覧パネル
   ---------------------------------------------------------------------
   - 絞り込み（カード名・種別）と最大3キーのソート
   - 一覧表示 / ギャラリー表示（前回の選択を記憶）
   - カーソルを合わせたカードを右側に拡大プレビュー
   - シートへ追加・デッキへ追加・削除・ダブルクリックで編集
   列は r_ver2_card の列（種別・カード名・コスト・テーマ・パワー・攻撃方向・イベント種別・登録日）
   ===================================================================== */
import { LIMITS, UI } from '../config.js';
import {
  $, escapeHtml, registerActions, showToast, showOverlay, hideOverlay, isOverlayOpen, closeOnBackdrop,
} from './dom.js';
import { on, emit } from './events.js';
import { getCurrentUser, isAdmin, isMine } from './supabase-client.js';
import { CARD_CLASSES } from './card-model.js';
import { getClassLabel } from './master.js';
import { isUuid } from './sanitize.js';
import { fetchCards, deleteCard } from './repository.js';
import { removeCardImage } from './image-store.js';
import {
  createSortKeys, initSortControls, readSortKeys, toggleSortDir, sortCards,
  CARD_COLUMNS, headerCellsHtml, dataCellsHtml, makeTableResizable,
  renderCardThumbnail, attachTilt, createHoverPreview,
  isThumbnailOverframe, setThumbnailOverframe,
} from './list-utils.js';
import { openCardInEditor, confirmDiscard } from './editor.js';
import { addToSheet, getSheetCapacity } from './sheet.js';
import { openAddToDeckDialog } from './deck-panel.js';

const VIEW_STORAGE_KEY  = 'oraka-v2-panel-view';
const WIDTH_STORAGE_KEY = 'oraka-v2-col-widths-cards';

let cards = [];
let loading = false;
const filter = { name: '', cardClass: 'all' };
const sortKeys = createSortKeys('created_at', 'desc');
let view = 'table';
try { view = localStorage.getItem(VIEW_STORAGE_KEY) === 'gallery' ? 'gallery' : 'table'; } catch { /* 無視 */ }

const preview = createHoverPreview('db-preview-canvas', 'db-preview-hint', UI.previewWidth);

const findCard = id => cards.find(c => c.id === id);


/* ─── 開く・閉じる ─────────────────────────────────────────── */

export async function openCardPanel() {
  showOverlay('db-panel');
  preview.hide();

  // 絞り込みを初期化
  filter.name = '';
  filter.cardClass = 'all';
  $('db-filter-name').value = '';
  syncClassFilterButtons();
  initSortControls('sort', sortKeys);
  $('db-overframe').checked = isThumbnailOverframe();

  await reloadCards();
}

export function closeCardPanel() {
  hideOverlay('db-panel');
}

async function reloadCards() {
  if (loading) return;
  loading = true;
  showMessage('読み込み中...');
  try {
    cards = await fetchCards();
    render();
  } catch (e) {
    showMessage(`取得に失敗しました：${e.message}`, true);
  } finally {
    loading = false;
  }
}

/** 一覧の代わりにメッセージを表示する */
function showMessage(text, isError = false) {
  $('db-gallery').hidden = true;
  $('db-list-table').hidden = false;
  $('db-list-head').replaceChildren();
  $('db-list-body').innerHTML =
    `<tr><td class="db-loading ${isError ? 'v2-error-text' : ''}">${escapeHtml(text)}</td></tr>`;
}


/* ─── 絞り込み・並べ替え ───────────────────────────────────── */

function filteredCards() {
  const name = filter.name;
  return sortCards(cards, sortKeys).filter(card => {
    if (filter.cardClass !== 'all' && card.cardClass !== filter.cardClass) return false;
    if (name && !card.name.toLowerCase().includes(name)) return false;
    return true;
  });
}

function syncClassFilterButtons() {
  document.querySelectorAll('#db-class-filter .db-filter-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.class === String(filter.cardClass)));
}

function syncViewButtons() {
  document.querySelectorAll('#db-view-toggle .db-filter-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.view === view));
}


/* ─── 描画 ─────────────────────────────────────────────────── */

function render() {
  if (!isOverlayOpen('db-panel')) return;
  const list = filteredCards();
  $('db-panel-count').textContent = `${list.length}枚`;
  syncViewButtons();

  const isGallery = view === 'gallery';
  $('db-list-table').hidden = isGallery;
  $('db-gallery').hidden = !isGallery;
  if (isGallery) renderGallery(list);
  else renderTable(list);
}

function columns() {
  const cols = [...CARD_COLUMNS];
  // 管理者は他ユーザーのカードも見えるので、登録者列を出す（r_ver2_card.user_id）
  if (isAdmin()) {
    cols.push({
      label: '登録者',
      width: 90,
      cls: 'db-td-owner',
      html: c => (isMine(c.userId)
        ? '自分'
        : `<span title="${escapeHtml(c.userId)}">${escapeHtml(String(c.userId).slice(0, 8))}</span>`),
    });
  }
  return cols;
}

function renderTable(list) {
  const cols = columns();
  $('db-list-head').innerHTML =
    `<tr>${headerCellsHtml(cols)}<th class="db-th" style="width:230px">操作</th></tr>`;

  const body = $('db-list-body');
  if (list.length === 0) {
    body.innerHTML = `<tr><td colspan="${cols.length + 1}" class="db-loading">該当するカードがありません</td></tr>`;
    return;
  }

  const copiesOptions = Array.from({ length: LIMITS.copiesPerAdd }, (_, i) =>
    `<option value="${i + 1}">${i + 1}枚</option>`).join('');

  body.innerHTML = list.map((card, i) => `
    <tr class="db-row" data-id="${escapeHtml(card.id)}" title="ダブルクリックで編集"
        style="animation-delay:${Math.min(i, 15) * 22}ms">
      ${dataCellsHtml(cols, card)}
      <td class="db-td db-td-op">
        <div class="db-op-wrap">
          <select class="db-copies-select" aria-label="追加する枚数">${copiesOptions}</select>
          <button type="button" class="btn-db-copy"  data-action="card-add-sheet" data-id="${escapeHtml(card.id)}">追加</button>
          <button type="button" class="btn-deck-add" data-action="card-add-deck"  data-id="${escapeHtml(card.id)}">デッキへ</button>
          ${isMine(card.userId)
            ? `<button type="button" class="btn-db-delete" data-action="card-delete" data-id="${escapeHtml(card.id)}">削除</button>`
            : ''}
        </div>
      </td>
    </tr>`).join('');

  makeTableResizable($('db-list-table'), `${WIDTH_STORAGE_KEY}-${cols.length}`);
}

function renderGallery(list) {
  const wrap = $('db-gallery');
  wrap.replaceChildren();
  if (list.length === 0) {
    wrap.innerHTML = '<div class="db-loading v2-grid-full">該当するカードがありません</div>';
    return;
  }

  const width = UI.galleryCardWidth;
  list.forEach((card, idx) => {
    const item = document.createElement('div');
    item.className = 'gallery-card';
    item.dataset.id = card.id;
    item.title = 'ダブルクリックで編集';
    item.style.animationDelay = `${Math.min(idx, 20) * 25}ms`;

    const canvas = document.createElement('canvas');
    item.appendChild(canvas);

    const bar = document.createElement('div');
    bar.className = 'gallery-actions';
    bar.innerHTML = `
      <button type="button" class="btn-db-copy"  data-action="card-add-sheet" data-id="${escapeHtml(card.id)}">追加</button>
      <button type="button" class="btn-deck-add" data-action="card-add-deck"  data-id="${escapeHtml(card.id)}">デッキへ</button>`;
    item.appendChild(bar);
    wrap.appendChild(item);

    renderCardThumbnail(canvas, card, width);
    attachTilt(item, canvas);
  });
}


/* ─── 操作 ─────────────────────────────────────────────────── */

/** 行の「枚数」セレクトの値（行が無い＝ギャラリーなら 1） */
function copiesFor(el) {
  const n = Number(el.closest('tr')?.querySelector('.db-copies-select')?.value);
  return Number.isInteger(n) && n >= 1 && n <= LIMITS.copiesPerAdd ? n : 1;
}

function addCardToSheet(el) {
  const card = findCard(el.dataset.id);
  if (!card) return;
  const added = addToSheet(card, copiesFor(el));
  if (added === 0) {
    showToast(`シートが満杯です（最大 ${getSheetCapacity()} 枚）`, true);
    return;
  }
  closeCardPanel();
  showToast(`「${card.name}」を${added}枚シートに追加しました`);
}

function addCardToDeck(el) {
  const card = findCard(el.dataset.id);
  if (card) openAddToDeckDialog(card, copiesFor(el));
}

async function removeCard(el) {
  const card = findCard(el.dataset.id);
  if (!card || !isMine(card.userId)) return;
  if (!confirm(`「${card.name || '名称未設定'}」を削除しますか？\nデッキに入っている場合はデッキからも外れます。この操作は取り消せません。`)) return;

  el.disabled = true;
  try {
    await deleteCard(card.id);
    // DB から消えたら画像も削除（ver2 は画像をカードごとに持つので共有されていない）
    removeCardImage(getCurrentUser()?.id, card.imagePath);
    cards = cards.filter(c => c.id !== card.id);
    emit('card-deleted', { id: card.id });
    preview.hide();
    render();
    showToast(`「${card.name || '名称未設定'}」を削除しました`);
  } catch (e) {
    el.disabled = false;
    showToast(`削除に失敗しました：${e.message}`, true);
  }
}

/** ダブルクリックでエディタに読み込む（ボタン・セレクト上では反応しない） */
function onDoubleClick(e) {
  if (e.target.closest('button, select, input')) return;
  const id = e.target.closest('[data-id]')?.dataset.id;
  const card = isUuid(id) ? findCard(id) : null;
  if (!card || !confirmDiscard()) return;
  closeCardPanel();
  openCardInEditor(card, { skipConfirm: true });
}

function onHover(e) {
  const id = e.target.closest('[data-id]')?.dataset.id;
  if (id) preview.show(findCard(id));
}


/* ─── 初期化 ───────────────────────────────────────────────── */

export function initCardPanel() {
  // 種別フィルター（名称はマスタから）
  $('db-class-filter').innerHTML =
    '<button type="button" class="db-filter-btn" data-action="card-filter-class" data-class="all">全て</button>' +
    CARD_CLASSES.map(cls =>
      `<button type="button" class="db-filter-btn" data-action="card-filter-class" data-class="${cls}">${escapeHtml(getClassLabel(cls))}</button>`
    ).join('');

  registerActions({
    'card-panel-open':   () => openCardPanel(),
    'card-panel-close':  () => closeCardPanel(),
    'card-add-sheet':    addCardToSheet,
    'card-add-deck':     addCardToDeck,
    'card-delete':       removeCard,
    'card-filter-class': el => {
      filter.cardClass = el.dataset.class === 'all' ? 'all' : Number(el.dataset.class);
      syncClassFilterButtons();
      render();
    },
    'card-view': el => {
      view = el.dataset.view === 'gallery' ? 'gallery' : 'table';
      try { localStorage.setItem(VIEW_STORAGE_KEY, view); } catch { /* 無視 */ }
      render();
    },
    'card-sort-dir': el => {
      toggleSortDir('sort', sortKeys, Number(el.dataset.index));
      render();
    },
  });

  $('db-overframe').addEventListener('change', e => {
    setThumbnailOverframe(e.target.checked);
    $('deck-overframe').checked = e.target.checked;
    render();
    preview.refresh(findCard);
  });
  $('db-filter-name').addEventListener('input', e => {
    filter.name = e.target.value.trim().toLowerCase();
    render();
  });
  for (let i = 1; i <= 3; i++) {
    $(`sort-col-${i}`).addEventListener('change', () => {
      readSortKeys('sort', sortKeys);
      render();
    });
  }

  for (const id of ['db-list-body', 'db-gallery']) {
    $(id).addEventListener('dblclick', onDoubleClick);
    $(id).addEventListener('mouseover', onHover);
  }
  closeOnBackdrop('db-panel', closeCardPanel);

  // 描画素材の読み込み・テーマ変更・カード保存を反映
  on('assets-ready', () => { render(); preview.refresh(findCard); });
  on('themes-changed', render);
  on('card-saved', ({ card }) => {
    const i = cards.findIndex(c => c.id === card.id);
    if (i >= 0) cards[i] = { ...cards[i], ...card };
    else cards.unshift(card);
    render();
  });
}
