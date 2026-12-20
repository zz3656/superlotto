// 规则与玩法内容：内嵌在开奖页底部展示，不再单独占用一个页面。
import { h, fmtInt, fmtPct, fmtOneIn } from './util.js';
import { panel, section, row, badge, notice } from './ui.js';

function playPanel(play) {
  return panel(
    h`<div class="rows">
      ${row(play.frontName || '前区', `01—${play.frontRange[1]} 中选 ${play.frontPick} 个`)}
      ${row(play.backName || '后区', `01—${play.backRange[1]} 中选 ${play.backPick} 个`)}
      ${row('基本投注', `${play.basePrice} 元 / 注`)}
      ${play.append ? row('追加投注', `每注 +${play.appendPrice} 元（仅浮动奖加奖 80%）`) : ''}
      ${row('开奖时间', play.drawDays)}
      ${row('倍数', `${play.multipleRange[0]}—${play.multipleRange[1]} 倍`)}
      ${row('单张上限', play.append
        ? `基本 ${fmtInt(play.maxPerTicket)} 元 / 含追加 ${fmtInt(play.maxPerTicketWithAppend)} 元`
        : `${fmtInt(play.maxPerTicket)} 元`)}
      ${row('兑奖期限', `开奖之日起 ${play.claimWindowDays} 个自然日`)}
    </div>`
  );
}

function prizeTable(rules, game) {
  const isSsq = game === 'ssq';
  return h`<div class="stack-sm">
    <div class="cluster" style="gap:6px">
      ${badge(rules.activeLabel, 'front')}
      <span class="faint" style="font-size:var(--fs-xs)">
        ${isSsq ? '一、二等奖浮动；三至六等奖固定' : '奖金两列：奖池 < 8 亿 / ≥ 8 亿'}
      </span>
    </div>
    <div class="rows">
      ${rules.levels.map((level) => {
        let amountText;
        if (level.floating) {
          if (isSsq) amountText = '浮动 · 单注封顶 500 万元';
          else amountText = level.level === 1 ? '浮动 · 基本最高 1000 万' : '浮动 · 单注封顶 500 万';
        } else if (level.specialOnly) {
          amountText = `${fmtInt(level.fixedLow)} 元（特别规定期间）`;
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
    ${rules.note ? notice(h`<span>${rules.note}</span>`) : ''}
    ${!isSsq && rules.poolThreshold
      ? notice(
          h`<span>奖池达到或超过 <strong>8 亿元</strong>时，三至七等奖按右列上浮档计付；一、二等奖奖金总额单期各自封顶 1 亿元。</span>`
        )
      : ''}
  </div>`;
}

function probTable(rules, game) {
  const isSsq = game === 'ssq';
  return panel(
    h`<div class="stack-sm">
      <div class="rows">
        ${rules.levels.map((level) =>
          row(
            h`<span class="cluster" style="gap:6px">
              <span style="min-width:46px; font-weight:600; color:var(--ink)">${level.name}</span>
              <span class="faint num" style="font-size:var(--fs-xs)">${level.conditionsText}</span>
              ${level.specialOnly ? badge('特别规定期间') : ''}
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
        ${isSsq
          ? `单注号码总数 C(33,6) × C(16,1) = ${fmtInt(rules.totalCombos)} 种，各组合等概率。`
          : `单注号码总数 C(35,5) × C(12,2) = ${fmtInt(rules.totalCombos)} 种，各组合等概率。`}
        任意奖级中奖概率 ${fmtPct(rules.winProbability, 3)}${isSsq ? '（不含仅在特别规定期间有效的福运奖）' : ''}。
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

function rulesSections(data) {
  const { rules, play, game } = data;
  const isSsq = game === 'ssq';

  return h`<div class="stack" style="gap:var(--sp-5)">
    ${section('怎么玩', playPanel(play))}

    ${section('奖级与奖金', prizeTable(rules, game), rules.effective)}

    ${isSsq
      ? section('特别规定（2026 版新增）', panel(
          h`<div class="stack-sm">
            <p class="muted" style="font-size:var(--fs-sm)">
              奖池达到或超过 <strong>15 亿元</strong>起执行特别规定，直至某期开奖后奖池低于 <strong>3 亿元</strong>时停止：
            </p>
            <div class="rows">
              ${row('福运奖', '命中任意 3 个红球（蓝球不中）= 5 元')}
              ${row('一等奖', '单期奖金总额封顶 1 亿元')}
              ${row('二等奖', '单期奖金总额封顶 7000 万元')}
              ${row('一等奖保底', '低于二等奖单注两倍且低于 500 万时补足，最高 500 万')}
            </div>
            <p class="faint" style="font-size:var(--fs-xs)">
              官方历史数据中特别规定执行期间为第 2026014 期至第 2026075 期（2026-02-01 至 2026-07-02 开奖），
              第 2026076 期起停止。每期是否执行以官方该期公布的福运奖为准。
            </p>
          </div>`
        ))
      : section('追加投注', panel(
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

    ${section('中奖概率', probTable(rules, game))}

    ${section('返奖率', panel(
      h`<div class="stack-sm">
        <div class="rows">
          ${row('销售总额分配', '奖金 51% · 发行费 13% · 公益金 36%')}
          ${row('其中当期奖金', '49%（另 2% 进调节基金）')}
          ${row('固定奖期望', `${rules.fixedEv.toFixed(2)} 元 / 每注 2 元`, { strong: true })}
          ${isSsq
            ? row('固定奖期望（含福运奖）', `${rules.fixedEvHigh.toFixed(2)} 元 / 每注 2 元（特别规定期间）`)
            : row('固定奖期望（≥8 亿档）', `${rules.fixedEvHigh.toFixed(2)} 元 / 每注 2 元`)}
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
          ${row('兑奖', `开奖之日起 ${play.claimWindowDays} 个自然日内，持中奖彩票到指定地点兑奖`)}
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
      ${isSsq
        ? '规则依据：中国福利彩票发行管理中心《中国福利彩票双色球游戏规则》（2026-01-29 发布）；固定奖 3000 / 200 / 10 / 5 元与官方历史数据逐期核对。开奖/停售时间（周二、四、日 21:15 开奖，20:00 停售）为公开开奖安排，具体以官方公告为准。开奖数据来自中国福利彩票官网（cwl.gov.cn）官方接口。'
        : '规则依据：国家体育总局体育彩票管理中心《中国体育彩票超级大乐透游戏规则》（2026 年 1 月 16 日公告，财综〔2025〕51 号，自第 26014 期起执行）；历史期次按 2019 版 / 2007 版规则判定。开奖数据来自中国体彩网官方接口，固定奖金额已与官方历史数据逐期核对。'}
    </p>
  </div>`;
}

/** 开奖页底部的折叠规则块；内容按当前彩种随 /api/rules 返回 */
export function rulesBlock(data) {
  const { rules } = data;
  return h`<details class="disclosure rules-disclosure" id="rules">
    <summary>
      <span class="stack-sm" style="gap:2px; text-align:left">
        <span>规则与玩法</span>
        <span class="faint" style="font-size:var(--fs-xs); font-weight:450">${rules.activeLabel}</span>
      </span>
    </summary>
    <div class="disclosure-body">
      ${rulesSections(data)}
    </div>
  </details>`;
}
