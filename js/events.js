/* =====================================================================
   モジュール間の通知（イベントバス）
   ---------------------------------------------------------------------
   モジュール同士が直接呼び合うと依存が絡まるため、
   「何が起きたか」だけをここに通知し、関心のあるモジュールが購読する。

   イベント一覧:
     'card-saved'     detail: { card }   カードが登録・更新された
     'card-deleted'   detail: { id }     カードが削除された
     'themes-changed' detail: {}         テーマ一覧が変わった
     'assets-ready'   detail: {}         SVG テンプレート・フォントの読み込みが進んだ
                                          （描画済みのカードを描き直す合図）
   ===================================================================== */

const bus = new EventTarget();

export function emit(type, detail = {}) {
  bus.dispatchEvent(new CustomEvent(type, { detail }));
}

export function on(type, handler) {
  const listener = e => handler(e.detail);
  bus.addEventListener(type, listener);
  return () => bus.removeEventListener(type, listener);  // 購読解除関数
}
