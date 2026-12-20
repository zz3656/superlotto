import { h, el, raw } from '../util.js';
import { panel, notice } from '../ui.js';

export const title = '登录';

let mode = 'login'; // login | register

function formNode(ctx, state) {
  const auth = ctx.state.auth || ctx.state.overview?.auth || { registrationOpen: true, needsCode: false, hasUsers: true };
  const canRegister = auth.registrationOpen !== false;
  const isRegister = mode === 'register' && canRegister;

  return el(h`<div class="stack" style="gap:var(--sp-5); max-width:380px; margin:0 auto;
      padding-top:calc(env(safe-area-inset-top, 0px) + 44px)">
    <div class="stack-sm" style="align-items:center; gap:10px; text-align:center">
      <div class="cluster" style="gap:2px; justify-content:center">
        <span class="brand-mark" style="width:44px;height:44px;border-radius:12px;font-size:15px" aria-hidden="true">SL</span>
      </div>
      <div>
        <div style="font-size:var(--fs-xl); font-weight:680; letter-spacing:-0.01em">SuperLotto 选号台</div>
        <div class="faint" style="font-size:var(--fs-xs)">
          ${isRegister ? '新建账号，号码按账号独立保存' : '登录后查看开奖、统计与你的号码本'}
        </div>
      </div>
    </div>

    ${canRegister
      ? h`<div class="seg" style="width:100%">
          <button type="button" data-act="mode" data-value="login" aria-pressed="${!isRegister}" style="flex:1">登录</button>
          <button type="button" data-act="mode" data-value="register" aria-pressed="${isRegister}" style="flex:1">注册</button>
        </div>`
      : ''}

    ${panel(h`<form class="stack" data-ref="form" autocomplete="on">
      <label class="field">
        <span class="field-label">用户名</span>
        <input class="input" name="username" data-ref="username" autocomplete="username"
          placeholder="2–16 位，可用中文" maxlength="16" required value="${state.username || ''}" />
      </label>
      <label class="field">
        <span class="field-label">密码</span>
        <input class="input" name="password" data-ref="password" type="password"
          autocomplete="${isRegister ? 'new-password' : 'current-password'}" placeholder="至少 6 位" required />
      </label>
      ${isRegister && auth.needsCode
        ? h`<label class="field">
            <span class="field-label">邀请码</span>
            <input class="input" name="code" data-ref="code" placeholder="管理员提供的邀请码" required />
          </label>`
        : ''}
      <div data-ref="error"></div>
      <button class="btn btn-primary btn-block" type="submit" data-ref="submit">
        ${isRegister ? '创建账号' : '登录'}
      </button>
      <p class="footnote" style="text-align:center">
        ${isRegister
          ? auth.hasUsers === false
            ? '这是本实例的第一个账号，将自动成为管理员。'
            : '号码只保存在你自己的账号下，别人看不到。'
          : '忘记密码需要管理员在「我的 → 管理员」里重置。'}
      </p>
    </form>`)}
  </div>`);
}

export async function render(ctx, params) {
  const wanted = params?.query?.get('mode');
  if (wanted === 'register' || wanted === 'login') mode = wanted;
  const state = { username: '', busy: false };
  const node = formNode(ctx, state);
  const errorBox = node.querySelector('[data-ref="error"]');
  const submit = node.querySelector('[data-ref="submit"]');

  function showError(message) {
    errorBox.replaceChildren(el(message ? notice(h`<span>${message}</span>`, 'bad') : h`<span></span>`));
  }

  async function doSubmit(form) {
    if (state.busy) return;
    const username = form.querySelector('[data-ref="username"]').value.trim();
    const password = form.querySelector('[data-ref="password"]').value;
    const codeInput = form.querySelector('[data-ref="code"]');
    const code = codeInput ? codeInput.value.trim() : '';
    if (!username || !password) return showError('请填写用户名和密码');

    state.busy = true;
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = mode === 'register' ? '创建中…' : '登录中…';
    showError('');
    try {
      const res =
        mode === 'register' ? await ctx.api.register(username, password, code) : await ctx.api.login(username, password);
      ctx.setUser(res.user);
      await ctx.loadOverview(true);
      ctx.toast(res.firstUser ? `欢迎，${res.user.username}（管理员）` : `欢迎回来，${res.user.username}`);
      const next = new URLSearchParams((location.hash.split('?')[1] || '')).get('next');
      ctx.nav(next && next.startsWith('#/') && !next.startsWith('#/login') ? next : '#/home');
    } catch (err) {
      showError(err.message);
    } finally {
      state.busy = false;
      submit.disabled = false;
      submit.textContent = label;
    }
  }

  node.addEventListener('submit', (event) => {
    event.preventDefault();
    doSubmit(node.querySelector('[data-ref="form"]'));
  });

  ctx.register('mode', async (data) => {
    mode = data.value === 'register' ? 'register' : 'login';
    const username = node.querySelector('[data-ref="username"]')?.value || '';
    state.username = username;
    ctx.nav(`#/login?mode=${mode}`);
  });

  return {
    node,
    title: '',
    sub: '',
  };
}
