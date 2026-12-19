/* 视图二：指标趋势工作区（曲线/横表切换、保留滚动位置、行内改值及不等号检出限标注） */
import { POLARITY_ZH, STATUS_META, state } from "../state.js";
import {
  $,
  $$,
  apiFetch,
  closeMobilePicker,
  destroyCharts,
  disposeChartKey,
  esc,
  formatCompactDateLabel,
  isMobileViewport,
  navActions,
  openMobilePicker,
  registerChart,
  registerResizeObserver,
  renderDeltaText,
  renderStatusBadge,
  showToast,
} from "../utils.js";
import { renderCompareToolbarAndChart } from "./compare.js";
import { renderPanoramicMatrixView } from "./matrix.js";
import { handleTogglePin } from "./overview.js";

export async function renderTrendsWorkspace() {
  const ws = $("#workspace");
  ws.innerHTML = `
    <div class="panel trends-head-panel" style="padding:16px 20px;margin-bottom:18px;">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
        <div class="seg-switch" role="tablist" aria-label="趋势观察视角">
          <button type="button" class="seg-btn ${state.trendsSubView === "curve" ? "active" : ""}" id="btn-sub-curve">趋势曲线视图</button>
          <button type="button" class="seg-btn ${state.trendsSubView === "matrix" ? "active" : ""}" id="btn-sub-matrix">历年全景横表</button>
        </div>
        <div id="trends-sub-toolbar" class="trends-sub-toolbar ${state.trendsSubView === "matrix" ? "is-matrix-view" : "is-curve-view"}"></div>
      </div>
    </div>
    <div id="trends-sub-stage"></div>
  `;

  $("#btn-sub-curve").addEventListener("click", async () => {
    state.trendsSubView = "curve";
    state.matrixFullscreen = false;
    document.body.classList.remove("matrix-fs-mode", "matrix-active");
    await navActions.loadCurrentTab();
  });
  $("#btn-sub-matrix").addEventListener("click", async () => {
    state.trendsSubView = "matrix";
    document.body.classList.add("matrix-active");
    await navActions.loadCurrentTab();
  });

  if (state.trendsSubView === "matrix") {
    renderPanoramicMatrixView();
  } else {
    renderTrendsCurveView();
  }
}

export function renderTrendChartArea(def, allRecs, numericRecs) {
  const box = $("#trend-chart-container");
  if (!box) return;
  disposeChartKey("mainTrend");

  if (!numericRecs.length) {
    box.innerHTML = `<div class="bullet-stage">
      <div style="font-weight:700;margin-bottom:8px;">定性检测历年序列</div>
      <div style="display:flex;flex-wrap:wrap;gap:10px;">
        ${allRecs
          .map(
            (r) => `<div style="padding:10px 14px;border-radius:10px;border:1px solid var(--slate-4);background:var(--slate-1);">
              <div class="sec-sub">${esc(r.checkup_date)} (${esc(r.hospital)})</div>
              <div style="font-weight:700;margin-top:4px;">${esc(r.raw_value_text)} ${renderStatusBadge(r.computed_status)}</div>
            </div>`
          )
          .join("")}
      </div>
    </div>`;
    return;
  }

  if (numericRecs.length === 1) {
    const pt = numericRecs[0];
    const v = Number(pt.std_value);
    const low = pt.ref_low !== null ? pt.ref_low : def.default_ref_low;
    const high = pt.ref_high !== null ? pt.ref_high : def.default_ref_high;
    const minBound = low !== null && high !== null ? Math.min(v, low - (high - low) * 0.25) : v * 0.7;
    const maxBound = low !== null && high !== null ? Math.max(v, high + (high - low) * 0.25) : v * 1.3;
    const span = maxBound - minBound || 1;
    const pct = (x) => Math.max(2, Math.min(98, ((x - minBound) / span) * 100));
    const color = (STATUS_META[pt.computed_status] || { color: "#1177E4" }).color;

    box.innerHTML = `<div class="bullet-stage">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <div><strong>单期水平参考标尺 (N=1)</strong> <span class="sec-sub">仅收录 1 期数据时自动采用参考带标尺直观定位</span></div>
        <div class="mono" style="font-size:20px;font-weight:700;color:${color};">${esc(pt.raw_value_text || v)} ${esc(pt.std_unit || "")}</div>
      </div>
      <div style="position:relative;height:38px;background:#E2E8F0;border-radius:12px;overflow:hidden;">
        ${
          low !== null && high !== null
            ? `<div style="position:absolute;top:0;bottom:0;left:${pct(low)}%;width:${Math.max(4, pct(high) - pct(low))}%;background:rgba(16,185,129,0.28);border-left:2px solid #10B981;border-right:2px solid #10B981;"></div>`
            : ""
        }
        <div style="position:absolute;top:4px;bottom:4px;left:calc(${pct(v)}% - 6px);width:12px;border-radius:6px;background:${color};box-shadow:0 0 0 3px #FFFFFF;"></div>
      </div>
      <div style="display:flex;justify-content:space-between;margin-top:8px;" class="sec-sub mono">
        <span>${esc(pt.checkup_date)} ${esc(pt.hospital)}</span>
        <span>参考区间：${esc(pt.ref_text || (low !== null && high !== null ? `${low}-${high}` : "暂无"))}</span>
      </div>
    </div>`;
    return;
  }

  const hasDetectionLimit = numericRecs.some((r) => r.comparator && r.comparator !== "=");
  box.innerHTML = `
    <div id="main-trend-chart" class="chart-box"></div>
    ${
      hasDetectionLimit
        ? '<div class="sec-sub" style="margin-top:6px;">三角形节点表示检测设备不等号检出限（▼ 低于检出下限 / ▲ 超出检出上限），已按临界阈值绘点并在悬停框显示原值。</div>'
        : ""
    }
  `;
  const chartDom = $("#main-trend-chart");
  if (!window.echarts || !chartDom) return;
  const chart = registerChart("mainTrend", window.echarts.init(chartDom));

  const isMob = isMobileViewport();
  const xLabels = numericRecs.map((r) =>
    isMob ? formatCompactDateLabel(r.checkup_date) : `${r.checkup_date}\n(${r.checkup_label.replace(/\s*\(.*/, "")})`
  );
  const refLowVals = numericRecs
    .map((r) => (r.ref_low !== null ? r.ref_low : def.default_ref_low))
    .filter((x) => x !== null && x !== undefined);
  const refHighVals = numericRecs
    .map((r) => (r.ref_high !== null ? r.ref_high : def.default_ref_high))
    .filter((x) => x !== null && x !== undefined);
  const effLow = refLowVals.length ? refLowVals[refLowVals.length - 1] : null;
  const effHigh = refHighVals.length ? refHighVals[refHighVals.length - 1] : null;

  const dataPts = numericRecs.map((r) => {
    const comp = r.comparator || "=";
    const isLimit = comp !== "=";
    return {
      value: Number(r.std_value),
      rawRecord: r,
      symbol: isLimit ? "triangle" : "circle",
      symbolRotate: isLimit && comp.startsWith("<") ? 180 : 0,
      symbolSize: isLimit ? 15 : 11,
      itemStyle: {
        color: (STATUS_META[r.computed_status] || { color: "#1177E4" }).color,
        borderColor: "#FFFFFF",
        borderWidth: 2,
      },
    };
  });

  const markAreas = [];
  for (let i = 0; i < numericRecs.length - 1; i++) {
    const a = numericRecs[i];
    const l = a.ref_low !== null ? a.ref_low : effLow;
    const h = a.ref_high !== null ? a.ref_high : effHigh;
    if (l !== null && h !== null && h > l) {
      markAreas.push([{ xAxis: i, yAxis: l }, { xAxis: i + 1, yAxis: h }]);
    }
  }

  const markLines = [];
  if (def.code === "LDL_C") {
    markLines.push({ yAxis: 2.6, name: "中高危目标 <2.6", lineStyle: { color: "#F59E0B", type: "dashed", width: 2 } });
    markLines.push({ yAxis: 3.4, name: "低危上限 3.4", lineStyle: { color: "#EF4444", type: "dashed", width: 2 } });
  } else {
    if (effHigh !== null) markLines.push({ yAxis: effHigh, name: "上限", lineStyle: { color: "#10B981", type: "dashed" } });
    if (effLow !== null && effLow > 0) markLines.push({ yAxis: effLow, name: "下限", lineStyle: { color: "#10B981", type: "dashed" } });
  }

  chart.setOption({
    grid: isMob ? { left: 44, right: 16, top: 30, bottom: 44 } : { left: 60, right: 36, top: 36, bottom: 52 },
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: "#0F172A",
      borderWidth: 0,
      textStyle: { color: "#FFFFFF", fontSize: 14 },
      formatter: (params) => {
        const item = params[0]?.data;
        if (!item || !item.rawRecord) return "";
        const r = item.rawRecord;
        const stLabel = (STATUS_META[r.computed_status] || { label: "" }).label;
        const limitHint =
          r.comparator && r.comparator !== "="
            ? `<div style="color:#FDE68A;margin-top:3px;">检出限说明：报告原文「${esc(r.raw_value_text)}」，按边界值 ${esc(r.std_value)} 绘点</div>`
            : "";
        return `<div>
          <div style="font-weight:700;margin-bottom:4px;">${esc(r.checkup_date)} ${esc(r.checkup_label)}</div>
          <div>机构：${esc(r.hospital)}</div>
          <div>测得值：<strong>${esc(r.raw_value_text || r.std_value)} ${esc(r.std_unit || "")}</strong> (${esc(stLabel)})</div>
          <div>参考范围：${esc(r.ref_text || "-")}</div>
          ${limitHint}
          ${r.note ? `<div style="margin-top:4px;color:#93C5FD;">备注：${esc(r.note)}</div>` : ""}
        </div>`;
      },
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: xLabels,
      axisLabel: { color: "#475569", fontSize: 13 },
    },
    yAxis: {
      type: "value",
      scale: true,
      name: def.standard_unit || "",
      nameTextStyle: { color: "#475569", fontSize: 13 },
      axisLabel: { color: "#475569", fontSize: 13 },
      splitLine: { lineStyle: { color: "#E2E8F0" } },
    },
    series: [
      {
        name: def.canonical_name,
        type: "line",
        smooth: false,
        connectNulls: true,
        symbolSize: 11,
        lineStyle: { color: "#1177E4", width: 3 },
        data: dataPts,
        markArea: markAreas.length
          ? {
              silent: true,
              itemStyle: { color: "rgba(16, 185, 129, 0.11)" },
              data: markAreas,
            }
          : undefined,
        markLine: markLines.length
          ? {
              symbol: "none",
              label: { position: "insideEndTop", fontSize: 13, color: "#475569" },
              data: markLines,
            }
          : undefined,
      },
    ],
  });

  registerResizeObserver(chartDom, chart);
}

export function renderTrendsCurveView() {
  const payload = state.trends;
  const toolbar = $("#trends-sub-toolbar");
  const stage = $("#trends-sub-stage");
  const items = payload.indicators || [];

  if (!items.length) {
    stage.innerHTML = '<div class="panel"><p class="sec-sub">该成员尚未录入检验指标。</p></div>';
    return;
  }

  const prevSidebarScroll = stage.querySelector(".sidebar-sticky")?.scrollTop || 0;
  destroyCharts();

  toolbar.innerHTML = `
    <input class="input-ctrl toolbar-search" id="trend-search" value="${esc(state.trendsSearch)}" placeholder="筛选指标名或缩写..." />
    <div class="seg-switch" role="group" aria-label="左侧指标筛选">
      <button type="button" class="seg-btn js-tfilter ${state.trendsFilter === "all" ? "active" : ""}" data-f="all" style="padding:5px 11px;font-size:14px;">全部指标</button>
      <button type="button" class="seg-btn js-tfilter ${state.trendsFilter === "anomaly" ? "active" : ""}" data-f="anomaly" style="padding:5px 11px;font-size:14px;">有异常史</button>
      <button type="button" class="seg-btn js-tfilter ${state.trendsFilter === "pinned" ? "active" : ""}" data-f="pinned" style="padding:5px 11px;font-size:14px;">重点置顶</button>
    </div>
    <div id="compare-toolbar-slot"></div>
  `;

  const kw = state.trendsSearch.trim().toLowerCase();
  const filtered = items.filter((it) => {
    if (state.trendsFilter === "anomaly") {
      const hasWarn = it.records.some((r) => r.computed_status !== "normal" && r.computed_status !== "protective_high");
      if (!hasWarn) return false;
    } else if (state.trendsFilter === "pinned") {
      if (!it.is_pinned) return false;
    }
    if (!kw) return true;
    return (
      it.def.canonical_name.toLowerCase().includes(kw) ||
      it.def.short_name.toLowerCase().includes(kw) ||
      it.def.category.toLowerCase().includes(kw)
    );
  });

  if (!state.selectedCode || !filtered.some((x) => x.def.code === state.selectedCode)) {
    const first = filtered[0] || items[0];
    state.selectedCode = first.def.code;
  }

  const renderGroupedListHtml = (listItems, activeCode) => {
    const grp = new Map();
    listItems.forEach((it) => {
      const cat = it.def.category || "其他";
      if (!grp.has(cat)) grp.set(cat, []);
      grp.get(cat).push(it);
    });
    return Array.from(grp.entries())
      .map(
        ([cat, arr]) => `
        <div class="sidebar-group-title">${esc(cat)} (${arr.length})</div>
        ${arr
          .map((it) => {
            const last = it.records[it.records.length - 1];
            const isAct = it.def.code === activeCode;
            const valShow = last.std_value !== null && last.std_value !== undefined ? last.std_value : last.raw_value_text;
            const st = last.computed_status;
            const flagClr = st === "normal" ? "var(--slate-9)" : (STATUS_META[st] || { color: "var(--slate-9)" }).color;
            return `<button type="button" class="side-item ${isAct ? "active" : ""}" data-code="${esc(it.def.code)}">
              <span>${esc(it.def.canonical_name)}</span>
              <span class="mono" style="font-size:13px;font-weight:700;color:${flagClr};">${esc(valShow)}</span>
            </button>`;
          })
          .join("")}
      `
      )
      .join("");
  };

  const activeObj = items.find((x) => x.def.code === state.selectedCode) || items[0];
  const sideHtml = renderGroupedListHtml(filtered, activeObj.def.code);

  stage.innerHTML = `
    <div class="split-shell">
      <div class="mobile-dir-bar" id="mobile-dir-bar">
        <div style="min-width:0;">
          <div style="font-size:16px;font-weight:700;color:var(--slate-12);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" id="mob-dir-name">${esc(activeObj.def.canonical_name)}</div>
          <div class="sec-sub mono" id="mob-dir-val">最新：${esc(activeObj.records[activeObj.records.length - 1]?.raw_value_text || "-")}</div>
        </div>
        <button type="button" class="btn btn-sm btn-soft-blue" id="btn-open-ind-picker">切换指标 (${filtered.length}项)</button>
      </div>
      <aside class="sidebar-sticky" aria-label="指标分类导航">
        ${sideHtml || '<div class="sec-sub" style="padding:10px;">无匹配指标</div>'}
      </aside>
      <div class="main-fluid" id="trends-main-panel" style="display:flex;flex-direction:column;gap:18px;"></div>
    </div>
  `;

  const sideEl = stage.querySelector(".sidebar-sticky");
  if (sideEl) sideEl.scrollTop = prevSidebarScroll;

  const paintMainDetail = (targetObj) => {
    const mainPanel = $("#trends-main-panel", stage);
    if (!mainPanel || !targetObj) return;
    const d = targetObj.def;
    const recs = targetObj.records;
    const numericRecs = recs.filter((r) => r.std_value !== null && r.std_value !== undefined);
    const lastRec = recs[recs.length - 1];
    const prevRec = recs.length >= 2 ? recs[recs.length - 2] : null;
    const numVals = numericRecs.map((r) => Number(r.std_value));
    const minHist = numVals.length ? Math.min(...numVals) : null;
    const maxHist = numVals.length ? Math.max(...numVals) : null;
    const abnCount = recs.filter((r) => r.computed_status !== "normal" && r.computed_status !== "protective_high").length;
    const latestDisp =
      lastRec.std_value !== null && lastRec.std_value !== undefined ? `${lastRec.std_value} ${lastRec.std_unit || ""}` : lastRec.raw_value_text;
    const deltaHtml =
      prevRec && lastRec.std_value !== null && prevRec.std_value !== null
        ? renderDeltaText(lastRec.std_value, prevRec.std_value).replace('class="sec-sub mono"', 'class="kpi-number"')
        : '<span class="sec-sub">首次测定</span>';

    const mobName = $("#mob-dir-name", stage);
    const mobVal = $("#mob-dir-val", stage);
    if (mobName) mobName.textContent = d.canonical_name;
    if (mobVal) mobVal.textContent = `最新：${latestDisp}`;

    mainPanel.innerHTML = `
      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">
              ${esc(d.canonical_name)}
              <span class="badge st-neutral">${esc(d.short_name)}</span>
              ${d.standard_unit ? `<span class="sec-sub">标准单位: ${esc(d.standard_unit)}</span>` : ""}
            </h2>
            <div class="sec-sub" style="margin-top:4px;">
              临床极性：${esc(POLARITY_ZH[d.clinical_polarity] || "双向参考")} / 已收录 ${recs.length} 个年度采样点
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            ${renderStatusBadge(lastRec.computed_status)}
            ${
              state.isStatic
                ? ""
                : `<button type="button" class="btn btn-sm ${targetObj.is_pinned ? "btn-soft-blue" : ""}" id="btn-detail-pin">
                    ${targetObj.is_pinned ? "已置顶至总览" : "置顶到健康总览"}
                  </button>`
            }
          </div>
        </div>

        <div class="kpi-strip-4" aria-label="指标统计摘要">
          <div class="kpi-cell">
            <div class="kpi-label">最新实测 (${esc(lastRec.checkup_date)})</div>
            <div class="kpi-number">${esc(latestDisp)}</div>
            <div class="sec-sub mono">参考 ${esc(lastRec.ref_text || "-")}</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">较上次变化幅</div>
            <div>${deltaHtml}</div>
            <div class="sec-sub">${prevRec ? `上期 ${esc(prevRec.checkup_date)}` : "暂无前期对比"}</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">历史最值区间</div>
            <div class="kpi-number">${minHist !== null ? `${minHist} ~ ${maxHist}` : "定性项目"}</div>
            <div class="sec-sub">共 ${recs.length} 个年度采样</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">累计异常提示</div>
            <div class="kpi-number" style="color:${abnCount > 0 ? "var(--red-fg)" : "var(--emerald-fg)"};">${abnCount} / ${recs.length} 次</div>
            <div class="sec-sub">${abnCount > 0 ? "建议重点关注变化拐点" : "历年均处于安全边界内"}</div>
          </div>
        </div>

        ${
          d.code === "LDL_C"
            ? '<div class="callout" style="margin-bottom:14px;">低密度脂蛋白胆固醇实行心血管分层目标：低危目标小于 3.4 mmol/L，中高危关注线小于 2.6 mmol/L。</div>'
            : d.clinical_polarity === "higher_is_better"
            ? '<div class="callout" style="margin-bottom:14px;">该指标属于保护性或正向指标，超出常规上限仅作免疫或保护充分提示，不纳入红色异常报警。</div>'
            : ""
        }

        <div id="trend-chart-container"></div>
      </div>

      <div class="panel">
        <div class="panel-head">
          <h3 class="panel-title">历次测定明细</h3>
          <span class="sec-sub">${state.isStatic ? "只读查看历年原报告数值及个人备注" : "支持行内修订错误数值（点击「改值」）或补充个人备注，确认后即时重算曲线及导出文件"}</span>
        </div>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>体检日期</th>
                <th>年度标签</th>
                <th>体检机构</th>
                <th>原始结果</th>
                <th>标准换算值</th>
                <th>参考范围</th>
                <th>临床判定</th>
                <th style="min-width:220px;">个人备注</th>
              </tr>
            </thead>
            <tbody>
              ${recs
                .slice()
                .reverse()
                .map((r) => {
                  const isEditing = !state.isStatic && state.editingRecordId === r.id;
                  return `<tr>
                    <td class="mono">${esc(r.checkup_date)}</td>
                    <td>${esc(r.checkup_label)}</td>
                    <td>${esc(r.hospital)}</td>
                    <td class="mono">
                      ${
                        isEditing
                          ? `<div style="display:flex;align-items:center;gap:6px;">
                              <input class="input-ctrl mono js-val-edit-inp" data-rec-id="${r.id}" value="${esc(r.raw_value_text)}" style="height:34px;width:96px;font-size:14px;" />
                              <button type="button" class="btn btn-sm btn-primary js-val-save" data-rec-id="${r.id}" style="height:34px;padding:0 10px;">保存</button>
                              <button type="button" class="btn btn-sm js-val-cancel" style="height:34px;padding:0 8px;">取消</button>
                            </div>`
                          : `<div style="display:flex;align-items:center;gap:8px;">
                              <span>${esc(r.raw_value_text)} ${esc(r.raw_unit || "")}</span>
                              ${state.isStatic ? "" : `<button type="button" class="btn btn-sm js-val-edit" data-rec-id="${r.id}" style="height:28px;padding:0 8px;font-size:13px;">改值</button>`}
                            </div>`
                      }
                    </td>
                    <td class="mono"><strong>${esc(r.std_value !== null && r.std_value !== undefined ? r.std_value : r.raw_value_text)}</strong> ${esc(r.std_unit || "")}</td>
                    <td class="mono sec-sub">${esc(r.ref_text || "-")}</td>
                    <td>${renderStatusBadge(r.computed_status)}</td>
                    <td>
                      ${
                        state.isStatic
                          ? `<span class="sec-sub">${esc(r.note || "-")}</span>`
                          : `<input class="input-ctrl js-note-input" data-rec-id="${r.id}" value="${esc(r.note || "")}" placeholder="填写备忘或用药背景" style="height:36px;width:100%;" />`
                      }
                    </td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          ${recs
            .slice()
            .reverse()
            .map((r) => {
              const isEditing = !state.isStatic && state.editingRecordId === r.id;
              return `<div class="mobile-card-item">
                <div class="mobile-card-head">
                  <div>
                    <div class="mono" style="font-weight:700;color:var(--slate-12);">${esc(r.checkup_date)}</div>
                    <div class="sec-sub">${esc(r.hospital)} / ${esc(r.checkup_label)}</div>
                  </div>
                  ${renderStatusBadge(r.computed_status)}
                </div>
                <div class="mobile-card-kv">
                  <div class="mono">
                    <strong>${esc(r.std_value !== null && r.std_value !== undefined ? r.std_value : r.raw_value_text)} ${esc(r.std_unit || r.raw_unit || "")}</strong>
                    <span class="sec-sub"> (原: ${esc(r.raw_value_text)})</span>
                  </div>
                  <span class="sec-sub mono">参考 ${esc(r.ref_text || "-")}</span>
                </div>
                ${
                  isEditing
                    ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <input class="input-ctrl mono js-val-edit-inp" data-rec-id="${r.id}" value="${esc(r.raw_value_text)}" style="flex:1;min-width:110px;height:38px;" />
                        <button type="button" class="btn btn-sm btn-primary js-val-save" data-rec-id="${r.id}">保存</button>
                        <button type="button" class="btn btn-sm js-val-cancel">取消</button>
                      </div>`
                    : state.isStatic
                    ? (r.note ? `<div class="sec-sub">备注：${esc(r.note)}</div>` : "")
                    : `<div style="display:flex;gap:8px;align-items:center;">
                        <input class="input-ctrl js-note-input" data-rec-id="${r.id}" value="${esc(r.note || "")}" placeholder="填写备忘或用药背景" style="flex:1;height:38px;" />
                        <button type="button" class="btn btn-sm js-val-edit" data-rec-id="${r.id}">改值</button>
                      </div>`
                }
              </div>`;
            })
            .join("")}
        </div>
      </div>
    `;

    renderCompareToolbarAndChart(targetObj, payload, renderTrendChartArea);

    $("#btn-detail-pin", mainPanel)?.addEventListener("click", () => handleTogglePin(d.code));

    $$(".js-val-edit", mainPanel).forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editingRecordId = Number(btn.dataset.recId);
        paintMainDetail(targetObj);
        const inp = $(`.js-val-edit-inp[data-rec-id="${btn.dataset.recId}"]`, mainPanel);
        inp?.focus();
        inp?.select();
      });
    });

    $(".js-val-cancel", mainPanel)?.addEventListener("click", () => {
      state.editingRecordId = null;
      paintMainDetail(targetObj);
    });

    $(".js-val-save", mainPanel)?.addEventListener("click", async (e) => {
      const recId = Number(e.currentTarget.dataset.recId);
      const inp = $(`.js-val-edit-inp[data-rec-id="${recId}"]`, mainPanel);
      const newRaw = (inp?.value || "").trim();
      if (!newRaw) {
        showToast("实测数值不能为空", "err");
        return;
      }
      try {
        await apiFetch(`/api/records/${recId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ raw_value_text: newRaw }),
        });
        state.editingRecordId = null;
        state.overview = null;
        state.matrix = null;
        state.trends = await apiFetch(`/api/trends?member_id=${state.memberId}`);
        renderTrendsCurveView();
        showToast("实测数值已修订并重算全部曲线", "ok");
      } catch (err) {
        showToast(err.message, "err");
      }
    });

    $$(".js-note-input", mainPanel).forEach((inp) => {
      let lastVal = inp.value;
      inp.addEventListener("blur", async () => {
        if (inp.value === lastVal) return;
        try {
          await apiFetch(`/api/records/${inp.dataset.recId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ note: inp.value }),
          });
          lastVal = inp.value;
          const targetRec = recs.find((x) => String(x.id) === String(inp.dataset.recId));
          if (targetRec) targetRec.note = inp.value;
          showToast("备注已保存并同步 CSV 及个人档案", "ok");
        } catch (err) {
          showToast(err.message, "err");
        }
      });
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") inp.blur();
      });
    });
  };

  paintMainDetail(activeObj);

  $("#trend-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart || e.target.value.length;
    state.trendsSearch = e.target.value;
    state.editingRecordId = null;
    renderTrendsCurveView();
    const el = $("#trend-search");
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  });
  $$(".js-tfilter", toolbar).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.trendsFilter = btn.dataset.f;
      state.editingRecordId = null;
      renderTrendsCurveView();
    });
  });

  $("#btn-open-ind-picker", stage)?.addEventListener("click", () => {
    openMobilePicker(`
      <div class="picker-head">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <strong style="font-size:17px;color:var(--slate-12);">选择检验指标 (${items.length}项)</strong>
          <button type="button" class="btn btn-sm" id="mobile-picker-close">关闭</button>
        </div>
        <input class="input-ctrl" id="picker-search-inp" value="${esc(state.trendsSearch)}" placeholder="搜索指标中文名、缩写或分类..." style="width:100%;" />
        <div class="seg-switch" role="group" aria-label="指标筛选" style="width:100%;">
          <button type="button" class="seg-btn js-pk-filter ${state.trendsFilter === "all" ? "active" : ""}" data-f="all" style="flex:1;padding:6px 8px;font-size:14px;">全部</button>
          <button type="button" class="seg-btn js-pk-filter ${state.trendsFilter === "anomaly" ? "active" : ""}" data-f="anomaly" style="flex:1;padding:6px 8px;font-size:14px;">有异常史</button>
          <button type="button" class="seg-btn js-pk-filter ${state.trendsFilter === "pinned" ? "active" : ""}" data-f="pinned" style="flex:1;padding:6px 8px;font-size:14px;">重点置顶</button>
        </div>
      </div>
      <div class="picker-list-body" id="picker-list-body">
        ${sideHtml || '<div class="sec-sub" style="padding:16px;text-align:center;">无匹配指标</div>'}
      </div>
    `);

    const sheet = $("#mobile-picker-sheet");
    const refreshPickerList = () => {
      const pkw = state.trendsSearch.trim().toLowerCase();
      const subItems = items.filter((it) => {
        if (state.trendsFilter === "anomaly") {
          const hasWarn = it.records.some((r) => r.computed_status !== "normal" && r.computed_status !== "protective_high");
          if (!hasWarn) return false;
        } else if (state.trendsFilter === "pinned") {
          if (!it.is_pinned) return false;
        }
        if (!pkw) return true;
        return (
          it.def.canonical_name.toLowerCase().includes(pkw) ||
          it.def.short_name.toLowerCase().includes(pkw) ||
          it.def.category.toLowerCase().includes(pkw)
        );
      });
      const listEl = $("#picker-list-body", sheet);
      if (!listEl) return;
      listEl.innerHTML =
        renderGroupedListHtml(subItems, state.selectedCode) ||
        '<div class="sec-sub" style="padding:16px;text-align:center;">无匹配指标</div>';
      $$(".side-item", listEl).forEach((b) => {
        b.addEventListener("click", () => {
          state.selectedCode = b.dataset.code;
          state.editingRecordId = null;
          $$(".side-item", stage).forEach((s) => s.classList.toggle("active", s.dataset.code === state.selectedCode));
          const nextObj = items.find((x) => x.def.code === state.selectedCode);
          closeMobilePicker();
          if (nextObj) paintMainDetail(nextObj);
        });
      });
    };

    refreshPickerList();
    $("#picker-search-inp", sheet)?.addEventListener("input", (e) => {
      state.trendsSearch = e.target.value;
      const topSearch = $("#trend-search");
      if (topSearch) topSearch.value = state.trendsSearch;
      refreshPickerList();
    });
    $$(".js-pk-filter", sheet).forEach((fb) => {
      fb.addEventListener("click", () => {
        state.trendsFilter = fb.dataset.f;
        $$(".js-pk-filter", sheet).forEach((x) => x.classList.toggle("active", x === fb));
        $$(".js-tfilter", toolbar).forEach((x) => x.classList.toggle("active", x.dataset.f === state.trendsFilter));
        refreshPickerList();
      });
    });
  });
  $$(".side-item", stage).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedCode = btn.dataset.code;
      state.editingRecordId = null;
      $$(".side-item", stage).forEach((b) => b.classList.toggle("active", b === btn));
      const nextObj = items.find((x) => x.def.code === state.selectedCode);
      if (nextObj) paintMainDetail(nextObj);
    });
  });

  $("#btn-open-ind-picker", stage)?.addEventListener("click", () => {
    openMobilePicker(`
      <div class="picker-head">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <strong style="font-size:17px;color:var(--slate-12);">选择检验指标 (${items.length}项)</strong>
          <button type="button" class="btn btn-sm" id="mobile-picker-close">关闭</button>
        </div>
        <input class="input-ctrl" id="picker-search-inp" value="${esc(state.trendsSearch)}" placeholder="搜索指标中文名、缩写或分类..." style="width:100%;" />
        <div class="seg-switch" role="group" aria-label="指标筛选" style="width:100%;">
          <button type="button" class="seg-btn js-pk-filter ${state.trendsFilter === "all" ? "active" : ""}" data-f="all" style="flex:1;padding:6px 8px;font-size:14px;">全部</button>
          <button type="button" class="seg-btn js-pk-filter ${state.trendsFilter === "anomaly" ? "active" : ""}" data-f="anomaly" style="flex:1;padding:6px 8px;font-size:14px;">有异常史</button>
          <button type="button" class="seg-btn js-pk-filter ${state.trendsFilter === "pinned" ? "active" : ""}" data-f="pinned" style="flex:1;padding:6px 8px;font-size:14px;">重点置顶</button>
        </div>
      </div>
      <div class="picker-list-body" id="picker-list-body">
        ${sideHtml || '<div class="sec-sub" style="padding:16px;text-align:center;">无匹配指标</div>'}
      </div>
    `);

    const sheet = $("#mobile-picker-sheet");
    const refreshPickerList = () => {
      const pkw = state.trendsSearch.trim().toLowerCase();
      const subItems = items.filter((it) => {
        if (state.trendsFilter === "anomaly") {
          const hasWarn = it.records.some((r) => r.computed_status !== "normal" && r.computed_status !== "protective_high");
          if (!hasWarn) return false;
        } else if (state.trendsFilter === "pinned") {
          if (!it.is_pinned) return false;
        }
        if (!pkw) return true;
        return (
          it.def.canonical_name.toLowerCase().includes(pkw) ||
          it.def.short_name.toLowerCase().includes(pkw) ||
          it.def.category.toLowerCase().includes(pkw)
        );
      });
      const listEl = $("#picker-list-body", sheet);
      if (!listEl) return;
      listEl.innerHTML =
        renderGroupedListHtml(subItems, state.selectedCode) ||
        '<div class="sec-sub" style="padding:16px;text-align:center;">无匹配指标</div>';
      $$(".side-item", listEl).forEach((b) => {
        b.addEventListener("click", () => {
          state.selectedCode = b.dataset.code;
          state.editingRecordId = null;
          $$(".side-item", stage).forEach((s) => s.classList.toggle("active", s.dataset.code === state.selectedCode));
          const nextObj = items.find((x) => x.def.code === state.selectedCode);
          closeMobilePicker();
          if (nextObj) paintMainDetail(nextObj);
        });
      });
    };

    refreshPickerList();
    $("#picker-search-inp", sheet)?.addEventListener("input", (e) => {
      state.trendsSearch = e.target.value;
      const topSearch = $("#trend-search");
      if (topSearch) topSearch.value = state.trendsSearch;
      refreshPickerList();
    });
    $$(".js-pk-filter", sheet).forEach((fb) => {
      fb.addEventListener("click", () => {
        state.trendsFilter = fb.dataset.f;
        $$(".js-pk-filter", sheet).forEach((x) => x.classList.toggle("active", x === fb));
        $$(".js-tfilter", toolbar).forEach((x) => x.classList.toggle("active", x.dataset.f === state.trendsFilter));
        refreshPickerList();
      });
    });
  });
}
