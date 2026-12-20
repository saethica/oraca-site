/* =====================================================================
   公開カード一覧（ログイン不要・閲覧のみ）
   ---------------------------------------------------------------------
   全ユーザーのカードをギャラリー表示する。閲覧できる範囲は DB 側の
   RLS（anon への select 許可）が決める。編集・登録はできない。
   ===================================================================== */
import { UI } from '../config.js';
import { $, escapeHtml } from './dom.js';
import { on } from './events.js';
import { loadMaster, loadThemes, getClassLabel, getThemes, getThemeName } from './master.js';
import { CARD_CLASSES } from './card-model.js';
import { loadRenderAssets } from './card-renderer.js';
import { fetchCards } from './repository.js';
import { renderCardThumbnail, attachTilt, setThumbnailOverframe } from './list-utils.js';

let cards = [];
const filter = { name: '', cardClass: 'all', themeId: 'all' };
let sort = 'new';

function visibleCards() {
  const list = cards.filter(c =>
    (filter.cardClass === 'all' || c.cardClass === filter.cardClass) &&
    (filter.themeId === 'all' || String(c.themeId ?? '') === filter.themeId) &&
    (!filter.name || c.name.toLowerCase().includes(filter.name)));
  const by = {
    new:   (a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
    cost:  (a, b) => (a.cost ?? 0) - (b.cost ?? 0),
    power: (a, b) => (b.power ?? -1) - (a.power ?? -1),
    name:  (a, b) => a.name.localeCompare(b.name, 'ja'),
  };
  return list.sort(by[sort] ?? by.new);
}

// 画面に近づいたカードだけイラストを読み込む（全枚数を一度に取ると重い）
let observer = null;
function lazyRender(item, canvas, card) {
  observer ??= new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      observer.unobserve(e.target);
      const { canvas: c, card: cd } = e.target._lazy;
      renderCardThumbnail(c, cd, UI.galleryCardWidth);
    }
  }, { rootMargin: '600px' });
  item._lazy = { canvas, card };
  observer.observe(item);
}

function render() {
  observer?.disconnect();
  observer = null;
  const list = visibleCards();
  $('public-count').textContent = `${list.length}枚`;
  const wrap = $('public-gallery');
  wrap.replaceChildren();
  $('public-message').hidden = list.length > 0;
  if (list.length === 0) $('public-message').textContent = '該当するカードがありません';

  list.forEach((card, idx) => {
    const item = document.createElement('div');
    item.className = 'gallery-card';
    item.title = card.name;
    item.style.animationDelay = `${Math.min(idx, 20) * 25}ms`;
    const canvas = document.createElement('canvas');
    item.appendChild(canvas);
    item.addEventListener('click', () => openModal(card));
    wrap.appendChild(item);
    // 枠だけ先に描き、イラストは画面に近づいてから読み込む
    renderCardThumbnail(canvas, { ...card, imagePath: null }, UI.galleryCardWidth);
    lazyRender(item, canvas, card);
    attachTilt(item, canvas);
  });
}

function openModal(card) {
  const modal = $('public-modal');
  modal.hidden = false;
  renderCardThumbnail($('public-modal-canvas'), card, Math.min(500, innerWidth - 40));
}

function syncClassButtons() {
  document.querySelectorAll('#public-class-filter .db-filter-btn').forEach(btn =>
    btn.classList.toggle('active', btn.dataset.class === String(filter.cardClass)));
}

async function boot() {
  loadRenderAssets();
  try {
    // マスタ・テーマ・カードを並行取得（直列だと往復分だけ遅くなる）
    [, , cards] = await Promise.all([loadMaster(), loadThemes(), fetchCards()]);
  } catch (e) {
    $('public-message').textContent =
      `カードの取得に失敗しました（${e.message ?? e}）。公開用のポリシーが設定済みか確認してください。`;
    return;
  }

  $('public-class-filter').innerHTML =
    '<button type="button" class="db-filter-btn" data-class="all">全て</button>' +
    CARD_CLASSES.map(cls =>
      `<button type="button" class="db-filter-btn" data-class="${cls}">${escapeHtml(getClassLabel(cls))}</button>`
    ).join('');
  syncClassButtons();

  $('public-theme-filter').innerHTML =
    '<option value="all">テーマ: 全て</option>' +
    getThemes().map(t => `<option value="${escapeHtml(String(t.id))}">${escapeHtml(getThemeName(t.id))}</option>`).join('');

  $('public-filter-name').addEventListener('input', e => {
    filter.name = e.target.value.trim().toLowerCase();
    render();
  });
  $('public-class-filter').addEventListener('click', e => {
    const btn = e.target.closest('.db-filter-btn');
    if (!btn) return;
    filter.cardClass = btn.dataset.class === 'all' ? 'all' : Number(btn.dataset.class);
    syncClassButtons();
    render();
  });
  $('public-theme-filter').addEventListener('change', e => { filter.themeId = e.target.value; render(); });
  $('public-sort').addEventListener('change', e => { sort = e.target.value; render(); });
  $('public-overframe').addEventListener('change', e => {
    setThumbnailOverframe(e.target.checked);
    render();
  });
  $('public-modal').addEventListener('click', () => { $('public-modal').hidden = true; });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') $('public-modal').hidden = true;
  });

  // SVG テンプレート・フォントの読み込みが終わったら描き直す
  on('assets-ready', render);
  render();
}

boot();
