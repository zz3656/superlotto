import { h, el, fmtInt, fmtPct, fmtOneIn } from '../util.js';
import { panel, section, row, badge, notice } from '../ui.js';

export const title = '规则';

function playPanel(play) {
  return panel(
    h`<div class="rows">
      ${row('前区', `01—${play.frontRange[1]} 中选 ${play.frontPick} 个`)}
      ${row('后区', `01—${play.backRange[1]} 中选 ${play.backPick} 个`)}
      ${row('基本投注', `${play.basePrice} 元 / 注`)}
      ${row('追加投注', `每注 +${play.appendPrice} 元（仅浮动奖加奖 80%）`)}
      ${row('开奖时间', play.drawDays)}
      ${row('倍数', `${play.multipleRange[0]}—${play.multipleRange[1]} 倍`)}
      ${row('单张上限', `基本 ${fmtInt(play.maxPerTicket)} 元 / 含追加 ${fmtInt(play.maxPerTicketWithAppend)} 元`)}
      ${row('兑奖期限', `开奖之日起 ${play.claimWindowDays} 个自然日`)}
    </div>`
  );
}

function prizeTable(rules) {
  const threshold = rules.poolThreshold;
  return h`<div class="stack-sm">
    <div class="cluster" style="gap:6px">
      ${badge(rules.activeLabel, 'front')}
      <span class="faint" style="font-size:var(--fs-xs)">奖金两列：奖池 < 8 亿 / ≥ 8 亿</span>
    </div>
    <div class="rows">
      ${rules.levels.map((level) => {
        let amountText;
        if (level.floating) {
          amountText = level.level === 1 ? '浮动 · 基本最高 1000 万' : '浮动 · 单注封顶 500 万';
        } else if (level.fixedHigh != null) {
          amountText = `${fmtInt(level.fixedLow)} / ${fmtInt(level.fixedHigh)} 元`;
        } else {
          amountText = `${fmtInt(level.fixedLow)} 元`;
        }
        return row(
          h`<span class="cluster" style="gap:6px">
            <span style="min-width:46px; font-weight:600; color:var(--ink)">${level.name}</span>
            <span class="faint num" style="font-size:var(--fs-xs)">${level.conditionsText}</span>
          </span>`,
          h`<span>${amountText}</span>`
        );
      })}
    </div>
    ${threshold
      ? notice(
          h`<span>奖池达到或超过 <strong>8 亿元</strong>时，三至七等奖按右列上浮档计付；一、二等奖奖金总额单期各自封顶 1 亿元。</span>`
        )
      : ''}
  </div>`;
}

function probTable(rules) {
  return panel(
    h`<div class="stack-sm">
      <div class="rows">
        ${rules.levels.map((level) =>
          row(
            h`<span class="cluster" style="gap:6px">
              <span style="min-width:46px; font-weight:600; color:var(--ink)">${level.name}</span>
              <span class="faint num" style="font-size:var(--fs-xs)">${level.conditionsText}</span>
            </span>`,
            h`<span class="num">${fmtOneIn(level.oneIn)}</span>`
          )
        )}
        ${row(
          h`<span style="font-weight:600; color:var(--ink)">任意奖级</span>`,
          h`<span class="num">${fmtOneIn(rules.winOneIn)}</span>`,
          { strong: true }
        )}
      </div>
      <p class="footnote">
        单注号码总数 C(35,5) × C(12,2) = ${fmtInt(rules.totalCombos)} 种，各组合等概率。
        任意奖级中奖概率 ${fmtPct(rules.winProbability, 3)}。
      </p>
    </div>`
  );
}

function versionsPanel(rules) {
  return panel(
    h`<div class="stack" style="gap:var(--sp-3)">
      ${rules.versions.map(
        (v, i) => h`<div class="stack-sm" style="gap:2px">
          <div class="cluster" style="gap:6px">
            <span style="font-weight:600">${v.label}</span>
            ${v.key === rules.active ? badge('正在使用', 'good') : ''}
          </div>
          <span class="faint" style="font-size:var(--fs-xs)">${v.effective}</span>
          <span class="faint" style="font-size:var(--fs-xs)">${v.note}</span>
          ${i < rules.versions.length - 1 ? h`<hr class="divider" style="margin-top:10px" />` : ''}
        </div>`
      )}
    </div>`
  );
}

export async function render(ctx) {
  const { rules, play } = await ctx.api.rules();

  const node = el(h`<div class="stack" style="gap:var(--sp-5)">
    ${section('怎么玩', playPanel(play))}

    ${section('奖级与奖金', prizeTable(rules), rules.effective)}

    ${section('追加投注', panel(
      h`<div class="stack-sm">
        <p class="muted" style="font-size:var(--fs-sm)">
          每注在基本投注 2 元之外多花 1 元，<strong>只加浮动奖</strong>（一、二等奖）：
          追加投注单注奖金 = 当期基本投注对应单注奖金的 <strong>${Math.round(rules.appendFloatingRate * 100)}%</strong>。
          固定奖（三至七等奖）不会因为追加而多拿。
        </p>
        <div class="rows">
          ${row('一等奖基本', '最高 1000 万元')}
          ${row('一等奖追加', '最高 1800 万元（1000 万 + 800 万）')}
          ${row('二等奖', '浮动，单注封顶 500 万元')}
        </div>
        <p class="faint" style="font-size:var(--fs-xs)">
          结论：追加是「加 50% 的钱，只买到浮动奖 +80%」，值不值取决于你买的号码是否可能中一、二等奖。
        </p>
      </div>`
    ))}

    ${section('中奖概率', probTable(rules))}

    ${section('返奖率', panel(
      h`<div class="stack-sm">
        <div class="rows">
          ${row('销售总额分配', '奖金 51% · 发行费 13% · 公益金 36%')}
          ${row('其中当期奖金', '49%（另 2% 进调节基金）')}
          ${row('固定奖期望', `${rules.fixedEv.toFixed(2)} 元 / 每注 2 元`, { strong: true })}
          ${row('固定奖期望（≥8 亿档）', `${rules.fixedEvHigh.toFixed(2)} 元 / 每注 2 元`)}
        </div>
        <p class="faint" style="font-size:var(--fs-xs)">
          长期看，每投入 2 元期望回收约 1 元（官方返奖率约 49%–51%，含奖池滚存）。这是规则决定的，任何选号方法都改变不了。
        </p>
      </div>`
    ))}

    ${section('规则版本', versionsPanel(rules))}

    ${section('兑奖与注意', panel(
      h`<div class="stack-sm">
        <div class="rows">
          ${row('兑奖', '开奖之日起 60 个自然日内，持中奖彩票到指定地点兑奖')}
          ${row('兼中兼得', '同一注只兑付最高奖级，不兼中兼得')}
          ${row('年龄限制', '不得向未成年人销售彩票或兑付奖金')}
          ${row('休市', '春节等休市期间暂停销售与开奖，以官方公告为准')}
        </div>
      </div>`
    ))}

    ${notice(
      h`<span><strong>理性购彩声明。</strong>本工具只做三件事：展示官方开奖数据、按期号套用对应规则版本验票、按你设定的条件生成号码。
      它<strong>不能</strong>预测开奖结果，<strong>不提高</strong>中奖概率，也不构成任何投注建议。彩票是娱乐支出，请在自己能承受的范围内参与。</span>`
    )}

    <p class="footnote">
      规则依据：国家体育总局体育彩票管理中心《中国体育彩票超级大乐透游戏规则》（2026 年 1 月 16 日公告，
      财综〔2025〕51 号，自第 26014 期起执行）；历史期次按 2019 版 / 2007 版规则判定。
      开奖数据来自中国体彩网官方接口，固定奖金额已与官方历史数据逐期核对。
    </p>
  </div>`);

  return { node, title: '规则', sub: rules.activeLabel };
}
