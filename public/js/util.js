// 模板与格式化工具。h`` 默认转义插值，raw() 用于嵌套已生成的片段。

class Raw {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

export const raw = (value) => new Raw(String(value ?? ''));

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

function renderValue(value) {
  if (value == null || value === false) return '';
  if (value instanceof Raw) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  if (typeof value === 'function') return '';
  return esc(value);
}

export function h(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) out += renderValue(values[i]) + strings[i + 1];
  return new Raw(out);
}

export function el(markup) {
  const template = document.createElement('template');
  template.innerHTML = String(markup instanceof Raw ? markup.value : markup).trim();
  return template.content.firstElementChild;
}

export const pad2 = (n) => String(n).padStart(2, '0');

export function fmtInt(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
}

export function fmtMoney(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (Math.abs(v) >= 100000000) return `${(v / 100000000).toFixed(2)} 亿`;
  if (Math.abs(v) >= 10000) return `${(v / 10000).toFixed(v >= 1000000 ? 0 : 1)} 万`;
  return `${fmtInt(v)} 元`;
}

export function fmtYi(n, digits = 2) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return (Number(n) / 100000000).toFixed(digits);
}

export function fmtAmount(n) {
  if (n == null) return '—';
  const v = Number(n);
  if (v >= 100000000) return `${(v / 100000000).toFixed(2)} 亿`;
  if (v >= 100000) return `${(v / 10000).toFixed(1)} 万`;
  return `${fmtInt(v)} 元`;
}

export function fmtPct(value, digits = 2) {
  if (!Number.isFinite(Number(value))) return '—';
  return `${(Number(value) * 100).toFixed(digits)}%`;
}

export function fmtOneIn(value) {
  if (!Number.isFinite(Number(value)) || value <= 0) return '—';
  const v = Number(value);
  if (v >= 100000000) return `1 / ${(v / 100000000).toFixed(2)} 亿`;
  if (v >= 10000) return `1 / ${(v / 10000).toFixed(v >= 1000000 ? 0 : 2)} 万`;
  if (v >= 100) return `1 / ${fmtInt(Math.round(v))}`;
  return `1 / ${v.toFixed(1)}`;
}

export function weekdayOf(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  // 用 UTC 正午构造，避免时区把日期推到前一天
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()] ?? '';
}

export function shortDate(dateStr) {
  if (!dateStr) return '';
  const [, m, d] = dateStr.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

export function debounce(fn, wait = 220) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, Number(n) || 0));
}

export function comb(n, k) {
  if (k < 0 || k > n) return 0;
  const kk = Math.min(k, n - k);
  let r = 1;
  for (let i = 1; i <= kk; i += 1) r = (r * (n - kk + i)) / i;
  return Math.round(r);
}
