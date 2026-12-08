// 共享 UI 片段。全部返回 Raw，可安全嵌套进 h``。
import { h, raw, pad2, fmtInt, fmtPct } from './util.js';

export function ball(n, kind = 'front', size = '') {
  const cls = `ball ball-${kind}${size ? ` ball-${size}` : ''}`;
  return h`<span class="${cls}">${pad2(n)}</span>`;
}

export function balls(front = [], back = [], { size = '', animate = false } = {}) {
  const items = [];
  front.forEach((n, i) => {
    items.push(
      animate
        ? h`<span class="ball-in" style="animation-delay:${i * 28}ms">${ball(n, 'front', size)}</span>`
        : ball(n, 'front', size)
    );
  });
  items.push(h`<span class="ball-plus" aria-hidden="true">+</span>`);
  back.forEach((n, i) => {
    items.push(
      animate
        ? h`<span class="ball-in" style="animation-delay:${(front.length + i) * 28}ms">${ball(n, 'back', size)}</span>`
        : ball(n, 'back', size)
    );
  });
  return h`<div class="ballrow" aria-label="号码">${items}</div>`;
}

export function badge(text, kind = '') {
  return h`<span class="badge ${kind ? `badge-${kind}` : ''}">${text}</span>`;
}

export function panel(content, { flush = false, className = '' } = {}) {
  return h`<div class="panel ${flush ? 'panel-flush' : ''} ${className}">${content}</div>`;
}

export function section(title, content, hint = '') {
  return h`<section class="section">
    <div class="section-head">
      <h2>${title}</h2>
      ${hint ? h`<span class="hint">${hint}</span>` : ''}
    </div>
    ${content}
  </section>`;
}

export function row(label, value, { strong = false, sub = '' } = {}) {
  return h`<div class="row">
    <span class="row-label">${label}${sub ? h`<span class="faint">${sub}</span>` : ''}</span>
    <span class="row-value ${strong ? 'strong' : ''}">${value}</span>
  </div>`;
}

export function seg(name, options, current) {
  return h`<div class="seg" role="group" data-seg="${name}">
    ${options.map(
      (opt) =>
        h`<button type="button" data-act="seg" data-seg="${name}" data-value="${opt.value}"
          aria-pressed="${String(opt.value) === String(current) ? 'true' : 'false'}">${opt.label}</button>`
    )}
  </div>`;
}

export function chip(label, { act = 'chip', name = '', value = '', pressed = false, extra = '' } = {}) {
  return h`<button type="button" class="chip" data-act="${act}" data-name="${name}" data-value="${value}"
    aria-pressed="${pressed ? 'true' : 'false'}" ${raw(extra)}>${label}</button>`;
}

export function meter(ratio, { high = false, tick = null, label = '' } = {}) {
  const width = Math.max(0, Math.min(100, ratio * 100));
  return h`<div class="meter" role="img" aria-label="${label}">
    <div class="meter-fill ${high ? 'high' : ''}" style="width:${width.toFixed(1)}%"></div>
    ${tick != null ? h`<div class="meter-tick" style="left:${(tick * 100).toFixed(1)}%"></div>` : ''}
  </div>`;
}

export function bars(rows, { max = null, format = (v) => fmtInt(v) } = {}) {
  const peak = max ?? Math.max(1, ...rows.map((r) => r.value));
  return h`<div class="bars">
    ${rows.map(
      (r) => h`<div class="bar-row">
        <span class="muted">${r.label}</span>
        <span class="bar-track">
          <span class="bar-fill" style="width:${((r.value / peak) * 100).toFixed(1)}%"></span>
          ${r.theory != null ? h`<span class="bar-theory" style="left:${Math.min(99, (r.theory / peak) * 100).toFixed(1)}%"></span>` : ''}
        </span>
        <span class="bar-value">${format(r.value)}${r.extra ? h`<span class="faint"> · ${r.extra}</span>` : ''}</span>
      </div>`
    )}
  </div>`;
}

export function empty(title, desc, action = null) {
  return h`<div class="empty">
    <div class="empty-title">${title}</div>
    <p class="empty-desc">${desc}</p>
    ${action || ''}
  </div>`;
}

export function notice(content, kind = '') {
  return h`<div class="notice ${kind ? `notice-${kind}` : ''}">${content}</div>`;
}

export function profileLine(profile) {
  if (!profile) return '';
  return h`<div class="cluster" style="gap:6px">
    <span class="badge">和值 ${profile.sum}</span>
    <span class="badge">奇偶 ${profile.odd}:${profile.even}</span>
    <span class="badge">大小 ${profile.big}:${profile.small}</span>
    <span class="badge">区间 ${profile.zone.join(':')}</span>
    ${profile.consecutive ? h`<span class="badge">连号 ${profile.consecutive}</span>` : ''}
  </div>`;
}

export function statCell(label, value, unit = '') {
  return h`<div class="stack-sm" style="gap:2px">
    <span class="metric-label">${label}</span>
    <span class="metric"><span class="metric-value">${value}</span>${unit ? h`<span class="metric-unit">${unit}</span>` : ''}</span>
  </div>`;
}

export function legend(items) {
  return h`<div class="cluster" style="gap:12px; font-size:var(--fs-xs); color:var(--ink-3)">
    ${items.map(
      (it) => h`<span class="cluster" style="gap:5px">
        <span style="display:inline-block;width:${it.width || 8}px;height:8px;border-radius:2px;background:${it.color}"></span>
        ${it.label}
      </span>`
    )}
  </div>`;
}

export { fmtPct };
