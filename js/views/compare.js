/* M3 多指标同屏叠加对比视图（最多 3 项，双轴或变化率%） */
import { COMPARE_PALETTE, m3State } from "../state.js";
import { disposeChartKey, esc, formatCompactDateLabel, isMobileViewport, registerChart, registerResizeObserver, showToast } from "../utils.js";

export function renderCompareToolbarAndChart(activeObj, payload, fallbackRenderSingleFn) {
  const slot = document.getElementById("compare-toolbar-slot");
  if (!slot) return;

  const mainCode = activeObj.def.code;
  const numericPool = (payload.indicators || []).filter((it) =>
    it.records.some((r) => r.std_value !== null && r.std_value !== undefined)
  );
  m3State.compareCodes = m3State.compareCodes.filter(
    (c) => c !== mainCode && numericPool.some((it) => it.def.code === c)
  );

  const isMainNumeric = activeObj.records.some((r) => r.std_value !== null && r.std_value !== undefined);
  if (!isMainNumeric) {
    slot.innerHTML = "";
    return;
  }

  const chosenCount = m3State.compareCodes.length;
  if (chosenCount >= 2) {
    m3State.compareMode = "pct";
  }

  const candidates = numericPool.filter(
    (it) => it.def.code !== mainCode && !m3State.compareCodes.includes(it.def.code)
  );

  slot.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <select class="select-ctrl" id="cmp-add-sel" style="height:38px;font-size:14px;" ${chosenCount >= 2 ? "disabled" : ""}>
        <option value="">叠加指标对比 (${chosenCount}/2)</option>
        ${candidates
          .map((it) => `<option value="${esc(it.def.code)}">${esc(it.def.canonical_name)} (${esc(it.def.standard_unit || "数值")})</option>`)
          .join("")}
      </select>
      ${m3State.compareCodes
        .map((code) => {
          const it = numericPool.find((x) => x.def.code === code);
          return `<button type="button" class="btn btn-sm btn-soft-blue js-cmp-remove" data-code="${esc(code)}">${esc(it ? it.def.canonical_name : code)} ×</button>`;
        })
        .join("")}
      ${
        chosenCount >= 1
          ? `<div class="seg-switch">
              <button type="button" class="seg-btn ${m3State.compareMode === "raw" ? "active" : ""}" id="cmp-mode-raw" ${chosenCount >= 2 ? "disabled" : ""} style="padding:4px 10px;font-size:14px;">原始双轴</button>
              <button type="button" class="seg-btn ${m3State.compareMode === "pct" ? "active" : ""}" id="cmp-mode-pct" style="padding:4px 10px;font-size:14px;">变化率(%)</button>
            </div>`
          : ""
      }
    </div>
  `;

  document.getElementById("cmp-add-sel")?.addEventListener("change", (e) => {
    if (!e.target.value) return;
    if (m3State.compareCodes.length >= 2) {
      showToast("最多支持同时叠加 3 项指标", "info");
      return;
    }
    m3State.compareCodes.push(e.target.value);
    renderCompareToolbarAndChart(activeObj, payload, fallbackRenderSingleFn);
  });

  slot.querySelectorAll(".js-cmp-remove").forEach((b) => {
    b.addEventListener("click", () => {
      m3State.compareCodes = m3State.compareCodes.filter((c) => c !== b.dataset.code);
      if (m3State.compareCodes.length < 2 && m3State.compareMode === "pct" && !m3State.compareCodes.length) {
        m3State.compareMode = "raw";
      }
      renderCompareToolbarAndChart(activeObj, payload, fallbackRenderSingleFn);
    });
  });

  document.getElementById("cmp-mode-raw")?.addEventListener("click", () => {
    m3State.compareMode = "raw";
    renderCompareToolbarAndChart(activeObj, payload, fallbackRenderSingleFn);
  });
  document.getElementById("cmp-mode-pct")?.addEventListener("click", () => {
    m3State.compareMode = "pct";
    renderCompareToolbarAndChart(activeObj, payload, fallbackRenderSingleFn);
  });

  if (!m3State.compareCodes.length) {
    const numericRecs = activeObj.records.filter((r) => r.std_value !== null && r.std_value !== undefined);
    fallbackRenderSingleFn(activeObj.def, activeObj.records, numericRecs);
    return;
  }

  const selectedObjs = [
    activeObj,
    ...m3State.compareCodes.map((c) => numericPool.find((x) => x.def.code === c)).filter(Boolean),
  ];

  const allDates = Array.from(
    new Set(
      selectedObjs.flatMap((obj) =>
        obj.records.filter((r) => r.std_value !== null && r.std_value !== undefined).map((r) => r.checkup_date)
      )
    )
  ).sort();

  const box = document.getElementById("trend-chart-container");
  if (!box || !window.echarts) return;
  disposeChartKey("mainTrend");
  box.innerHTML = `
    ${
      m3State.compareMode === "pct"
        ? '<div class="callout" style="margin-bottom:10px;">当前处于相对首年基准变化率(%)对照视图：以各指标首次检出值为 0% 基准线，消除不同检测单位量纲差异。</div>'
        : '<div class="callout" style="margin-bottom:10px;">当前处于双指标绝对数值双 Y 轴对照视图，左右两侧分别对应两项指标原始标准单位。</div>'
    }
    <div id="multi-compare-chart" class="chart-box"></div>
  `;

  const dom = document.getElementById("multi-compare-chart");
  const isMob = isMobileViewport();
  const chart = registerChart("mainTrend", window.echarts.init(dom));

  const usePct = m3State.compareMode === "pct" || selectedObjs.length >= 3;
  const yAxes = usePct
    ? [
        {
          type: "value",
          name: "相对变化 (%)",
          axisLabel: { color: "#475569", fontSize: 13, formatter: "{value}%" },
          splitLine: { lineStyle: { color: "#E2E8F0" } },
        },
      ]
    : selectedObjs.map((obj, idx) => ({
        type: "value",
        scale: true,
        position: idx === 0 ? "left" : "right",
        name: `${obj.def.short_name} (${obj.def.standard_unit || ""})`,
        nameTextStyle: { color: COMPARE_PALETTE[idx], fontSize: 13 },
        axisLabel: { color: COMPARE_PALETTE[idx], fontSize: 13 },
        splitLine: { show: idx === 0, lineStyle: { color: "#E2E8F0" } },
      }));

  const series = selectedObjs.map((obj, idx) => {
    const byDate = {};
    const numPts = obj.records.filter((r) => r.std_value !== null && r.std_value !== undefined);
    const baseVal = numPts.length ? Number(numPts[0].std_value) : null;
    numPts.forEach((r) => {
      byDate[r.checkup_date] = r;
    });

    const dataArr = allDates.map((dt) => {
      const rec = byDate[dt];
      if (!rec) return null;
      const v = Number(rec.std_value);
      const pct = baseVal && Math.abs(baseVal) > 1e-9 ? Number((((v - baseVal) / Math.abs(baseVal)) * 100).toFixed(1)) : 0;
      return {
        value: usePct ? pct : v,
        rawVal: v,
        rawUnit: rec.std_unit || obj.def.standard_unit || "",
        pctVal: pct,
        cname: obj.def.canonical_name,
      };
    });

    return {
      name: `${obj.def.canonical_name}${obj.def.standard_unit ? ` (${obj.def.standard_unit})` : ""}`,
      type: "line",
      yAxisIndex: usePct ? 0 : idx,
      connectNulls: true,
      symbolSize: 10,
      lineStyle: { color: COMPARE_PALETTE[idx], width: 3 },
      itemStyle: { color: COMPARE_PALETTE[idx] },
      data: dataArr,
      markLine:
        usePct && idx === 0
          ? { symbol: "none", lineStyle: { color: "#10B981", type: "dashed" }, data: [{ yAxis: 0, name: "首年基准 0%" }] }
          : undefined,
    };
  });

  chart.setOption({
    grid: isMob
      ? { left: 46, right: usePct ? 16 : 46, top: 44, bottom: 40 }
      : { left: 66, right: usePct ? 40 : 72, top: 48, bottom: 44 },
    legend: {
      top: 4,
      type: "scroll",
      textStyle: { fontSize: isMob ? 13 : 14, color: "#0F172A" },
    },
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: "#0F172A",
      textStyle: { color: "#FFFFFF", fontSize: 14 },
      formatter: (params) => {
        const dt = params[0]?.axisValue || "";
        const rows = params
          .filter((p) => p.data)
          .map(
            (p) =>
              `<div><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${p.color};margin-right:6px;"></span>${esc(
                p.data.cname
              )}：<strong>${p.data.rawVal} ${esc(p.data.rawUnit)}</strong> (相对首期 ${p.data.pctVal >= 0 ? "+" : ""}${p.data.pctVal}%)</div>`
          )
          .join("");
        return `<div><div style="font-weight:700;margin-bottom:4px;">${esc(dt)}</div>${rows}</div>`;
      },
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: allDates,
      axisLabel: {
        color: "#475569",
        fontSize: 13,
        formatter: (v) => formatCompactDateLabel(v),
      },
    },
    yAxis: yAxes,
    series,
  });

  registerResizeObserver(dom, chart);
}
