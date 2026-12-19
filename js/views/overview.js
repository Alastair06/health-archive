/* 视图一：健康总览（异常分层标尺、重点指标走势墙、批次档案与随访影像） */
import { STATUS_META, state } from "../state.js";
import {
  $,
  $$,
  apiFetch,
  esc,
  isTabletOrBelow,
  navActions,
  openDrawer,
  renderDeltaText,
  renderStatusBadge,
  showToast,
} from "../utils.js";

function buildSparkSvg(series) {
  const nums = series.filter((p) => p.val !== null && p.val !== undefined);
  if (!nums.length) return '<div class="sec-sub">暂无数值点</div>';
  const w = 280;
  const h = 76;
  const padX = 12;
  const padY = 12;
  const vals = nums.map((p) => Number(p.val));
  const rLows = nums.map((p) => p.ref_low).filter((v) => v !== null && v !== undefined);
  const rHighs = nums.map((p) => p.ref_high).filter((v) => v !== null && v !== undefined);
  const minRef = rLows.length ? rLows[rLows.length - 1] : null;
  const maxRef = rHighs.length ? rHighs[rHighs.length - 1] : null;

  const minV = Math.min(...vals, ...(minRef !== null ? [minRef] : []));
  const maxV = Math.max(...vals, ...(maxRef !== null ? [maxRef] : []));
  const span = maxV - minV || 1;
  const yOf = (v) => h - padY - ((v - minV) / span) * (h - padY * 2);

  let bandSvg = "";
  if (minRef !== null && maxRef !== null) {
    const yTop = yOf(maxRef);
    const yBot = yOf(minRef);
    bandSvg = `<rect x="${padX}" y="${Math.min(yTop, yBot).toFixed(1)}" width="${w - padX * 2}" height="${Math.max(4, Math.abs(yBot - yTop)).toFixed(1)}" fill="rgba(16,185,129,0.12)" rx="3"/>`;
  }

  const pts = nums.map((p, i) => {
    const x = nums.length === 1 ? w / 2 : padX + (i / (nums.length - 1)) * (w - padX * 2);
    const y = yOf(Number(p.val));
    const color = (STATUS_META[p.status] || { color: "#1177E4" }).color;
    return { x, y, color };
  });

  const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const dots = pts
    .map(
      (p) =>
        `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="${p.color}" stroke="#FFFFFF" stroke-width="1.5"/>`
    )
    .join("");

  return `<svg class="spark-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    ${bandSvg}
    ${pts.length > 1 ? `<polyline fill="none" stroke="#1177E4" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${poly}"/>` : ""}
    ${dots}
  </svg>`;
}

function buildMiniRulerHtml(item, color) {
  const val = item.std_value;
  const low = item.ref_low;
  const high = item.ref_high;
  if (
    val === null ||
    val === undefined ||
    low === null ||
    low === undefined ||
    high === null ||
    high === undefined ||
    high <= low
  ) {
    return "";
  }
  const minPlot = Math.min(low, val) - Math.max(0.5, (high - low) * 0.25);
  const maxPlot = Math.max(high, val) + Math.max(0.5, (high - low) * 0.25);
  const span = Math.max(0.01, maxPlot - minPlot);
  const safeLeft = Math.max(0, Math.min(100, ((low - minPlot) / span) * 100));
  const safeWidth = Math.max(4, Math.min(100 - safeLeft, ((high - low) / span) * 100));
  const dotPos = Math.max(2, Math.min(98, ((val - minPlot) / span) * 100));
  return `<div class="mini-ruler" aria-hidden="true">
    <div class="mini-ruler-safe" style="left:${safeLeft.toFixed(1)}%;width:${safeWidth.toFixed(1)}%;"></div>
    <div class="mini-ruler-dot" style="left:${dotPos.toFixed(1)}%;background:${color};"></div>
  </div>`;
}

function formatCompactRef(x) {
  if (x.indicator_code === "LDL_C") return "低危<3.4 / 高危<2.6";
  const rt = (x.ref_text || "").trim();
  if (rt && rt.length <= 20) return rt;
  if (x.ref_low !== null && x.ref_low !== undefined && x.ref_high !== null && x.ref_high !== undefined) {
    return `${x.ref_low}-${x.ref_high}`;
  }
  return rt ? `${rt.slice(0, 18)}...` : "-";
}

export async function handleTogglePin(code) {
  try {
    await apiFetch("/api/pins/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ member_id: state.memberId, indicator_code: code }),
    });
    state.overview = null;
    state.trends = null;
    await navActions.loadCurrentTab();
    showToast("已更新重点置顶设置", "ok");
  } catch (err) {
    showToast(err.message, "err");
  }
}

export async function openBatchDrawer(reportId) {
  openDrawer('<div class="skeleton"></div>');
  try {
    const d = await apiFetch(`/api/reports/${reportId}`);
    const r = d.report;
    openDrawer(`
      <div class="panel-head drawer-head-sticky">
        <div>
          <h2 class="panel-title">${esc(r.checkup_label)} 完整检验单</h2>
          <div class="sec-sub">${esc(r.checkup_date)} / ${esc(r.hospital)} / 共 ${d.indicators.length} 项检验</div>
        </div>
        <button type="button" class="btn btn-sm" id="drawer-close-btn">关闭</button>
      </div>

      ${
        r.overall_summary
          ? `<details style="margin-bottom:16px;border:1px solid var(--blue-4);background:var(--blue-2);border-radius:12px;padding:10px 14px;">
              <summary style="cursor:pointer;font-weight:700;color:var(--slate-12);">总检结论摘要（点击展开）</summary>
              <pre style="white-space:pre-wrap;font-family:inherit;font-size:14px;color:var(--slate-11);margin:8px 0 0;line-height:1.6;">${esc(r.overall_summary)}</pre>
            </details>`
          : ""
      }

      ${
        d.imagings.length
          ? `<div style="margin-bottom:18px;">
              <h3 style="font-size:16px;margin:0 0 8px;">影像检查结论 (${d.imagings.length}项)</h3>
              ${d.imagings
                .map(
                  (im) => `<div style="padding:10px 12px;border:1px solid var(--slate-4);border-radius:10px;margin-bottom:8px;background:var(--slate-2);">
                    <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
                      <strong>${esc(im.organ)}</strong>
                      <span class="badge st-neutral">${esc(im.modality)}</span>
                      ${im.grade_label ? `<span class="badge st-borderline_high">${esc(im.grade_label)}</span>` : ""}
                      ${im.max_diameter_mm ? `<span class="badge st-high">${im.max_diameter_mm} mm</span>` : ""}
                    </div>
                    <div style="font-size:15px;">${esc(im.conclusion_text)}</div>
                  </div>`
                )
                .join("")}
            </div>`
          : ""
      }

      <h3 style="font-size:16px;margin:0 0 8px;">检验指标明细（异常项优先置顶）</h3>
      <div class="desktop-table-wrap">
        <table class="data-table">
          <thead><tr><th>指标名称</th><th>结果值</th><th>参考范围</th><th>判定</th></tr></thead>
          <tbody>
            ${d.indicators
              .map(
                (rec) => `<tr>
                  <td><strong>${esc(rec.canonical_name)}</strong><div class="sec-sub">${esc(rec.category)}</div></td>
                  <td class="mono">${esc(rec.std_value !== null && rec.std_value !== undefined ? rec.std_value : rec.raw_value_text)} ${esc(rec.std_unit || rec.raw_unit || "")}</td>
                  <td class="sec-sub mono">${esc(rec.ref_text || "-")}</td>
                  <td>${renderStatusBadge(rec.computed_status)}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
      <div class="mobile-cards">
        ${d.indicators
          .map(
            (rec) => `<div class="mobile-card-item">
              <div class="mobile-card-head">
                <div>
                  <strong style="color:var(--slate-12);">${esc(rec.canonical_name)}</strong>
                  <div class="sec-sub">${esc(rec.category)}</div>
                </div>
                ${renderStatusBadge(rec.computed_status)}
              </div>
              <div class="mobile-card-kv">
                <span class="mono" style="font-weight:700;color:var(--slate-12);">${esc(rec.std_value !== null && rec.std_value !== undefined ? rec.std_value : rec.raw_value_text)} ${esc(rec.std_unit || rec.raw_unit || "")}</span>
                <span class="sec-sub mono">参考 ${esc(rec.ref_text || "-")}</span>
              </div>
            </div>`
          )
          .join("")}
      </div>
    `);
  } catch (err) {
    openDrawer(
      `<div class="callout callout-warn"><span>读取批次失败：${esc(err.message)}</span><button type="button" class="btn btn-sm" id="drawer-close-btn">关闭</button></div>`
    );
  }
}

export function renderOverview() {
  const ov = state.overview;
  const m = ov.member;
  const st = ov.stratified;
  const latestBatch = ov.batches[0];
  const priorList = st.prior_unretested || [];
  const ws = $("#workspace");

  const stratTabs = [
    { key: "persistent", items: st.persistent },
    { key: "new_onset", items: st.new_onset },
    { key: "improved", items: st.improved },
  ];
  if (!state.overviewStratTab || !stratTabs.some((t) => t.key === state.overviewStratTab)) {
    const firstNonEmpty = stratTabs.find((t) => t.items.length > 0);
    state.overviewStratTab = firstNonEmpty ? firstNonEmpty.key : "persistent";
  }
  const activeStratTab = state.overviewStratTab;

  const renderStratCol = (tabKey, title, badgeCls, items, emptyTxt) => {
    const isExpanded = Boolean(state.overviewStratExpanded[tabKey]);
    const rowsHtml = items.length
      ? items
          .map((x, idx) => {
            const color = (STATUS_META[x.computed_status] || { color: "#0F172A" }).color;
            const valTxt =
              x.std_value !== null && x.std_value !== undefined ? `${x.std_value} ${x.std_unit || ""}` : x.raw_value_text;
            const hideExtra = !isExpanded && idx >= 6 ? "strat-extra-hidden" : "";
            return `<button type="button" class="anom-row js-jump-ind ${hideExtra}" style="--anom-bar:${color};" data-code="${esc(x.indicator_code)}">
              <div class="anom-row-top">
                <span class="anom-name">${esc(x.canonical_name)}</span>
                <span class="badge ${STATUS_META[x.computed_status]?.cls || "st-neutral"}">${x.streak ? `连续${x.streak}次 ` : ""}${esc(STATUS_META[x.computed_status]?.label || "")}</span>
              </div>
              <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0;">
                <span class="mono" style="font-size:15px;font-weight:700;color:${color};">${esc(valTxt)}</span>
                <span class="sec-sub mono" style="font-size:13px;">参考 ${esc(formatCompactRef(x))}</span>
              </div>
              ${buildMiniRulerHtml(x, color)}
              <div style="display:flex;justify-content:space-between;align-items:center;margin-top:3px;">
                <span>${renderDeltaText(x.std_value, x.prev_value) || '<span class="sec-sub">首次记录</span>'}</span>
                <span class="mob-trend-txt" style="font-size:13px;font-weight:600;color:var(--blue-9);">看趋势</span>
                <span class="mob-chev" aria-hidden="true">›</span>
              </div>
            </button>`;
          })
          .join("")
      : `<div class="sec-sub" style="padding:18px 8px;text-align:center;">${esc(emptyTxt)}</div>`;

    const moreBtnHtml =
      items.length > 6 && !isExpanded
        ? `<button type="button" class="btn btn-sm strat-more-btn js-strat-more" data-strat="${tabKey}">展开剩余 ${items.length - 6} 项</button>`
        : "";

    return `<div class="stratified-col ${tabKey === activeStratTab ? "is-active" : ""}">
      <div class="stratified-col-head">
        <span>${esc(title)}</span>
        <span class="badge ${badgeCls}">${items.length} 项</span>
      </div>
      <div class="stratified-col-list">${rowsHtml}</div>
      ${moreBtnHtml}
    </div>`;
  };

  ws.innerHTML = `
    <div class="callout" style="margin-bottom:16px;">
      <div>
        <strong style="font-size:18px;color:var(--slate-12);">${esc(m.name)} 健康总览</strong>
        <span class="sec-sub" style="margin-left:10px;">
          已归档 ${ov.batches.length} 次体检${latestBatch ? ` / 最近：${esc(latestBatch.checkup_date)} (${esc(latestBatch.hospital)})` : ""}
        </span>
      </div>
      <div class="stat-strip">
        <span class="stat-chip">持续关注 <strong>${st.persistent.length}</strong></span>
        <span class="stat-chip">本次新发 <strong>${st.new_onset.length}</strong></span>
        <span class="stat-chip">改善正常 <strong>${st.improved.length}</strong></span>
        <button type="button" class="btn btn-sm btn-soft-blue" id="btn-go-matrix">切换历年全景横表</button>
      </div>
    </div>

    <section class="panel" style="margin-bottom:20px;padding:18px 20px;" aria-label="最近体检异常分层清单">
      <div class="panel-head" style="margin-bottom:12px;">
        <div>
          <h2 class="panel-title">最近体检异常分层清单</h2>
          <div class="sec-sub mob-hide-sub">聚焦最近一次复查变化，横向标尺绿条为参考区间，点击任意项目穿透历年趋势</div>
        </div>
        ${latestBatch ? `<span class="badge st-neutral">最近批次：${esc(latestBatch.checkup_date)}</span>` : ""}
      </div>

      <div class="strat-mobile-tabs" role="tablist" aria-label="异常分层切换">
        <button type="button" class="strat-tab-btn ${activeStratTab === "persistent" ? "active" : ""}" data-strat-tab="persistent">持续异常 (${st.persistent.length})</button>
        <button type="button" class="strat-tab-btn ${activeStratTab === "new_onset" ? "active" : ""}" data-strat-tab="new_onset">本次新发 (${st.new_onset.length})</button>
        <button type="button" class="strat-tab-btn ${activeStratTab === "improved" ? "active" : ""}" data-strat-tab="improved">已改善 (${st.improved.length})</button>
      </div>

      <div class="stratified-grid">
        ${renderStratCol("persistent", "持续异常及逼近", "st-high", st.persistent, "暂无连续异常指标")}
        ${renderStratCol("new_onset", "本次新发提示", "st-borderline_high", st.new_onset, "本次无新发偏离指标")}
        ${renderStratCol("improved", "已改善回归正常", "st-normal", st.improved, "暂无新近转正常指标")}
      </div>

      ${
        priorList.length
          ? `<details class="sub-callout-details warn" ${isTabletOrBelow() ? "" : "open"}>
              <summary>往期曾异常（最新批次未复查 ${priorList.length} 项）</summary>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">
                ${priorList
                  .map(
                    (p) => `<button type="button" class="btn btn-sm js-jump-ind" data-code="${esc(p.indicator_code)}" style="height:32px;padding:0 10px;font-size:13px;">
                      ${esc(p.canonical_name)} (${esc(p.checkup_date.slice(0, 4))})
                    </button>`
                  )
                  .join("")}
              </div>
            </details>`
          : ""
      }

      ${
        st.protective.length
          ? `<details class="sub-callout-details" ${isTabletOrBelow() ? "" : "open"}>
              <summary>已排除保护性偏高指标（不触发红色告警，共 ${st.protective.length} 项）</summary>
              <div style="margin-top:8px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
                ${st.protective
                  .map(
                    (p) =>
                      `<button type="button" class="btn btn-sm js-jump-ind" data-code="${esc(p.indicator_code)}" style="height:32px;padding:0 10px;font-size:13px;color:var(--blue-9);">${esc(p.canonical_name)} (${esc(p.raw_value_text)} ${esc(p.std_unit)})</button>`
                  )
                  .join("")}
                <span class="sec-sub">越高越有利保护性免疫指标</span>
              </div>
            </details>`
          : ""
      }
    </section>

    <div class="asymmetric-layout">
      <section class="panel" style="padding:18px 20px;">
        <div class="panel-head" style="margin-bottom:14px;">
          <div>
            <h2 class="panel-title">重点关注指标走势墙 (${ov.pinned_cards.length}项置顶)</h2>
            <div class="sec-sub mob-hide-sub">点击指标名称进入完整互动折线，浅绿底带为参考范围</div>
          </div>
        </div>
        <div class="pinned-grid">
          ${
            ov.pinned_cards.length
              ? ov.pinned_cards
                  .map((card) => {
                    const last = card.latest;
                    const valStr = last.std_value !== null && last.std_value !== undefined ? last.std_value : last.raw_value_text;
                    return `<article class="pinned-card">
                      <div class="pinned-card-head">
                        <button type="button" class="pinned-title-btn js-jump-ind" data-code="${esc(card.indicator_code)}">
                          ${esc(card.canonical_name)}
                        </button>
                        ${state.isStatic ? "" : `<button type="button" class="btn btn-sm js-toggle-pin" data-code="${esc(card.indicator_code)}" title="取消总览置顶">已置顶</button>`}
                      </div>
                      <div class="pinned-val-row">
                        <span class="pinned-big-val">${esc(valStr)}</span>
                        <span class="sec-sub">${esc(card.std_unit || "")}</span>
                        ${renderStatusBadge(last.computed_status)}
                      </div>
                      ${buildSparkSvg(card.series)}
                      <div style="display:flex;justify-content:space-between;" class="sec-sub">
                        <span>收录 ${card.series.length} 期</span>
                        <span>${esc(last.checkup_date)}</span>
                      </div>
                    </article>`;
                  })
                  .join("")
              : '<p class="sec-sub">尚未置顶重点指标，可在「指标趋势」中勾选置顶。</p>'
          }
        </div>
      </section>

      <div style="display:flex;flex-direction:column;gap:20px;">
        <div class="panel" style="padding:18px 20px;">
          <div class="panel-head" style="margin-bottom:12px;">
            <h2 class="panel-title">体检历程档案</h2>
            <span class="sec-sub">点击查阅完整检验单</span>
          </div>
          <div>
            ${
              ov.batches.length
                ? ov.batches
                    .map(
                      (b) => `<div class="batch-row js-open-batch" data-report-id="${b.id}" role="button" tabindex="0">
                        <div>
                          <div style="font-weight:700;color:var(--slate-12);">${esc(b.checkup_label)}</div>
                          <div class="sec-sub">${esc(b.checkup_date)} / ${esc(b.hospital)}</div>
                        </div>
                        <div style="display:flex;align-items:center;gap:8px;">
                          <span class="badge st-neutral">${Number(b.indicator_count || 0)} 项</span>
                        </div>
                      </div>`
                    )
                    .join("")
                : '<p class="sec-sub">暂无体检批次，请前往「报告录入」导入。</p>'
            }
          </div>
        </div>

        <div class="panel" style="padding:18px 20px;">
          <div class="panel-head" style="margin-bottom:12px;">
            <h2 class="panel-title">重点随访影像摘录</h2>
            <button type="button" class="btn btn-sm" id="btn-go-imaging">进入影像</button>
          </div>
          <div>
            ${
              ov.imaging_highlights.length
                ? ov.imaging_highlights
                    .map(
                      (im) => `<div class="batch-row js-jump-organ" data-organ="${esc(im.organ)}">
                        <div>
                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:3px;">
                            <strong style="color:var(--slate-12);">${esc(im.organ)}</strong>
                            <span class="badge st-neutral">${esc(im.modality)}</span>
                            ${im.grade_label ? `<span class="badge st-borderline_high">${esc(im.grade_label)}</span>` : ""}
                            ${im.max_diameter_mm ? `<span class="badge st-high">${im.max_diameter_mm} mm</span>` : ""}
                          </div>
                          <div class="sec-sub">${esc(im.conclusion_text)}</div>
                        </div>
                      </div>`
                    )
                    .join("")
                : '<p class="sec-sub">暂无阳性随访影像记录。</p>'
            }
          </div>
        </div>
      </div>
    </div>
  `;

  $$(".strat-tab-btn", ws).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.overviewStratTab = btn.dataset.stratTab;
      renderOverview();
    });
  });
  $$(".js-strat-more", ws).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.overviewStratExpanded[btn.dataset.strat] = true;
      renderOverview();
    });
  });
  $("#btn-go-matrix")?.addEventListener("click", () => navActions.setActiveTab("trends", { trendsSubView: "matrix" }));
  $("#btn-go-imaging")?.addEventListener("click", () => navActions.setActiveTab("imaging"));
  $$(".js-jump-ind", ws).forEach((el) => {
    el.addEventListener("click", () =>
      navActions.setActiveTab("trends", { trendsSubView: "curve", selectedCode: el.dataset.code })
    );
  });
  $$(".js-jump-organ", ws).forEach((el) => {
    el.addEventListener("click", () => navActions.setActiveTab("imaging", { selectedOrgan: el.dataset.organ }));
  });
  $$(".js-open-batch", ws).forEach((el) => {
    el.addEventListener("click", () => openBatchDrawer(Number(el.dataset.reportId)));
  });
  $$(".js-toggle-pin", ws).forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await handleTogglePin(btn.dataset.code);
    });
  });
}
