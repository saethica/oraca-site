/* =====================================================================
   デッキシミュレート・デッキ分析
   ---------------------------------------------------------------------
   どちらも「枚数分に展開したカードの配列」を受け取って表示するだけで、DB は触らない。
   ===================================================================== */
import { UI } from '../config.js';
import { $, escapeHtml, registerActions, showToast, showOverlay, hideOverlay, isOverlayOpen, closeOnBackdrop } from './dom.js';
import { CARD_CLASS, CARD_CLASSES, isMonsterClass } from './card-model.js';
import { getClassLabel, getThemeName } from './master.js';
import { parseInteger } from './sanitize.js';
import { renderCardThumbnail } from './list-utils.js';


/* =====================================================================
   デッキシミュレート
   ---------------------------------------------------------------------
   神獣モンスターはランダムドローの対象外。右側に最初から表向きで並べる。
   ===================================================================== */
const SIM_INITIAL_DRAW    = 5;     // 最初に引く枚数
const SIM_OPEN_DELAY_MS   = 500;   // パネル表示 → デッキを並べるまでの間
const SIM_BACK_STAGGER_MS = 25;    // 裏向きカード1枚ごとの表示遅延
const SIM_BACK_ANIM_MS    = 300;   // 裏向きカードの出現アニメーション時間

const sim = {
  deck: [],        // ドロー対象（神獣を除く）
  remaining: [],   // ドロー後の山札の残り
  timers: [],
};

function clearSimTimers() {
  sim.timers.forEach(clearTimeout);
  sim.timers = [];
}

/** デッキが並び終わるまでの時間（最後の1枚のアニメーション完了まで） */
const lineupMs = count => count * SIM_BACK_STAGGER_MS + SIM_BACK_ANIM_MS;

export function openSimulator(deckName, cards) {
  if (cards.length === 0) {
    showToast('デッキにカードがありません', true);
    return;
  }
  sim.deck      = cards.filter(c => c.cardClass !== CARD_CLASS.ULTRA);
  sim.remaining = [];
  const ultra   = cards.filter(c => c.cardClass === CARD_CLASS.ULTRA);

  $('sim-deck-name').textContent =
    `${deckName}（${sim.deck.length}枚 + ${getClassLabel(CARD_CLASS.ULTRA)}${ultra.length}枚）`;
  $('sim-anima-title').textContent = getClassLabel(CARD_CLASS.ULTRA);
  $('sim-draw-count').value = String(SIM_INITIAL_DRAW);
  $('sim-deck-row').replaceChildren();
  $('sim-hand').replaceChildren();
  $('sim-anima-pane').hidden = ultra.length === 0;
  renderFaceUpCards($('sim-anima'), ultra);

  showOverlay('sim-panel');

  // 表示の少し後にデッキがずらっと並び、並び終わったら最初の手札を引く
  clearSimTimers();
  sim.timers.push(setTimeout(() => {
    renderDeckRow(sim.deck.length);
    sim.timers.push(setTimeout(() => draw(SIM_INITIAL_DRAW), lineupMs(sim.deck.length)));
  }, SIM_OPEN_DELAY_MS));
}

function closeSimulator() {
  clearSimTimers();
  hideOverlay('sim-panel');
}

/** 伏せたデッキを並べる */
function renderDeckRow(count) {
  const row = $('sim-deck-row');
  row.replaceChildren(...Array.from({ length: count }, (_, i) => {
    const back = document.createElement('div');
    back.className = 'sim-card-back';
    back.style.animationDelay = `${i * SIM_BACK_STAGGER_MS}ms`;
    return back;
  }));
}

/** 引き直す（手札はデッキに戻してから、指定枚数を引く） */
function redraw() {
  const n = parseInteger($('sim-draw-count').value);
  if (!Number.isInteger(n) || n < 1) {
    showToast('枚数は1以上の整数で指定してください', true);
    return;
  }
  if (n > sim.deck.length) {
    showToast(`デッキは${sim.deck.length}枚（${getClassLabel(CARD_CLASS.ULTRA)}を除く）です。それ以下の枚数を指定してください`, true);
    return;
  }
  clearSimTimers();
  sim.remaining = [];
  $('sim-hand').replaceChildren();
  renderDeckRow(sim.deck.length);
  sim.timers.push(setTimeout(() => draw(n), lineupMs(sim.deck.length)));
}

/** シャッフルして先頭 n 枚を引く */
function draw(n) {
  const count = Math.min(n, sim.deck.length);
  const shuffled = [...sim.deck];
  // Fisher–Yates シャッフル（偏りのない並べ替え）
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  sim.remaining = shuffled.slice(count);
  renderDeckRow(sim.remaining.length);
  renderFaceUpCards($('sim-hand'), shuffled.slice(0, count));
}

/** 山札から1枚追加で引く */
function drawOne() {
  if (sim.remaining.length === 0) {
    showToast('山札が残っていません', true);
    return;
  }
  const card = sim.remaining.shift();
  $('sim-deck-row').lastElementChild?.remove();   // 山札の端から1枚抜く
  appendFaceUpCard($('sim-hand'), card, 0);
}

function renderFaceUpCards(wrap, cards) {
  wrap.replaceChildren();
  cards.forEach((card, i) => appendFaceUpCard(wrap, card, i));
}

/** 裏面から表面へめくれる演出つきでカードを置く */
function appendFaceUpCard(wrap, card, index) {
  const width  = UI.simHandCardWidth;
  const height = Math.round(width * 88 / 63);

  const flip = document.createElement('div');
  flip.className = 'sim-flip';
  flip.style.width  = `${width}px`;
  flip.style.height = `${height}px`;

  const inner = document.createElement('div');
  inner.className = 'sim-flip-inner';
  inner.style.animationDelay = `${index * 90}ms`;

  const back = document.createElement('div');
  back.className = 'sim-flip-face sim-flip-back';

  const front = document.createElement('div');
  front.className = 'sim-flip-face sim-flip-front';

  const canvas = document.createElement('canvas');
  canvas.className = 'sim-hand-card';
  front.appendChild(canvas);

  inner.append(back, front);
  flip.appendChild(inner);
  wrap.appendChild(flip);

  renderCardThumbnail(canvas, card, width);
}


/* =====================================================================
   デッキ分析
   ===================================================================== */
let analysis = { tab: 'cost', cards: [] };

export function openAnalysis(deckName, cards) {
  if (cards.length === 0) {
    showToast('デッキにカードがありません', true);
    return;
  }
  analysis = { tab: 'cost', cards };
  $('analysis-deck-name').textContent = `${deckName}（${cards.length}枚）`;
  syncAnalysisTabs();
  showOverlay('analysis-panel');
  renderAnalysis();
}

function closeAnalysis() {
  hideOverlay('analysis-panel');
}

function syncAnalysisTabs() {
  document.querySelectorAll('#analysis-tabs .analysis-tab').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === analysis.tab));
}

function renderAnalysis() {
  const body = $('analysis-body');
  const cards = analysis.cards;

  switch (analysis.tab) {
    case 'cost': {
      const maxCost = Math.max(0, ...cards.map(c => c.cost ?? 0));
      const buckets = Array.from({ length: maxCost + 1 }, (_, cost) => ({
        label: String(cost),
        count: cards.filter(c => (c.cost ?? 0) === cost).length,
      }));
      body.innerHTML = columnChartHtml(buckets, 'コスト');
      break;
    }
    case 'power': {
      const monsters = cards.filter(c => isMonsterClass(c.cardClass));
      if (monsters.length === 0) {
        body.innerHTML = '<div class="deck-loading">モンスターがいません</div>';
        break;
      }
      // パワーは値が飛び飛びになりやすいので、実在する値ごとに集計する
      const counts = new Map();
      monsters.forEach(c => counts.set(c.power ?? 0, (counts.get(c.power ?? 0) ?? 0) + 1));
      const buckets = [...counts.keys()].sort((a, b) => a - b)
        .map(power => ({ label: String(power), count: counts.get(power) }));
      body.innerHTML = columnChartHtml(buckets, 'パワー');
      break;
    }
    case 'type': {
      const rows = CARD_CLASSES
        .map(cls => ({ cls, count: cards.filter(c => c.cardClass === cls).length }))
        .filter(r => r.count > 0);
      const pct = n => Math.round((n / cards.length) * 100);
      body.innerHTML = `
        <div class="ratio-wrap">
          <div class="ratio-bar">
            ${rows.map((r, i) => `<div class="ratio-seg v2-ratio-cls-${r.cls}" style="flex:${r.count}; animation-delay:${i * 120}ms"></div>`).join('')}
          </div>
          <div class="ratio-legend">
            ${rows.map((r, i) => `
              <div class="ratio-legend-row" style="animation-delay:${250 + i * 90}ms">
                <span class="ratio-swatch v2-ratio-cls-${r.cls}"></span>
                <span class="ratio-label">${escapeHtml(getClassLabel(r.cls))}</span>
                <span class="ratio-value">${r.count}枚（${pct(r.count)}%）</span>
              </div>`).join('')}
          </div>
        </div>`;
      break;
    }
    case 'theme': {
      const counts = new Map();
      cards.forEach(c => {
        const theme = getThemeName(c.themeId) || '（テーマなし）';
        counts.set(theme, (counts.get(theme) ?? 0) + 1);
      });
      const rows = [...counts].sort((a, b) => b[1] - a[1]);
      const max = rows[0][1];
      body.innerHTML = `
        <div class="theme-list">
          ${rows.map(([theme, count], i) => `
            <div class="theme-row" style="animation-delay:${i * 55}ms">
              <span class="theme-name" title="${escapeHtml(theme)}">${escapeHtml(theme)}</span>
              <div class="theme-bar-track">
                <div class="theme-bar" style="width:${(count / max) * 100}%; animation-delay:${i * 55 + 80}ms"></div>
              </div>
              <span class="theme-count" style="animation-delay:${i * 55 + 320}ms">${count}枚</span>
            </div>`).join('')}
        </div>`;
      break;
    }
  }
}

/** 縦棒グラフ（コスト分布・パワー分布） */
function columnChartHtml(buckets, axisLabel) {
  const max = Math.max(1, ...buckets.map(b => b.count));
  return `
    <div class="col-chart">
      <div class="col-chart-plot">
        ${buckets.map((b, i) => `
          <div class="col-chart-col" title="${escapeHtml(`${axisLabel} ${b.label}: ${b.count}枚`)}">
            <div class="col-chart-track">
              <div class="col-chart-bar" style="height:${(b.count / max) * 100}%; animation-delay:${i * 45}ms">
                ${b.count > 0 ? `<span class="col-chart-count" style="animation-delay:${i * 45 + 280}ms">${b.count}</span>` : ''}
              </div>
            </div>
            <span class="col-chart-label">${escapeHtml(b.label)}</span>
          </div>`).join('')}
      </div>
      <div class="col-chart-axis">${escapeHtml(axisLabel)} →</div>
    </div>`;
}


/* =====================================================================
   初期化
   ===================================================================== */

export function initDeckTools() {
  registerActions({
    'sim-close':      () => closeSimulator(),
    'sim-redraw':     () => redraw(),
    'sim-draw-one':   () => drawOne(),
    'analysis-close': () => closeAnalysis(),
    'analysis-tab':   el => {
      analysis.tab = ['cost', 'power', 'type', 'theme'].includes(el.dataset.tab) ? el.dataset.tab : 'cost';
      syncAnalysisTabs();
      renderAnalysis();
    },
  });

  const countInput = $('sim-draw-count');
  countInput.addEventListener('input', () => { countInput.value = countInput.value.replace(/[^0-9]/g, ''); });
  countInput.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) redraw(); });

  closeOnBackdrop('sim-panel', closeSimulator);
  closeOnBackdrop('analysis-panel', closeAnalysis);
}

/** Esc キーで閉じる順番の判定用 */
export function closeTopToolOverlay() {
  if (isOverlayOpen('analysis-panel')) { closeAnalysis(); return true; }
  if (isOverlayOpen('sim-panel'))      { closeSimulator(); return true; }
  return false;
}
