/* ログイン画面（ログイン済みなら ver2 へ遷移する） */
import { SUPABASE } from './config.js';

const sb = window.supabase.createClient(SUPABASE.url, SUPABASE.anonKey);
let authMode = 'login';

sb.auth.onAuthStateChange((_event, session) => {
  if (session?.user) location.replace('app.html');
});

function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll('.auth-tab').forEach(t =>
    t.classList.toggle('active', t.dataset.tab === mode));
  document.getElementById('auth-submit').textContent =
    mode === 'login' ? 'ログイン' : 'アカウント作成';
  document.getElementById('auth-error').textContent = '';
  document.getElementById('auth-confirm-wrap').style.display =
    mode === 'signup' ? 'block' : 'none';
}

async function submitAuth() {
  const email    = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const errorEl  = document.getElementById('auth-error');
  const btn      = document.getElementById('auth-submit');
  const fail = msg => { errorEl.style.color = '#c0392b'; errorEl.textContent = msg; };

  if (!email || !password) return fail('メールアドレスとパスワードを入力してください');
  if (authMode === 'signup') {
    if (password !== document.getElementById('auth-confirm').value)
      return fail('パスワードが一致しません');
    if (password.length < 6) return fail('パスワードは6文字以上にしてください');
  }

  btn.disabled = true;
  btn.textContent = '処理中...';
  errorEl.textContent = '';

  const { data, error } = authMode === 'login'
    ? await sb.auth.signInWithPassword({ email, password })
    : await sb.auth.signUp({ email, password });

  if (error) {
    fail(errorMessage(error.message));
    btn.disabled = false;
    btn.textContent = authMode === 'login' ? 'ログイン' : 'アカウント作成';
  } else if (authMode === 'signup' && !data.session) {
    errorEl.style.color = '#2e7d32';
    errorEl.textContent = '確認メールを送信しました。メールのリンクをクリックしてください。';
    btn.disabled = false;
    btn.textContent = 'アカウント作成';
  }
  // 成功時は onAuthStateChange が ver2 へ遷移する
}

function errorMessage(msg) {
  if (msg.includes('Invalid login credentials')) return 'メールアドレスまたはパスワードが正しくありません';
  if (msg.includes('Email not confirmed'))        return 'メールアドレスの確認が完了していません';
  if (msg.includes('User already registered'))    return 'このメールアドレスはすでに登録されています';
  if (msg.includes('Password should be'))         return 'パスワードは6文字以上にしてください';
  if (msg.includes('rate limit'))                 return 'しばらく時間をおいてから再試行してください';
  return `エラー: ${msg}`;
}

document.querySelectorAll('.auth-tab').forEach(t =>
  t.addEventListener('click', () => setAuthMode(t.dataset.tab)));
document.getElementById('auth-submit').addEventListener('click', submitAuth);
document.addEventListener('keydown', e => { if (e.key === 'Enter') submitAuth(); });
