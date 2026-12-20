import { h, raw, el, fmtInt, pad2, comb, debounce } from '../util.js';
import { balls, panel, section, row, badge, notice, seg, chip, empty, profileLine } from '../ui.js';

export const title = '选号';

const storageKey = (game) => (game === 'dlt' ? 'sl-pref' : `sl-pref-${game}`);

const STRATEGIES = [
  { key: 'random', name: '纯随机', desc: '每注等概率，和投注机「机选」完全等价。' },
  { key: 'balanced', name: '均衡形态', desc: '和值、奇偶、大小取该彩种历史最常见形态，号码看起来不扎堆。' },
  { key: 'hot', name: '热号优先', desc: '按统计窗口内的出现次数加权，偏向近期出现多的号码。' },
  { key: 'cold', name: '冷号回补', desc: '按出现次数反向加权，偏向近期出现少的号码。' },
  { key: 'omission', name: '遗漏优先', desc: '当前遗漏期数越大权重越高，偏向久未出现的号码。' },
  { key: 'avoidLast', name: '避开上期', desc: '与上期开奖号码最多重合 1 个。' },
  { key: 'custom', name: '自定义约束', desc: '只用下方条件筛选，号码权重平均。' },
];

const WINDOWS = [
  { value: 30, label: '30 期' },
  { value: 50, label: '50 期' },
  { value: 100, label: '100 期' },
  { value: 200, label: '200 期' },
  { value: 'all', label: '全部' },
];

function loadPref(game) {
  const base = {
    tab: 'single',
    strategy: 'random',
    count: 3,
    window: 100,
    append: false,
    multiple: 1,
    gridMode: 'exclude',
    excludeFront: [],
    mustFront: [],
    excludeBack: [],
    mustBack: [],
    sumMin: '',
    sumMax: '',
    oddMin: '',
    oddMax: '',
    maxConsecutive: '',
    maxRepeatLast: '',
    comboFrontMode: 'tuo',
    comboFrontDan: [],
    comboFrontTuo: [],
    comboBackMode: 'tuo',
    comboBackDan: [],
    comboBackTuo: [],
  };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(storageKey(game)) || '{}') };
  } catch {
    return base;
  }
}

let pref = loadPref('dlt');
let prefGame = 'dlt';
let cfgRef = null;
let lastGameKey = null;
let results = null;
let lastGenerateError = null;

function savePref() {
  localStorage.setItem(storageKey(prefGame), JSON.stringify(pref));
}

const strategyOf = (key) => STRATEGIES.find((s) => s.key === key) || STRATEGIES[0];

function unitCost() {
  const cfg = cfgRef || { unitPrice: 2, appendPrice: 1, append: true };
  const unit = cfg.unitPrice + (cfg.append && pref.append ? cfg.appendPrice : 0);
  return unit * (Number(pref.multiple) || 1);
}

function singleCost() {
  return unitCost() * (Number(pref.count) || 1);
}

function gridState(kind, n) {
  const must = kind === 'front' ? pref.mustFront : pref.mustBack;
  const exclude = kind === 'front' ? pref.excludeFront : pref.excludeBack;
  if (must.includes(n)) return 'picked';
  if (exclude.includes(n)) return 'excluded';
  return '';
}

function toggleIn(list, n) {
  return list.includes(n) ? list.filter((x) => x !== n) : [...list, n].sort((a, b) => a - b);
}

function numGrid(kind, max, { stateFn, extraClass = '' } = {}) {
  const cells = [];
  for (let n = 1; n <= max; n += 1) {
    cells.push(
      h`<button type="button" class="numcell ${kind.startsWith('back') ? 'back' : ''} ${extraClass}"
        data-act="cell" data-kind="${kind}" data-n="${n}"
        data-state="${stateFn ? stateFn(n) : ''}" aria-pressed="false">${pad2(n)}</button>`
    );
  }
  return h`<div class="numgrid" role="group">${cells}</div>`;
}

/* ------------------------------ 单式结果卡 ------------------------------ */

function ticketCard(ticket, index) {
  const key = `${ticket.front.join(',')}|${ticket.back.join(',')}`;
  return h`<article class="ticket" data-key="${key}">
    <div class="ticket-head">
      <span class="faint" style="font-size:var(--fs-xs)">第 ${index + 1} 注</span>
      <span class="faint num" style="font-size:var(--fs-xs)">${unitCost()} 元</span>
    </div>
    ${balls(ticket.front, ticket.back, { size: '' })}
    ${profileLine(ticket.profile)}
    <div class="ticket-reasons">${ticket.reasons.join(' · ')}</div>
    <div class="ticket-actions">
      <button class="btn btn-ghost btn-sm" data-act="copy-ticket" data-key="${key}"
        data-front="${ticket.front.join(',')}" data-back="${ticket.back.join(',')}">复制</button>
      <button class="btn btn-primary btn-sm" data-act="save-ticket" data-key="${key}"
        data-front="${ticket.front.join(',')}" data-back="${ticket.back.join(',')}">保存</button>
    </div>
  </article>`;
}

function resultsBlock() {
  if (lastGenerateError) {
    return notice(h`<span>${lastGenerateError}</span>`, 'bad');
  }
  if (!results) {
    return panel(
      empty(
        '还没有生成号码',
        '选一个策略，点「生成号码」。每注概率完全相同，策略只改变号码形态。',
        h`<button class="btn btn-ghost btn-sm" data-act="gen">生成号码</button>`
      )
    );
  }
  if (!results.tickets.length) {
    return notice(h`<span>当前条件太严格，生成不出符合条件的号码。放宽和值/奇偶等限制再试。</span>`, 'warn');
  }
  return h`<div class="stack">
    ${results.relaxed ? notice(h`<span>条件较严格，部分号码放宽了数值约束才生成出来。</span>`, 'warn') : ''}
    ${results.shortfall ? notice(h`<span>你要求 ${results.requested} 注，当前条件下只生成了 ${results.count} 注，可放宽筛选条件后重试。</span>`, 'warn') : ''}
    <div class="spread">
      <span class="faint" style="font-size:var(--fs-xs)">共 ${results.count} 注 · ${results.totalCost} 元</span>
      <button class="btn btn-ghost btn-sm" data-act="save-all">全部保存</button>
    </div>
    ${results.tickets.map((t, i) => ticketCard(t, i))}
    <p class="footnote">${results.disclaimer}</p>
  </div>`;
}

/* ------------------------------ 复式计算 ------------------------------ */

function comboSummary() {
  const cfg = cfgRef;
  const isSsq = !cfg.append;
  const fd = pref.comboFrontDan;
  const ft = pref.comboFrontTuo;
  const bd = isSsq ? [] : pref.comboBackDan;
  const bt = pref.comboBackTuo;
  const fp = cfg.front.pick;
  const bp = cfg.back.pick;
  const fn = cfg.front.name;
  const bn = cfg.back.name;
  const frontNeed = fp - fd.length;
  const frontCombos = frontNeed >= 0 ? comb(ft.length, frontNeed) : 0;
  let backCombos;
  if (isSsq) backCombos = bt.length;
  else backCombos = bp - bd.length >= 0 ? comb(bt.length, bp - bd.length) : 0;
  const count = frontCombos * backCombos;

  const problems = [];
  if (fd.length > fp - 1) problems.push(`${fn}胆码最多 ${fp - 1} 个`);
  if (fd.length > 0 && fd.length + ft.length < fp + 1) problems.push(`${fn}胆码 + 拖码需 ≥ ${fp + 1} 个`);
  if (fd.length === 0 && ft.length < fp) problems.push(`${fn}至少选 ${fp} 个号码`);
  if (isSsq) {
    if (bt.length < bp) problems.push(`${bn}至少选 ${bp} 个号码`);
  } else {
    if (bd.length > bp - 1) problems.push(`${bn}胆码最多 ${bp - 1} 个`);
    if (bd.length === 1 && bt.length < 2) problems.push(`${bn}胆码 + 拖码需 ≥ 2 个`);
    if (bd.length === 0 && bt.length < bp) problems.push(`${bn}至少选 ${bp} 个号码`);
  }

  const unit = cfg.unitPrice + (cfg.append && pref.append ? cfg.appendPrice : 0);
  const mult = Number(pref.multiple) || 1;
  const total = count * unit * mult;
  const baseCost = count * cfg.unitPrice * mult;
  const warnings = [];
  if (baseCost > cfg.maxPerTicket) warnings.push(`基本投注超过单张 ${cfg.maxPerTicket} 元上限`);
  if (cfg.append && total > cfg.maxPerTicketWithAppend) warnings.push(`基本 + 追加超过单张 ${cfg.maxPerTicketWithAppend} 元上限`);

  return { count, frontCombos, backCombos, total, unit, problems, warnings, valid: problems.length === 0 };
}

function comboBlock() {
  const s = comboSummary();
  const cfg = cfgRef;
  const isSsq = !cfg.append;
  const bn = cfg.back.name;
  return panel(
    h`<div class="stack-sm">
      <div class="spread">
        <div class="metric">
          <span class="metric-value">${s.valid ? fmtInt(s.count) : '—'}</span>
          <span class="metric-unit">注</span>
          <span class="metric-value" style="margin-left:14px">${s.valid ? fmtInt(s.total) : '—'}</span>
          <span class="metric-unit">元</span>
        </div>
        ${s.valid ? h`<button class="btn btn-ghost btn-sm" data-act="copy-combo">复制投注单</button>` : ''}
      </div>
      <div class="rows">
        ${row(`${cfg.front.name}组合`, s.valid ? `C(${pref.comboFrontTuo.length}, ${cfg.front.pick - pref.comboFrontDan.length}) = ${fmtInt(s.frontCombos)}` : '—')}
        ${isSsq
          ? row(`${bn}选择`, s.valid ? `${pref.comboBackTuo.length} 个（每注 ${cfg.back.pick} 个）= ${fmtInt(s.backCombos)}` : '—')
          : row(`${bn}组合`, s.valid ? `C(${pref.comboBackTuo.length}, ${cfg.back.pick - pref.comboBackDan.length}) = ${fmtInt(s.backCombos)}` : '—')}
        ${row('单注单价', `${s.unit} 元${cfg.append && pref.append ? '（含追加）' : ''}`)}
      </div>
      ${s.problems.length ? notice(h`<span>${s.problems.join('；')}</span>`, 'warn') : ''}
      ${s.warnings.length ? notice(h`<span>${s.warnings.join('；')}</span>`, 'bad') : ''}
    </div>`
  );
}

function comboTags(kind) {
  const cfg = cfgRef;
  const isFront = kind === 'front';
  const dan = isFront ? pref.comboFrontDan : pref.comboBackDan;
  const tuo = isFront ? pref.comboFrontTuo : pref.comboBackTuo;
  if (!isFront && !cfg.append) {
    return badge(`已选 ${tuo.length} 个`, 'back');
  }
  const cls = isFront ? 'front' : 'back';
  return h`${dan.length ? badge(`胆 ${dan.map((n) => pad2(n)).join(' ')}`, cls) : ''}${badge(`拖 ${tuo.length} 个`)}`;
}

function comboText() {
  const cfg = cfgRef;
  const f = (arr) => arr.map((n) => pad2(n)).join(' ');
  const s = comboSummary();
  const parts = [];
  if (pref.comboFrontDan.length) parts.push(`${cfg.front.name}胆 ${f(pref.comboFrontDan)} / 拖 ${f(pref.comboFrontTuo)}`);
  else parts.push(`${cfg.front.name} ${f(pref.comboFrontTuo)}`);
  if (cfg.append) {
    if (pref.comboBackDan.length) parts.push(`${cfg.back.name}胆 ${f(pref.comboBackDan)} / 拖 ${f(pref.comboBackTuo)}`);
    else parts.push(`${cfg.back.name} ${f(pref.comboBackTuo)}`);
  } else {
    parts.push(`${cfg.back.name} ${f(pref.comboBackTuo)}`);
  }
  return `${parts.join('；')}（共 ${s.count} 注，${s.total} 元${cfg.append && pref.append ? '，含追加' : ''}）`;
}

/* ------------------------------ 页面 ------------------------------ */

export async function render(ctx) {
  const overview = await ctx.loadOverview();
  const cfg = overview.game;
  cfgRef = cfg;
  if (prefGame !== cfg.key) {
    prefGame = cfg.key;
    pref = loadPref(cfg.key);
  }
  if (lastGameKey !== cfg.key) {
    results = null;
    lastGenerateError = null;
    lastGameKey = cfg.key;
  }
  const draw = overview.latest;
  const fp = cfg.front.pick;
  const bp = cfg.back.pick;
  const fn = cfg.front.name;
  const bn = cfg.back.name;
  const sumLo = (fp * (fp + 1)) / 2;
  const sumHi = (fp * (2 * cfg.front.max - fp + 1)) / 2;

  const strat = strategyOf(pref.strategy);

  const strategyChips = h`<div class="chip-row">
    ${STRATEGIES.map((s) => chip(s.name, { act: 'strategy', value: s.key, pressed: s.key === pref.strategy }))}
  </div>`;

  const singlePane = h`<div class="stack" style="gap:var(--sp-4)">
    ${section(
      '策略',
      panel(h`<div class="stack-sm">
        ${strategyChips}
        <p class="faint" style="font-size:var(--fs-xs)" data-ref="strategy-desc">${strat.desc}</p>
      </div>`)
    )}

    ${panel(h`<div class="stack" style="gap:var(--sp-3)">
      <div class="spread">
        <div class="stack-sm" style="gap:2px">
          <span class="field-label">注数</span>
          <div class="stepper">
            <button type="button" data-act="count-dec" aria-label="减少注数">−</button>
            <span class="stepper-value" data-ref="count">${pref.count}</span>
            <button type="button" data-act="count-inc" aria-label="增加注数">+</button>
          </div>
        </div>
        <div class="stack-sm" style="gap:2px">
          <span class="field-label">倍数</span>
          <div class="stepper">
            <button type="button" data-act="mult-dec" aria-label="减少倍数">−</button>
            <span class="stepper-value" data-ref="multiple">${pref.multiple}</span>
            <button type="button" data-act="mult-inc" aria-label="增加倍数">+</button>
          </div>
        </div>
      </div>

      <div class="spread">
        <div class="stack-sm" style="gap:6px">
          <span class="field-label">统计窗口</span>
          ${seg('window', WINDOWS, pref.window)}
        </div>
      </div>

      ${cfg.append
        ? h`<div class="spread" style="min-height:44px">
            <div class="stack-sm" style="gap:2px">
              <span class="field-label">追加投注</span>
              <span class="faint" style="font-size:var(--fs-2xs)">每注 +1 元，浮动奖多拿 80%</span>
            </div>
            <button type="button" class="switch" role="switch" aria-checked="${pref.append}" data-act="toggle-append"
              aria-label="追加投注"></button>
          </div>`
        : ''}
    </div>`)}

    <details class="disclosure">
      <summary>高级筛选：排除 / 必含 / 和值 / 形态</summary>
      <div class="disclosure-body">
        <div class="stack-sm">
          <div class="spread">
            <span class="field-label">${fn}号码</span>
            ${seg('gridMode', [{ value: 'exclude', label: '点选排除' }, { value: 'must', label: '点选必含' }], pref.gridMode)}
          </div>
          ${numGrid('front', cfg.front.max, { stateFn: (n) => gridState('front', n) })}
        </div>
        <div class="stack-sm">
          <span class="field-label">${bn}号码</span>
          ${numGrid('back', cfg.back.max, { stateFn: (n) => gridState('back', n) })}
        </div>
        <div class="stack-sm">
          <span class="field-label">${fn}和值范围</span>
          <div class="range-row">
            <input class="input input-sm num" type="number" inputmode="numeric" placeholder="最小" value="${pref.sumMin}"
              data-change="num" data-field="sumMin" min="${sumLo}" max="${sumHi}" aria-label="${fn}和值最小值" />
            <span class="faint">—</span>
            <input class="input input-sm num" type="number" inputmode="numeric" placeholder="最大" value="${pref.sumMax}"
              data-change="num" data-field="sumMax" min="${sumLo}" max="${sumHi}" aria-label="${fn}和值最大值" />
          </div>
        </div>
        <div class="stack-sm">
          <span class="field-label">奇数个数范围（${fn} ${fp} 个号里）</span>
          <div class="range-row">
            <input class="input input-sm num" type="number" inputmode="numeric" placeholder="最小" value="${pref.oddMin}"
              data-change="num" data-field="oddMin" min="0" max="${fp}" aria-label="奇数个数最小值" />
            <span class="faint">—</span>
            <input class="input input-sm num" type="number" inputmode="numeric" placeholder="最大" value="${pref.oddMax}"
              data-change="num" data-field="oddMax" min="0" max="${fp}" aria-label="奇数个数最大值" />
          </div>
        </div>
        <div class="stack-sm">
          <span class="field-label">连号组数上限 / 与上期重号上限</span>
          <div class="range-row">
            <input class="input input-sm num" type="number" inputmode="numeric" placeholder="连号" value="${pref.maxConsecutive}"
              data-change="num" data-field="maxConsecutive" min="0" max="${fp - 1}" aria-label="连号组数上限" />
            <span class="faint">/</span>
            <input class="input input-sm num" type="number" inputmode="numeric" placeholder="重号" value="${pref.maxRepeatLast}"
              data-change="num" data-field="maxRepeatLast" min="0" max="${fp}" aria-label="与上期重号个数上限" />
          </div>
        </div>
        <button class="btn btn-quiet" data-act="reset-filters" style="align-self:flex-start">清空筛选条件</button>
      </div>
    </details>

    ${panel(h`<div class="stack-sm">
      <div class="spread">
        <span class="metric-label">本次投注</span>
        <span class="faint" style="font-size:var(--fs-xs)" data-ref="cost-hint">${pref.count} 注 × ${unitCost()} 元</span>
      </div>
      <div class="metric">
        <span class="metric-value" data-ref="cost">${singleCost()}</span>
        <span class="metric-unit">元</span>
      </div>
      <button class="btn btn-primary btn-block" data-act="gen">生成号码</button>
    </div>`)}

    ${section('生成结果', h`<div data-ref="results">${resultsBlock()}</div>`, draw ? `参考第 ${draw.issue} 期前的数据` : '')}
  </div>`;

  const comboPane = h`<div class="stack" style="gap:var(--sp-4)">
    ${section(
      `${fn}（选 ${fp} 个）`,
      panel(h`<div class="stack-sm">
        <div class="spread">
          <span class="field-label">点选加入</span>
          ${seg('comboFrontMode', [{ value: 'tuo', label: '拖码' }, { value: 'dan', label: '胆码' }], pref.comboFrontMode)}
        </div>
        ${numGrid('frontCombo', cfg.front.max, {
          extraClass: 'combo',
          stateFn: (n) => (pref.comboFrontDan.includes(n) ? 'dan' : pref.comboFrontTuo.includes(n) ? 'picked' : ''),
        })}
        <div class="cluster" style="gap:6px" data-ref="front-tags">${comboTags('front')}</div>
      </div>`)
    )}

    ${section(
      `${bn}（选 ${bp} 个）`,
      panel(h`<div class="stack-sm">
        <div class="spread">
          <span class="field-label">${cfg.append ? '点选加入' : `每注选 ${bp} 个，可多选`}</span>
          ${cfg.append
            ? seg('comboBackMode', [{ value: 'tuo', label: '拖码' }, { value: 'dan', label: '胆码' }], pref.comboBackMode)
            : ''}
        </div>
        ${numGrid('backCombo', cfg.back.max, {
          extraClass: 'combo',
          stateFn: (n) => (pref.comboBackDan.includes(n) ? 'dan' : pref.comboBackTuo.includes(n) ? 'picked' : ''),
        })}
        <div class="cluster" style="gap:6px" data-ref="back-tags">${comboTags('back')}</div>
      </div>`)
    )}

    ${cfg.append
      ? h`<div class="spread" style="min-height:44px">
          <div class="stack-sm" style="gap:2px">
            <span class="field-label">追加投注</span>
            <span class="faint" style="font-size:var(--fs-2xs)">每注 +1 元</span>
          </div>
          <button type="button" class="switch" role="switch" aria-checked="${pref.append}" data-act="toggle-append"
            aria-label="追加投注"></button>
        </div>`
      : ''}

    <div data-ref="combo">${comboBlock()}</div>

    ${notice(
      '复式与胆拖只是把多个号码组合成多注，覆盖范围变大、花费也按比例变大；单注中奖概率不变。'
    )}
  </div>`;

  const node = el(h`<div class="stack" style="gap:var(--sp-4)">
    ${seg('tab', [{ value: 'single', label: '单式生成' }, { value: 'combo', label: '复式 / 胆拖' }], pref.tab)}
    ${pref.tab === 'single' ? singlePane : comboPane}
    <p class="footnote">
      数据窗口：最近 ${pref.window === 'all' ? '全部' : `${pref.window} 期`}。统计只描述历史，不预测未来；
      任何策略下每注一等奖概率都是 1 / ${fmtInt(overview.odds.total)}。
    </p>
  </div>`);

  const refs = {
    cost: node.querySelector('[data-ref="cost"]'),
    costHint: node.querySelector('[data-ref="cost-hint"]'),
    count: node.querySelector('[data-ref="count"]'),
    multiple: node.querySelector('[data-ref="multiple"]'),
    strategyDesc: node.querySelector('[data-ref="strategy-desc"]'),
    results: node.querySelector('[data-ref="results"]'),
    combo: node.querySelector('[data-ref="combo"]'),
    frontTags: node.querySelector('[data-ref="front-tags"]'),
    backTags: node.querySelector('[data-ref="back-tags"]'),
  };

  function refreshCost() {
    if (refs.cost) refs.cost.textContent = String(singleCost());
    if (refs.costHint) refs.costHint.textContent = `${pref.count} 注 × ${unitCost()} 元`;
    if (refs.count) refs.count.textContent = String(pref.count);
    if (refs.multiple) refs.multiple.textContent = String(pref.multiple);
  }

  function refreshResults() {
    if (!refs.results) return;
    refs.results.replaceChildren(el(resultsBlock()));
  }

  function refreshCombo() {
    if (refs.combo) refs.combo.replaceChildren(el(comboBlock()));
    if (refs.frontTags) refs.frontTags.replaceChildren(el(comboTags('front')));
    if (refs.backTags) refs.backTags.replaceChildren(el(comboTags('back')));
  }

  function setPressed(group, value) {
    for (const btn of node.querySelectorAll(`[data-seg="${group}"] button`)) {
      btn.setAttribute('aria-pressed', String(btn.dataset.value) === String(value) ? 'true' : 'false');
    }
  }

  /* ---- 动作 ---- */

  ctx.register('seg', async (data) => {
    const { seg: group, value } = data;
    if (group === 'tab') {
      pref.tab = value;
      savePref();
      ctx.nav('#/pick');
      return;
    }
    if (group === 'window') pref.window = value === 'all' ? 'all' : Number(value);
    if (group === 'gridMode') pref.gridMode = value;
    if (group === 'comboFrontMode') pref.comboFrontMode = value;
    if (group === 'comboBackMode') pref.comboBackMode = value;
    savePref();
    setPressed(group, value);
  });

  ctx.register('strategy', async (data) => {
    pref.strategy = data.value;
    savePref();
    for (const btn of node.querySelectorAll('[data-act="strategy"]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.value) === pref.strategy ? 'true' : 'false');
    }
    if (refs.strategyDesc) refs.strategyDesc.textContent = strategyOf(pref.strategy).desc;
  });

  ctx.register('count-dec', async () => {
    pref.count = Math.max(1, pref.count - 1);
    savePref();
    refreshCost();
  });
  ctx.register('count-inc', async () => {
    pref.count = Math.min(20, pref.count + 1);
    savePref();
    refreshCost();
  });
  ctx.register('mult-dec', async () => {
    pref.multiple = Math.max(1, pref.multiple - 1);
    savePref();
    refreshCost();
    refreshCombo();
  });
  ctx.register('mult-inc', async () => {
    pref.multiple = Math.min(99, pref.multiple + 1);
    savePref();
    refreshCost();
    refreshCombo();
  });

  ctx.register('toggle-append', async (data, target) => {
    if (!cfg.append) return;
    pref.append = !pref.append;
    savePref();
    target.setAttribute('aria-checked', String(pref.append));
    refreshCost();
    refreshCombo();
  });

  ctx.register('cell', async (data, target) => {
    const n = Number(data.n);
    const kind = data.kind;

    if (kind === 'front' || kind === 'back') {
      const isFront = kind === 'front';
      const mustKey = isFront ? 'mustFront' : 'mustBack';
      const excludeKey = isFront ? 'excludeFront' : 'excludeBack';
      if (pref.gridMode === 'must') {
        const maxMust = isFront ? fp : bp;
        if (!pref[mustKey].includes(n) && pref[mustKey].length >= maxMust) {
          return ctx.toast(`${isFront ? fn : bn}必含最多 ${maxMust} 个`);
        }
        pref[mustKey] = toggleIn(pref[mustKey], n);
        if (pref[mustKey].includes(n)) pref[excludeKey] = pref[excludeKey].filter((x) => x !== n);
      } else {
        pref[excludeKey] = toggleIn(pref[excludeKey], n);
        if (pref[excludeKey].includes(n)) pref[mustKey] = pref[mustKey].filter((x) => x !== n);
      }
      target.dataset.state = gridState(kind, n);
    } else {
      const isFront = kind === 'frontCombo';
      const danKey = isFront ? 'comboFrontDan' : 'comboBackDan';
      const tuoKey = isFront ? 'comboFrontTuo' : 'comboBackTuo';
      const mode = isFront ? pref.comboFrontMode : cfg.append ? pref.comboBackMode : 'tuo';
      const maxDan = isFront ? fp - 1 : bp - 1;
      const danName = isFront ? fn : bn;
      if (mode === 'dan') {
        const list = pref[danKey];
        if (list.includes(n)) pref[danKey] = list.filter((x) => x !== n);
        else if (list.length < maxDan) pref[danKey] = [...list, n].sort((a, b) => a - b);
        else return ctx.toast(`${danName}胆码最多 ${maxDan} 个`);
        if (pref[danKey].includes(n)) pref[tuoKey] = pref[tuoKey].filter((x) => x !== n);
      } else {
        pref[tuoKey] = toggleIn(pref[tuoKey], n);
        if (pref[tuoKey].includes(n)) pref[danKey] = pref[danKey].filter((x) => x !== n);
      }
      target.dataset.state = pref[danKey].includes(n) ? 'dan' : pref[tuoKey].includes(n) ? 'picked' : '';
      savePref();
      refreshCombo();
      return;
    }
    savePref();
  });

  ctx.register('num', async (data, target) => {
    pref[data.field] = target.value === '' ? '' : Number(target.value);
    savePref();
  });

  ctx.register('reset-filters', async () => {
    pref.excludeFront = [];
    pref.mustFront = [];
    pref.excludeBack = [];
    pref.mustBack = [];
    pref.sumMin = '';
    pref.sumMax = '';
    pref.oddMin = '';
    pref.oddMax = '';
    pref.maxConsecutive = '';
    pref.maxRepeatLast = '';
    savePref();
    for (const cell of node.querySelectorAll('.numcell')) {
      if (cell.dataset.kind === 'front' || cell.dataset.kind === 'back') cell.dataset.state = '';
    }
    ctx.toast('已清空筛选');
  });

  ctx.register('gen', async (data, target) => {
    target.disabled = true;
    target.textContent = '生成中…';
    try {
      const filters = {
        excludeFront: pref.excludeFront,
        excludeBack: pref.excludeBack,
        mustFront: pref.mustFront,
        mustBack: pref.mustBack,
        sumMin: pref.sumMin === '' ? null : pref.sumMin,
        sumMax: pref.sumMax === '' ? null : pref.sumMax,
        oddMin: pref.oddMin === '' ? null : pref.oddMin,
        oddMax: pref.oddMax === '' ? null : pref.oddMax,
        maxConsecutive: pref.maxConsecutive === '' ? null : pref.maxConsecutive,
        maxRepeatLast: pref.maxRepeatLast === '' ? null : pref.maxRepeatLast,
      };
      const res = await ctx.api.generate({
        strategy: pref.strategy,
        count: pref.count,
        window: pref.window,
        filters,
        append: cfg.append && pref.append,
        multiple: pref.multiple,
      });
      results = res;
      lastGenerateError = null;
      refreshResults();
      ctx.toast(res.shortfall ? `生成 ${res.count}/${res.requested} 注` : `生成 ${res.count} 注`);
    } catch (err) {
      lastGenerateError = err.message;
      refreshResults();
    } finally {
      target.disabled = false;
      target.textContent = '生成号码';
    }
  });

  async function saveOne(front, back) {
    if (!ctx.requireLogin('#/pick')) return false;
    const issue = overview.nextDraw?.issue || overview.latest?.issue || null;
    await ctx.api.saveTicket({
      front,
      back,
      append: cfg.append && pref.append,
      multiple: pref.multiple,
      issue,
    });
    return true;
  }

  ctx.register('save-ticket', async (data) => {
    const front = data.front.split(',').map(Number);
    const back = data.back.split(',').map(Number);
    const ok = await saveOne(front, back);
    if (ok) ctx.toast(`已保存到「${ctx.state.user.username}」的号码本`);
  });

  ctx.register('save-all', async (data, target) => {
    if (!results?.tickets?.length) return;
    if (!ctx.requireLogin('#/pick')) return;
    target.disabled = true;
    target.textContent = '保存中…';
    let saved = 0;
    try {
      for (const t of results.tickets) {
        try {
          if (await saveOne(t.front, t.back)) saved += 1;
        } catch (err) {
          if (err.needLogin) throw err;
          ctx.toast(err.message);
        }
      }
      ctx.toast(`已保存 ${saved} 注到「${ctx.state.user.username}」`);
    } finally {
      target.disabled = false;
      target.textContent = '全部保存';
    }
  });

  ctx.register('copy-ticket', async (data) => {
    const text = `${data.front.split(',').map((n) => pad2(n)).join(' ')} + ${data.back
      .split(',')
      .map((n) => pad2(n))
      .join(' ')}`;
    try {
      await navigator.clipboard.writeText(text);
      ctx.toast('已复制号码');
    } catch {
      ctx.toast('复制失败，请手动记录');
    }
  });

  ctx.register('copy-combo', async () => {
    try {
      await navigator.clipboard.writeText(comboText());
      ctx.toast('已复制投注单');
    } catch {
      ctx.toast('复制失败');
    }
  });

  return {
    node,
    title: '选号',
    sub: draw ? `参考 ${overview.stats.draws} 期数据 · 最新第 ${draw.issue} 期` : '',
  };
}
