/* 视图三：影像档案（器官分类、厘米/毫米结节演变曲线与图文时间轴） */
import { state } from "../state.js";
import { $, $$, destroyCharts, esc, formatCompactDateLabel, isMobileViewport, registerChart, registerResizeObserver } from "../utils.js";

export function renderImagingWorkspace() {
  const imPayload = state.imaging;
  const organs = imPayload.organs || [];
  const ws = $("#workspace");

  if (!organs.length) {
    ws.innerHTML = '<div class="panel"><p class="sec-sub">该成员暂无影像检查归档记录。</p></div>';
    return;
  }

  if (!state.selectedOrgan || !organs.some((o) => o.organ === state.selectedOrgan)) {
    state.selectedOrgan = organs[0].organ;
  }
  const prevSidebarScroll = ws.querySelector(".sidebar-sticky")?.scrollTop || 0;
  destroyCharts();

  const activeGroup = organs.find((o) => o.organ === state.selectedOrgan) || organs[0];
  const records = activeGroup.records || [];
  const mmPoints = records.filter((r) => r.max_diameter_mm !== null && r.max_diameter_mm !== undefined);

  ws.innerHTML = `
    <div class="split-shell">
      <div class="mobile-organ-strip" role="tablist" aria-label="影像器官快速切换">
        ${organs
          .map(
            (o) => `<button type="button" class="organ-pill ${o.organ === activeGroup.organ ? "active" : ""}" data-organ="${esc(o.organ)}">
              <span>${esc(o.organ)} (${o.count})</span>
              <span class="badge ${o.has_positive ? "st-borderline_high" : "st-normal"}">${o.has_positive ? "随访" : "正常"}</span>
            </button>`
          )
          .join("")}
      </div>

      <aside class="sidebar-sticky" aria-label="影像器官部位目录">
        <div class="sidebar-group-title">器官随访目录 (${organs.length})</div>
        ${organs
          .map(
            (o) => `<button type="button" class="side-item ${o.organ === activeGroup.organ ? "active" : ""}" data-organ="${esc(o.organ)}">
              <span>${esc(o.organ)} (${o.count})</span>
              <span class="badge ${o.has_positive ? "st-borderline_high" : "st-normal"}">${o.has_positive ? "需随访" : "正常"}</span>
            </button>`
          )
          .join("")}
      </aside>

      <div class="main-fluid" style="display:flex;flex-direction:column;gap:18px;">
        <div class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">${esc(activeGroup.organ)} 历年影像轨迹 (${records.length}次)</h2>
              <div class="sec-sub">统一将厘米、毫米病灶描述换算为毫米最大径进行跨院演变比对</div>
            </div>
            <span class="badge ${activeGroup.has_positive ? "st-borderline_high" : "st-normal"}">
              ${activeGroup.has_positive ? "存在阳性或结节随访记录" : "历年均未见明显异常"}
            </span>
          </div>
          ${
            mmPoints.length
              ? '<div id="imaging-mm-chart" class="chart-box" style="height:290px;"></div>'
              : '<div class="callout" style="margin-bottom:0;">本部位历年主要呈文字性质或分级变化，暂未检出毫米级量化直径演变序列。</div>'
          }
        </div>

        <div style="display:flex;flex-direction:column;gap:14px;">
          ${records
            .slice()
            .reverse()
            .map(
              (r) => `<article class="panel">
                <div class="panel-head" style="margin-bottom:10px;">
                  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                    <strong style="font-size:17px;color:var(--slate-12);">${esc(r.checkup_date)}</strong>
                    <span class="badge st-neutral">${esc(r.hospital)}</span>
                    <span class="badge st-neutral">${esc(r.modality)}</span>
                    ${r.grade_label ? `<span class="badge st-borderline_high">${esc(r.grade_label)}</span>` : ""}
                    ${r.max_diameter_mm ? `<span class="badge st-high">最大径 ${r.max_diameter_mm} mm (${esc(r.dimensions_raw)})</span>` : ""}
                  </div>
                  <span class="badge ${r.has_positive ? "st-borderline_high" : "st-normal"}">${r.has_positive ? "阳性/随访" : "未见异常"}</span>
                </div>
                <div style="font-size:16px;font-weight:700;color:var(--slate-12);margin-bottom:8px;">
                  诊断印象：${esc(r.conclusion_text)}
                </div>
                ${
                  r.findings_text
                    ? `<div style="background:var(--slate-2);border:1px solid var(--slate-4);border-radius:10px;padding:12px 14px;font-size:15px;color:var(--slate-11);">
                        <strong>检查所见：</strong>${esc(r.findings_text)}
                      </div>`
                    : ""
                }
              </article>`
            )
            .join("")}
        </div>
      </div>
    </div>
  `;

  const sideEl = ws.querySelector(".sidebar-sticky");
  if (sideEl) sideEl.scrollTop = prevSidebarScroll;

  $$(".side-item, .organ-pill", ws).forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedOrgan = btn.dataset.organ;
      renderImagingWorkspace();
    });
  });

  if (mmPoints.length && window.echarts) {
    const dom = $("#imaging-mm-chart");
    const isMob = isMobileViewport();
    const ch = registerChart("imagingChart", window.echarts.init(dom));
    ch.setOption({
      grid: isMob ? { left: 44, right: 16, top: 32, bottom: 38 } : { left: 60, right: 32, top: 36, bottom: 44 },
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: "#0F172A",
        textStyle: { color: "#FFFFFF", fontSize: 14 },
        formatter: (params) => {
          const p = params[0]?.data;
          if (!p) return "";
          const rec = p.rec;
          return `<div>
            <div style="font-weight:700;">${esc(rec.checkup_date)} ${esc(rec.hospital)}</div>
            <div>项目：${esc(rec.exam_item_name)}</div>
            <div>最大径：<strong>${rec.max_diameter_mm} mm</strong> (原报告 ${esc(rec.dimensions_raw)})</div>
            ${rec.grade_label ? `<div>分级：${esc(rec.grade_label)}</div>` : ""}
            <div>结论：${esc(rec.conclusion_text)}</div>
          </div>`;
        },
      },
      xAxis: {
        type: "category",
        data: mmPoints.map((r) => r.checkup_date),
        axisLabel: {
          color: "#475569",
          fontSize: 13,
          formatter: (v) => formatCompactDateLabel(v),
        },
      },
      yAxis: {
        type: "value",
        name: "mm",
        minInterval: 1,
        axisLabel: { color: "#475569", fontSize: 13 },
        splitLine: { lineStyle: { color: "#E2E8F0" } },
      },
      series: [
        {
          type: "line",
          symbolSize: 12,
          lineStyle: { color: "#F59E0B", width: 3 },
          itemStyle: { color: "#EF4444", borderColor: "#FFFFFF", borderWidth: 2 },
          label: {
            show: true,
            position: "top",
            fontSize: 13,
            color: "#0F172A",
            formatter: (p) => `${p.value}mm${p.data.rec.grade_label ? ` (${p.data.rec.grade_label})` : ""}`,
          },
          data: mmPoints.map((r) => ({ value: r.max_diameter_mm, rec: r })),
        },
      ],
    });
    registerResizeObserver(dom, ch);
  }
}
