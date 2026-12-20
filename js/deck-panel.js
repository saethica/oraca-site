/* =====================================================================
   デッキ一覧パネル・「デッキへ追加」ダイアログ
   ---------------------------------------------------------------------
   - デッキの切り替え・名前変更・複製・削除
   - デッキ内カードの絞り込み・ソート・一覧 / ギャラリー表示
   - 枚数の増減・除外は即時送信せず保留し、パネルを閉じる / デッキを切り替える
     タイミングで1回の RPC（1トランザクション）にまとめて送る
   - シミュレート・分析・PNG 出力
   他ユーザーのデッキ（管理者の閲覧）は閲覧のみ（複製して自分のデッキにはできる）。
   ===================================================================== */
import { LIMITS, UI } from '../config.js';
import {
  $, escapeHtml, registerActions, showToast, showOverlay, hideOverlay, isOverlayOpen, closeOnBackdrop,
} from './dom.js';
import { on } from './events.js';
import { isMine } from './supabase-client.js';
import { CARD_CLASSES } from './card-model.js';
import { getClassLabel } from './master.js';
import { normalizeText, isUuid } from './sanitize.js';
import { validateDeckName } from './validation.js';
import {
  fetchDecks, fetchOwnDecks, fetchDeckCards, addCardToDeck, applyDeckChanges,
  renameDeck, duplicateDeck, deleteDeck,
} from './repository.js';
import { loadCardImage, getLoadedImage } from './image-store.js';
import {
  createSortKeys, initSortControls, readSortKeys, toggleSortDir, sortCards,
  CARD_COLUMNS, headerCellsHtml, dataCellsHtml, makeTableResizable,
  renderCardThumbnail, attachTilt, createHoverPreview,
  isThumbnailOverframe, setThumbnailOverframe,
} from './list-utils.js';
import { openCardInEditor, confirmDiscard } from './editor.js';
import { exportCardsAsPng, safeFileName } from './sheet.js';
import { openSimulator, openAnalysis } from './deck-tools.js';

const VIEW_STORAGE_KEY  = 'oraka-v2-deck-view';
const WIDTH_STORAGE_KEY = 'oraka-v2-col-widths-deck';

/** @type {{ id: string, name: string, seq: number|null, userId: string }[]} */
let decks = [];
/** デッキID → デッキ内カード（開いたデッキだけ読み込む） @type {Map<string, { cardId: string, counts: number, card: object|null }[]>} */
const itemsByDeck = new Map();
let selectedDeckId = null;

// 保留中の変更（パネルを閉じる / デッキ切り替え時にまとめて送信）
const pendingRemovals = new Set();   // cardId
const pendingCounts   = new Map();   // cardId → 枚数

const filter   = { name: '', cardClass: 'all' };
const sortKeys = createSortKeys('name', 'asc');
let view = 'table';
try { view = localStorage.getItem(VIEW_STORAGE_KEY) === 'gallery' ? 'gallery' : 'table'; } catch { /* 無視 */ }

const preview = createHoverPreview('deck-preview-canvas', 'deck-preview-hint', UI.previewWidth);
let loadToken = 0;   // 古い読み込み結果で上書きしないための通し番号

const selectedDeck = () => decks.find(d => d.id === selectedDeckId) ?? null;
const selectedItems = () => itemsByDeck.get(selectedDeckId) ?? [];
const findItemCard = cardId => selectedItems().find(i => i.cardId === cardId)?.card ?? null;

/**
 * 表示用のデッキ名。同名デッキを見分けるため末尾に連番を付ける（例: デーモン#0001）
 */
export function deckLabel(deck) {
  if (!deck) return '';
  const no = deck.seq != null ? `#${String(deck.seq).padStart(4, '0')}` : '';
  return `${deck.name}${no}`;
}


/* =====================================================================
   開く・閉じる・読み込み
   ===================================================================== */

export async function openDeckPanel() {
  showOverlay('deck-panel');
  preview.hide();
  pendingRemovals.clear();
  pendingCounts.clear();
  itemsByDeck.clear();   // 開くたびに最新を読み直す

  filter.name = '';
  filter.cardClass = 'all';
  $('deck-filter-name').value = '';
  syncClassFilterButtons();
  initSortControls('deck-sort', sortKeys);
  $('deck-overframe').checked = isThumbnailOverframe();

  await reloadDecks();
}

/**
 * パネルを閉じる（保留中の変更を先に保存する）
 * @returns {Promise<boolean>} 保存に失敗した場合は閉じずに false
 */
export async function closeDeckPanel() {
  const ok = await flushPendingChanges();
  if (!ok) return false;
  hideOverlay('deck-panel');
  return true;
}

async function reloadDecks() {
  const token = ++loadToken;
  setBody('<div class="deck-loading">読み込み中...</div>');
  try {
    const list = await fetchDecks();
    if (token !== loadToken) return;
    decks = list;
    // 選択中のデッキが無くなっていたら、自分のデッキの先頭（無ければ先頭）を選ぶ
    if (!decks.some(d => d.id === selectedDeckId)) {
      selectedDeckId = (decks.find(d => isMine(d.userId)) ?? decks[0])?.id ?? null;
    }
    renderSelector();
    await render();
  } catch (e) {
    if (token === loadToken) setBody(`<div class="deck-loading v2-error-text">取得に失敗しました：${escapeHtml(e.message)}</div>`);
  }
}

/** デッキ内カードを読み込む（読み込み済みなら何もしない） */
async function ensureDeckItems(deckId) {
  if (!deckId || itemsByDeck.has(deckId)) return;
  const rows = await fetchDeckCards([deckId]);
  itemsByDeck.set(deckId, rows.map(r => ({ cardId: r.cardId, counts: r.counts, card: r.card })));
}

/**
 * 保留中の除外・枚数変更を1回の RPC でまとめて保存する
 * @returns {Promise<boolean>} 失敗したら false（最新の状態を読み直す）
 */
async function flushPendingChanges() {
  if (pendingRemovals.size === 0 && pendingCounts.size === 0) return true;
  const deckId = selectedDeckId;
  const removals = [...pendingRemovals];
  const updates = [...pendingCounts]
    .filter(([cardId]) => !pendingRemovals.has(cardId))   // 除外するカードの枚数変更は送らない
    .map(([cardId, counts]) => ({ card_id: cardId, counts }));
  pendingRemovals.clear();
  pendingCounts.clear();
  if (!deckId) return true;

  try {
    await applyDeckChanges(deckId, removals, updates);
    showToast('デッキの変更を保存しました');
    return true;
  } catch (e) {
    showToast(`デッキの保存に失敗しました：${e.message}（最新の状態に戻します）`, true);
    itemsByDeck.delete(deckId);
    await reloadDecks();
    return false;
  }
}


/* =====================================================================
   描画
   ===================================================================== */

function setBody(html) {
  $('deck-panel-body').innerHTML = html;
}

function renderSelector() {
  const select = $('deck-selector');
  select.innerHTML = decks.length === 0
    ? '<option value="">（デッキなし）</option>'
    : decks.map(d => `<option value="${escapeHtml(d.id)}">${escapeHtml(deckLabel(d))}${isMine(d.userId) ? '' : '（他ユーザー）'}</option>`).join('');
  select.value = selectedDeckId ?? '';

  // 他ユーザーのデッキは名前変更できない（複製は可）
  const deck = selectedDeck();
  $('btn-deck-rename').disabled = !deck || !isMine(deck.userId);
  $('btn-deck-duplicate').disabled = !deck;
}

function syncClassFilterButtons() {
  document.querySelectorAll('#deck-class-filter .db-filter-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.class === String(filter.cardClass)));
}

function syncViewButtons() {
  document.querySelectorAll('#deck-view-toggle .db-filter-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.view === view));
}

async function render() {
  if (!isOverlayOpen('deck-panel')) return;
  syncViewButtons();

  const deck = selectedDeck();
  if (!deck) {
    setBody(decks.length === 0
      ? '<div class="deck-loading">デッキがまだありません。<br>カード一覧の「デッキへ」から作成できます。</div>'
      : '<div class="deck-loading">デッキを選択してください</div>');
    return;
  }

  if (!itemsByDeck.has(deck.id)) {
    setBody('<div class="deck-loading">読み込み中...</div>');
    const token = loadToken;
    try {
      await ensureDeckItems(deck.id);
    } catch (e) {
      setBody(`<div class="deck-loading v2-error-text">取得に失敗しました：${escapeHtml(e.message)}</div>`);
      return;
    }
    if (token !== loadToken || selectedDeckId !== deck.id) return;
  }

  const editable = isMine(deck.userId);
  const items = selectedItems().filter(i => i.card);
  const visible = items.filter(({ card }) => {
    if (filter.cardClass !== 'all' && card.cardClass !== filter.cardClass) return false;
    if (filter.name && !card.name.toLowerCase().includes(filter.name)) return false;
    return true;
  });
  const sorted = sortCards(visible, sortKeys, i => i.card);

  const total = items.reduce((s, i) => s + i.counts, 0);
  const shown = sorted.reduce((s, i) => s + i.counts, 0);
  const countLabel = shown < total ? `${shown} / ${total}枚` : `${total}枚`;

  const header = `
    <div class="deck-section-header">
      <button type="button" class="btn-deck-sim" data-action="deck-sim">シミュレート</button>
      <button type="button" class="btn-deck-sim btn-deck-analysis" data-action="deck-analysis">分析</button>
      ${editable ? '' : '<span class="v2-readonly-note">他ユーザーのデッキ（閲覧のみ）</span>'}
      <span class="deck-count">${escapeHtml(countLabel)}</span>
      <button type="button" id="btn-deck-export" class="btn-deck-export" data-action="deck-export">PNG出力</button>
      ${editable ? '<button type="button" class="btn-deck-delete" data-action="deck-delete">デッキ削除</button>' : ''}
    </div>`;

  if (sorted.length === 0) {
    setBody(`${header}<div class="deck-loading">該当するカードがありません</div>`);
    return;
  }

  if (view === 'gallery') {
    setBody(`${header}<div id="deck-gallery" class="db-gallery deck-gallery"></div>`);
    renderGallery(sorted, editable);
    return;
  }

  const stepper = (cardId, counts) => `
    <div class="copies-stepper">
      <button type="button" class="copies-step-btn" data-action="deck-count" data-card-id="${escapeHtml(cardId)}" data-delta="-1"
              ${counts <= 1 ? 'disabled' : ''} aria-label="1枚減らす">−</button>
      <span class="copies-value">${counts}</span>
      <button type="button" class="copies-step-btn" data-action="deck-count" data-card-id="${escapeHtml(cardId)}" data-delta="1"
              ${counts >= LIMITS.deckCopies ? 'disabled' : ''} aria-label="1枚増やす">＋</button>
    </div>`;

  setBody(`${header}
    <table class="db-table" id="deck-table">
      <thead><tr>
        ${headerCellsHtml(CARD_COLUMNS)}
        <th class="db-th" style="width:92px">枚数</th>
        ${editable ? '<th class="db-th" style="width:60px">操作</th>' : ''}
      </tr></thead>
      <tbody id="deck-table-body">
        ${sorted.map(({ cardId, counts, card }, i) => `
          <tr class="db-row" data-card-id="${escapeHtml(cardId)}" title="ダブルクリックで編集"
              style="animation-delay:${Math.min(i, 15) * 22}ms">
            ${dataCellsHtml(CARD_COLUMNS, card)}
            <td class="db-td">${editable ? stepper(cardId, counts) : `<span class="copies-value">${counts}</span>`}</td>
            ${editable ? `<td class="db-td db-td-op">
              <button type="button" class="btn-db-delete" data-action="deck-remove" data-card-id="${escapeHtml(cardId)}">除外</button>
            </td>` : ''}
          </tr>`).join('')}
      </tbody>
    </table>`);

  makeTableResizable($('deck-table'), `${WIDTH_STORAGE_KEY}-${editable ? 'edit' : 'view'}`);
}

function renderGallery(items, editable) {
  const wrap = $('deck-gallery');
  const width = UI.galleryCardWidth;
  items.forEach(({ cardId, counts, card }, idx) => {
    const item = document.createElement('div');
    item.className = 'gallery-card';
    item.dataset.cardId = cardId;
    item.title = 'ダブルクリックで編集';
    item.style.animationDelay = `${Math.min(idx, 20) * 25}ms`;

    const canvas = document.createElement('canvas');
    item.appendChild(canvas);

    if (counts > 1) {
      const badge = document.createElement('span');
      badge.className = 'copies-badge';
      badge.textContent = `×${counts}`;
      item.appendChild(badge);
    }
    if (editable) {
      const bar = document.createElement('div');
      bar.className = 'gallery-actions';
      bar.innerHTML = `<button type="button" class="btn-db-delete" data-action="deck-remove" data-card-id="${escapeHtml(cardId)}">除外</button>`;
      item.appendChild(bar);
    }
    wrap.appendChild(item);

    renderCardThumbnail(canvas, card, width);
    attachTilt(item, canvas);
  });
}


/* =====================================================================
   デッキ内カードの操作（保留）
   ===================================================================== */

function changeCounts(el) {
  const deck = selectedDeck();
  if (!deck || !isMine(deck.userId)) return;
  const item = selectedItems().find(i => i.cardId === el.dataset.cardId);
  if (!item) return;
  const next = Math.min(LIMITS.deckCopies, Math.max(1, item.counts + Number(el.dataset.delta)));
  if (next === item.counts) return;
  item.counts = next;
  pendingCounts.set(item.cardId, next);
  render();
}

function removeFromDeck(el) {
  const deck = selectedDeck();
  if (!deck || !isMine(deck.userId)) return;
  const cardId = el.dataset.cardId;
  const items = selectedItems();
  const idx = items.findIndex(i => i.cardId === cardId);
  if (idx === -1) return;
  items.splice(idx, 1);
  pendingCounts.delete(cardId);
  pendingRemovals.add(cardId);
  preview.hide();
  render();
}


/* =====================================================================
   デッキの操作
   ===================================================================== */

async function onSelectorChange() {
  const select = $('deck-selector');
  const nextId = select.value || null;
  // 切り替える前に、いまのデッキの保留分を保存する
  const ok = await flushPendingChanges();
  if (!ok) return;   // 失敗時は読み直し済み（セレクタも元に戻っている）
  selectedDeckId = decks.some(d => d.id === nextId) ? nextId : null;
  preview.hide();
  renderSelector();
  render();
}

/** デッキ名の入力を受け取り、正規化・検証する（キャンセル・不正なら null） */
function promptDeckName(message, initial) {
  const input = prompt(message, initial);
  if (input === null) return null;
  const name = normalizeText(input);
  const error = validateDeckName(name);
  if (error) {
    showToast(error, true);
    return null;
  }
  return name;
}

async function onRename() {
  const deck = selectedDeck();
  if (!deck || !isMine(deck.userId)) return;
  const name = promptDeckName('新しいデッキ名を入力してください', deck.name);
  if (!name || name === deck.name) return;
  try {
    await renameDeck(deck.id, name);
    deck.name = name;
    renderSelector();
    showToast(`デッキ名を「${name}」に変更しました`);
  } catch (e) {
    showToast(`変更に失敗しました：${e.message}`, true);
  }
}

async function onDuplicate() {
  const deck = selectedDeck();
  if (!deck) return;
  // 保留中の変更を保存してから、いま見えている内容で複製する
  if (!(await flushPendingChanges())) return;
  const name = promptDeckName('複製後のデッキ名を入力してください', `${deck.name}のコピー`);
  if (!name) return;
  try {
    const newId = await duplicateDeck(deck.id, name);
    if (isUuid(newId)) selectedDeckId = newId;   // 複製先を選んだ状態で開き直す
    showToast(`デッキ「${name}」を作成しました`);
    await reloadDecks();
  } catch (e) {
    showToast(`複製に失敗しました：${e.message}`, true);
  }
}

async function onDelete() {
  const deck = selectedDeck();
  if (!deck || !isMine(deck.userId)) return;
  const label = deckLabel(deck);
  if (!confirm(`デッキ「${label}」を削除しますか？\nカード本体は削除されません。`)) return;
  try {
    await deleteDeck(deck.id);
    // デッキごと消えたので、このデッキへの保留分は破棄する
    pendingRemovals.clear();
    pendingCounts.clear();
    itemsByDeck.delete(deck.id);
    selectedDeckId = null;
    showToast(`デッキ「${label}」を削除しました`);
    await reloadDecks();
  } catch (e) {
    showToast(`削除に失敗しました：${e.message}`, true);
  }
}

/** 枚数分に展開したカード（シミュレート・分析・PNG 出力用） */
function expandedDeckCards() {
  return selectedItems().flatMap(({ card, counts }) => (card ? Array(counts).fill(card) : []));
}

async function onExport(el) {
  const deck = selectedDeck();
  const cards = expandedDeckCards();
  if (!deck || cards.length === 0) {
    showToast('デッキにカードがありません', true);
    return;
  }
  el.disabled = true;
  el.textContent = '出力中...';
  try {
    // 画像をすべて読み込んでから描画する
    const paths = [...new Set(cards.map(c => c.imagePath).filter(Boolean))];
    await Promise.all(paths.map(loadCardImage));
    // デッキの PNG 出力は通常の枠で描く（オーバーフレームは印刷モードでカードごとに選ぶ）
    const items = cards.map(c => ({ card: { ...c, image: getLoadedImage(c.imagePath) }, overframe: false }));
    await exportCardsAsPng(items, `oraka-v2-deck-${safeFileName(deck.name)}`);
  } catch (e) {
    showToast(`PNG 出力に失敗しました：${e.message}`, true);
  } finally {
    el.disabled = false;
    el.textContent = 'PNG出力';
  }
}

/** ダブルクリックでエディタに読み込む（ステッパー・ボタン上では反応しない） */
async function onDoubleClick(e) {
  if (e.target.closest('button, select, input')) return;
  const card = findItemCard(e.target.closest('[data-card-id]')?.dataset.cardId);
  if (!card || !confirmDiscard()) return;
  if (!(await closeDeckPanel())) return;   // 保留分の保存に失敗したらパネルに留まる
  openCardInEditor(card, { skipConfirm: true });
}

function onHover(e) {
  const card = findItemCard(e.target.closest('[data-card-id]')?.dataset.cardId);
  if (card) preview.show(card);
}


/* =====================================================================
   「デッキへ追加」ダイアログ
   ===================================================================== */

let pendingAdd = null;   // { card, counts }

export async function openAddToDeckDialog(card, counts) {
  pendingAdd = { card, counts };
  showOverlay('deck-dialog');
  $('deck-new-name').value = '';
  $('deck-dialog-copies').textContent = `「${card.name}」を${counts}枚追加`;

  const select = $('deck-select');
  select.innerHTML = '<option value="">読み込み中...</option>';
  select.disabled = true;
  try {
    const own = await fetchOwnDecks();
    select.innerHTML = '<option value="">-- 既存のデッキを選択 --</option>' +
      own.map(d => `<option value="${escapeHtml(d.id)}">${escapeHtml(deckLabel(d))}</option>`).join('');
  } catch (e) {
    select.innerHTML = '<option value="">取得に失敗しました</option>';
    showToast(`デッキ一覧の取得に失敗しました：${e.message}`, true);
  } finally {
    select.disabled = false;
  }
}

function closeAddToDeckDialog() {
  hideOverlay('deck-dialog');
  pendingAdd = null;
}

async function submitAddToDeck(btn) {
  if (!pendingAdd) return;
  const newName = normalizeText($('deck-new-name').value);
  const select  = $('deck-select');
  const deckId  = select.value;

  if (!newName && !deckId) {
    showToast('デッキを選択するか、新しいデッキ名を入力してください', true);
    return;
  }
  if (newName) {
    const error = validateDeckName(newName);
    if (error) { showToast(error, true); return; }
  } else if (!isUuid(deckId)) {
    return;
  }

  const { card, counts } = pendingAdd;
  const deckName = newName || select.selectedOptions[0]?.textContent || '';
  btn.disabled = true;
  try {
    const targetId = await addCardToDeck({ deckId, newDeckName: newName, cardId: card.id, counts });
    itemsByDeck.delete(targetId);   // 次に開いたとき読み直す
    closeAddToDeckDialog();
    showToast(`デッキ「${deckName}」に「${card.name}」を追加しました`);
  } catch (e) {
    showToast(`追加に失敗しました：${e.message}`, true);
  } finally {
    btn.disabled = false;
  }
}


/* =====================================================================
   初期化
   ===================================================================== */

export function initDeckPanel() {
  $('deck-class-filter').innerHTML =
    '<button type="button" class="db-filter-btn" data-action="deck-filter-class" data-class="all">全て</button>' +
    CARD_CLASSES.map(cls =>
      `<button type="button" class="db-filter-btn" data-action="deck-filter-class" data-class="${cls}">${escapeHtml(getClassLabel(cls))}</button>`
    ).join('');
  $('deck-new-name').maxLength = LIMITS.deckName.maxLength;

  registerActions({
    'deck-panel-close':   () => closeDeckPanel(),
    'deck-rename':        () => onRename(),
    'deck-duplicate':     () => onDuplicate(),
    'deck-delete':        () => onDelete(),
    'deck-export':        el => onExport(el),
    'deck-count':         changeCounts,
    'deck-remove':        removeFromDeck,
    'deck-sim':           () => openSimulator(deckLabel(selectedDeck()), expandedDeckCards()),
    'deck-analysis':      () => openAnalysis(deckLabel(selectedDeck()), expandedDeckCards()),
    'deck-filter-class':  el => {
      filter.cardClass = el.dataset.class === 'all' ? 'all' : Number(el.dataset.class);
      syncClassFilterButtons();
      render();
    },
    'deck-view': el => {
      view = el.dataset.view === 'gallery' ? 'gallery' : 'table';
      try { localStorage.setItem(VIEW_STORAGE_KEY, view); } catch { /* 無視 */ }
      render();
    },
    'deck-sort-dir': el => {
      toggleSortDir('deck-sort', sortKeys, Number(el.dataset.index));
      render();
    },
    'deck-dialog-submit': btn => submitAddToDeck(btn),
    'deck-dialog-close':  () => closeAddToDeckDialog(),
  });

  $('deck-overframe').addEventListener('change', e => {
    setThumbnailOverframe(e.target.checked);
    $('db-overframe').checked = e.target.checked;
    render();
    preview.refresh(findItemCard);
  });
  $('deck-selector').addEventListener('change', onSelectorChange);
  $('deck-filter-name').addEventListener('input', e => {
    filter.name = e.target.value.trim().toLowerCase();
    render();
  });
  for (let i = 1; i <= 3; i++) {
    $(`deck-sort-col-${i}`).addEventListener('change', () => {
      readSortKeys('deck-sort', sortKeys);
      render();
    });
  }
  $('deck-new-name').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      submitAddToDeck($('btn-deck-dialog-submit'));
    }
  });

  const body = $('deck-panel-body');
  body.addEventListener('dblclick', onDoubleClick);
  body.addEventListener('mouseover', onHover);
  closeOnBackdrop('deck-panel', closeDeckPanel);
  closeOnBackdrop('deck-dialog', closeAddToDeckDialog);

  on('assets-ready', () => { render(); preview.refresh(findItemCard); });
  on('themes-changed', render);
  // カードが更新・削除されたら、読み込み済みのデッキ内容を次回読み直す
  on('card-saved', () => itemsByDeck.clear());
  on('card-deleted', () => itemsByDeck.clear());
}

/** Esc キーで閉じる順番の判定用 */
export function closeTopDeckOverlay() {
  if (isOverlayOpen('deck-dialog')) { closeAddToDeckDialog(); return true; }
  if (isOverlayOpen('deck-panel'))  { closeDeckPanel(); return true; }
  return false;
}
