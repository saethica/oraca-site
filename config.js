/* =====================================================================
   オラカ作成ツール ver2 ─ 設定ファイル
   ---------------------------------------------------------------------
   ver2 専用の設定です。ver1（リポジトリ直下の config.js）とは完全に独立しており、
   このファイルを変更しても ver1 には一切影響しません。

   ■ 単位
     カード上の「位置・大きさ・フォントサイズ・行送り・字間・縁取り」はすべて mm です。
     原点 (0, 0) はカードの左上。カード全体は 横 63mm × 縦 88mm。

   ■ パス
     SVG・フォントのパスは ver2/index.html から見た相対パスで書きます。

   ■ 反映方法
     保存してブラウザを再読み込みするだけで反映されます（ビルド不要）。
   ===================================================================== */


/* =====================================================================
   1. 接続先（Supabase）
   ===================================================================== */

// anon キーは公開前提のキー（ブラウザに配信される）。
// データの保護は DB 側の RLS（ver2/sql/ver2_setup.sql）で行っている
export const SUPABASE = {
  url:     'https://fhtggayvdgnmxcupxzqn.supabase.co',
  anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZodGdnYXl2ZGdubXhjdXB4enFuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg1MDU5OTUsImV4cCI6MjA5NDA4MTk5NX0.LLR6QRUpym-lb1tSABQixyENzAwmNxU1KD9guuH2X_o',
};

export const TABLES = {
  card:     'r_ver2_card',          // カード
  effects:  'r_ver2_card_effects',  // カード効果（1枚につき最大3つ）
  deck:     'r_ver2_deck',          // デッキ
  deckCard: 'r_ver2_deck_card',     // デッキ内カード
  theme:    'r_ver2_theme',         // テーマ（旧: 種族）
  common:   'm_ver2_common',        // 共通マスタ（エリア・回数・フェーズ等）
};

// 複数テーブルをまとめて更新する RPC（ver2/sql/ver2_setup.sql で作成）
export const RPC = {
  saveCard:         'v2_save_card',
  addCardToDeck:    'v2_add_card_to_deck',
  applyDeckChanges: 'v2_apply_deck_changes',
  duplicateDeck:    'v2_duplicate_deck',
};

// 画像の保存先。ver1 と同じバケットの「<ユーザーID>/ver2/」配下に保存する
export const STORAGE = {
  bucket:       'card_images',
  folder:       'ver2',
  signedUrlSec: 3600,   // 画像表示用の署名付きURLの有効期間（秒）
};

// ログイン画面（未ログイン時・ログアウト時の戻り先）
export const ENTRY_PAGE_URL = 'login.html';

// 管理者のメールアドレス。画面の表示切り替え（管理者バッジ・登録者列）にだけ使う。
// 実際に全ユーザーのデータを閲覧できるかは DB 側の v2_is_admin() が判定する
export const ADMIN_EMAILS = ['oraorashare@gmail.com'];


/* =====================================================================
   2. 入力の上限
   ---------------------------------------------------------------------
   DB 側にも安全のための上限（CHECK 制約）があります。
   ここの値を DB 側の上限より大きくすると、保存時にエラーになります。
     DB 側の上限: カード名30 / テーマ30 / フレーバー120 / 対象60 / 効果文400 / デッキ名50
   ===================================================================== */
export const LIMITS = {
  name:     { maxLength: 14 },    // カード名
  theme:    { maxLength: 23 },    // テーマ名（新規追加時）
  flavor:   { maxLength: 40 },    // フレーバーテキスト
  target:   { maxLength: 30 },    // 効果の対象
  sentence: { maxLength: 120 },   // 効果文（1効果あたり）
  deckName: { maxLength: 30 },    // デッキ名
  cost:     { min: 1, max: 10 },  // コスト（形式化付録のデッキ構築ルール: 上限10）
  power:    { min: 0, max: 9999 },// パワー（100単位。基準パワーは card-model.js の BASELINE_POWER）
  image: {
    maxMB: 20,                                                   // イラストの最大サイズ
    types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], // 受け付ける形式
  },
  copiesPerAdd: 3,   // 一覧からシートへ一度に追加できる枚数
  deckCopies:   3,   // デッキ内の同一カードの最大枚数（DB 側も 3 固定）
};


/* =====================================================================
   3. 印刷シート（A4）
   ===================================================================== */
export const SHEET = {
  dpi:             150,   // 画面プレビューの解像度（カード描画の基準解像度）
  marginMm:        6,     // 用紙外周の余白（mm）
  gapMm:           1.5,   // カード間の隙間（mm）
  exportScale:     2,     // PNG 出力倍率（150dpi × 2 = 300dpi）
  previewMaxWidth: 860,   // 印刷プレビューの最大表示幅（px）
  previewMaxScale: 2.2,   // 印刷プレビューの最大倍率
};


/* =====================================================================
   4. フォント
   ---------------------------------------------------------------------
   テキスト設定の font には、ここのキー名（main など）を指定します。
     family : フォント名（任意の名前でOK。src を省略した場合は端末にあるフォント名）
     src    : フォントファイル（TTF / OTF / WOFF / WOFF2）のパス
   ===================================================================== */
export const FONTS = {
  // サブセット化した WOFF2（元の TTF 1.7MB → 0.5MB。漢字・かな・英数字を収録）
  main: { family: 'OracaV2Main', src: 'fonts/fkKikaiChokoku.woff2' },
  // 例: 端末のフォントを使う場合
  // gothic: { family: 'Noto Sans JP' },
};


/* =====================================================================
   5. カードの見た目（SVG テンプレート）
   ---------------------------------------------------------------------
   SVG に用意したレイアウトをそのまま使い、JS では図形を一切作りません。

   描画順:
     ① 背景レイヤー（backgroundIds の要素だけ）… イラストの下に敷く地色
     ② イラスト（カード全面）
     ③ 前景（背景レイヤーと hideIds を除いた SVG 全体。枠・攻撃方向ボタンなど）
     ④ テキスト

   各項目:
     svg           : SVG ファイル
     backgroundIds : イラストより「下」に描く要素の id（背景レイヤー）
     hideIds       : 描画しない要素の id（例: 文字位置のガイド枠を消したいとき）
                       通常/神獣モンスターの文字枠: 'rect6','rect8','rect9','rect10','rect14',
                                                   'rect12','rect12-8','rect12-2','rect12-1'
                       イベントの文字枠: 'rect6','rect8','rect9','rect10','rect14','rect11'
     directionIds  : 攻撃方向ボタンの id を [左, 中央, 右] の順で
     anchors       : 入力画面の引き出し線が指す位置（mm、縦方向）
   ===================================================================== */

// 攻撃方向ボタンの見た目。ON / OFF それぞれに CSS プロパティを指定する
//   例) OFF を完全に消す: off: { display: 'none' }
export const DIRECTION_STYLE = {
  on:  { opacity: '1' },
  off: { opacity: '0.25' },
};

export const CARD_STYLE = {
  cornerRadius:       0,          // カードの角丸（mm）。0 で角丸なし
  fallbackBackground: '#d9d9d9',  // SVG 読み込み前・失敗時の地色
};

// SVG オーバーレイ（前景）の不透明度。オーバーフレーム OFF のときに効く
//   0.0 = 完全透明 〜 1.0 = 完全不透明。オーバーフレーム ON のときは OVERFRAME_STYLE 側で決まる
export const SVG_ALPHA = 0.6;

// オーバーフレーム（登録画面のチェックボックス・印刷のカードごとのチェックボックスで ON / OFF）
//   ON のときは SVG の図形の塗りを透明にして「輪郭線だけ」を描き、イラストをカード全面に見せる。
//   背景レイヤー（backgroundIds）はそのまま。DB には保存しない
export const OVERFRAME_STYLE = {
  strokeColor:     '#000000',  // 図形の輪郭線の色
  strokeWidth:     0.25,       // 図形の輪郭線の太さ（mm）
  fillOpacity:     0.1,        // 図形の塗りの不透明度（0 = 完全に透明。ほんの少し残す）
  excludeIds:      [],         // オーバーフレームでも通常どおり描く要素の id
  // 文字がイラストに埋もれないよう、オーバーフレームのときだけ文字に付ける縁取り
  textStrokeColor: '#ffffff',  // 縁取りの色
  textStrokeWidth: 0.2,        // 縁取りの太さ（mm）。0 で縁取りなし
};


/* =====================================================================
   6. テキストの配置
   ---------------------------------------------------------------------
   各テキストは「文字枠（x, y, w, h）」の中に描画されます。すべて mm。
     x, y        : 文字枠の左上
     w, h        : 文字枠の幅・高さ
     size        : フォントサイズ
     minSize     : 枠に収まらないとき、ここまで縮小する（省略時は縮小しない）
                   それでも収まらない分は「…」で省略
     lineHeight  : 行送り【複数行（効果・フレーバー）のみ】
     font        : FONTS のキー
     weight      : 'normal' | 'bold'
     style       : 'normal' | 'italic'
     color       : 文字色
     align       : 横位置 'left' | 'center' | 'right'
     valign      : 縦位置 'top' | 'middle' | 'bottom'
     letterSpacing : 字間（負の値で詰める）【1行テキストのみ】
     strokeColor / strokeWidth : 縁取りの色 / 太さ（0 で縁取りなし）
     cells       : 【パワー専用】数字を1桁ずつ置く枠の中心X座標の配列（右詰めで配置）
                   桁数が枠の数を超えたときは通常の文字枠として描画
   初期値は SVG の緑色の枠（文字位置のガイド）に合わせてあります。
   ===================================================================== */

// 全テキスト共通の既定値（各テキストで上書き可能）
export const TEXT_DEFAULTS = {
  font:          'main',
  size:          2.0,
  weight:        'normal',
  style:         'normal',
  color:         '#000000',
  align:         'left',
  valign:        'top',
  letterSpacing: 0,
  strokeColor:   '#ffffff',
  strokeWidth:   0,
};

// 通常モンスター・神獣モンスター共通
const MONSTER_TEXT = {
  // コスト（左上の丸。2桁でも収まるよう枠は丸の内側いっぱいに取っている）
  cost:   { x: 2.5,  y: 4.0,  w: 7.0,  h: 4.0,  size: 5.0, minSize: 3.0, weight: 'bold', align: 'center', valign: 'middle' },
  // カード名
  name:   { x: 12.0, y: 3.0,  w: 48.0, h: 6.0,  size: 4.0, minSize: 2.4, weight: 'bold', align: 'center', valign: 'middle', letterSpacing: -0.1 },
  // テーマ
  theme:  { x: 12.0, y: 10.0, w: 48.0, h: 2.0,  size: 1.9, minSize: 1.3, weight: 'bold', align: 'center', valign: 'middle' },
  // パワー（右上の4マスに1桁ずつ）
  power:  { x: 44.0, y: 15.0, w: 14.0, h: 3.0,  size: 3.4, weight: 'bold', align: 'right', valign: 'middle', cells: [48, 51, 54, 57] },
  // 効果（最大3つをまとめて描画。収まらなければ minSize まで縮小）
  effect: { x: 5.0,  y: 51.0, w: 53.0, h: 24.0, size: 2.0, minSize: 1.4, lineHeight: 2.5 },
  // フレーバーテキスト
  flavor: { x: 5.0,  y: 76.0, w: 53.0, h: 2.0,  size: 1.6, minSize: 1.2, lineHeight: 2.0, style: 'italic', align: 'center', valign: 'middle' },
};

// イベント
const EVENT_TEXT = {
  cost:   { ...MONSTER_TEXT.cost },
  name:   { ...MONSTER_TEXT.name },
  theme:  { ...MONSTER_TEXT.theme },
  effect: { x: 5.0,  y: 51.0, w: 53.0, h: 25.0, size: 2.0, minSize: 1.4, lineHeight: 2.5 },
  flavor: { x: 5.0,  y: 83.0, w: 46.0, h: 2.0,  size: 1.6, minSize: 1.2, lineHeight: 2.0, style: 'italic', align: 'center', valign: 'middle' },
  // イベント種別マーク（右下の丸）。表示する文字は EVENT_CLASS_MARK で指定
  eventMark: { x: 54.0, y: 80.3, w: 6.0, h: 4.0, size: 5.0, minSize: 2.0, weight: 'bold', align: 'center', valign: 'middle' },
};

// カード種別ごとのテンプレート（キーは card_class の意味: normal=1, ultra=2, event=3）
export const CARD_TEMPLATES = {
  normal: {
    svg:           'svg/normal.svg',
    backgroundIds: ['rect1'],
    hideIds:       [],
    directionIds:  ['rect3', 'use3', 'use4'],
    text:          MONSTER_TEXT,
    anchors:       { image: 33.0, direction: 83.5 },
  },
  ultra: {
    svg:           'svg/ultra.svg',
    backgroundIds: ['rect1'],
    hideIds:       [],
    directionIds:  ['rect3', 'use3', 'use4'],
    text:          MONSTER_TEXT,
    anchors:       { image: 33.0, direction: 83.5 },
  },
  event: {
    svg:           'svg/event.svg',
    backgroundIds: ['rect1'],
    hideIds:       [],
    directionIds:  [],
    text:          EVENT_TEXT,
    anchors:       { image: 31.0 },
  },
};


/* =====================================================================
   7. 効果テキストの書式
   ---------------------------------------------------------------------
   1つの効果は次のように描画されます（例）:
     【バトルエリア／フェーズ２のみ】（永続）
     このカードのパワーを+500する。
   回数は全効果ターン1回で固定。特殊効果（永続 / 割込）は括弧書き。
   効果文の行頭が bullets のいずれかの文字なら、折り返した行はその文字幅だけ字下げします。
   ===================================================================== */
export const EFFECT_FORMAT = {
  conditionOpen:      '【',
  conditionClose:     '】',
  conditionSeparator: '/',
  conditionBold:      true,             // 使用条件を太字にする
  targetFormat:       '〔対象：{target}〕', // {target} が対象テキストに置き換わる
  effectGap:          0.8,              // 効果と効果の間隔（mm）
  emphasizeNumbers:   true,             // 効果文中の数値（+500 / -2 など）を太字にする
  bullets:            ['・', '●', '■', '◆', '※'],
};

// イベント種別（event_class）ごとに右下の丸へ表示する文字。空文字なら何も表示しない
export const EVENT_CLASS_MARK = {
  1: '1',  // 単発イベント
  2: '∞',  // 永続イベント
};


/* =====================================================================
   8. 画面（UI）
   ===================================================================== */
export const UI = {
  previewWidth:        500,  // 一覧パネル右側の拡大プレビュー幅（px）
  galleryCardWidth:    170,  // ギャラリー表示のカード幅（px）
  simHandCardWidth:    150,  // デッキシミュレートの手札カード幅（px）
  editorPreviewScale:  2,    // 登録画面のカードプレビューの描画倍率（高解像度化）
  mobileBreakpointPx:  900,  // css/base.css の @media (max-width) と揃えること
  toastMs:             3000, // トースト通知の表示時間（ms）
};
