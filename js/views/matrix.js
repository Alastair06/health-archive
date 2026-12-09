/* 视图二（子视图B）：历年全景横表（双冻结表头与首列 + 原生 Excel 导出） */
import { state } from "../state.js";
import { $, $$, downloadCsvFile, esc, navActions, showToast } from "../utils.js";

function formatMatrixRef(r) {
  if (r.indicator_code === "LDL_C") return "低危<3.4 / 高危<2.6";
  const rt = String(r.ref_text || "").trim();
  if (r.ref_low !== null && r.ref_low !== undefined && r.ref_high !== null && r.ref_high !== undefined) {
    if (r.ref_low === 0 && /^[<≤＜]/.test(rt)) return `<${r.ref_high}`;
    return `${r.ref_low}-${r.ref_high}`;
  }
  if (r.ref_low !== null && r.ref_low !== undefined) {
    return `${/^(?:>=|≥)/.test(rt) ? ">=" : ">"}${r.ref_low}`;
  }
  return rt && rt.length <= 16 ? rt : "";
}

export function renderPanoramicMatrixView() {
  const mat = state.matrix;
  const toolbar = $("#trends-sub-toolbar");
  const stage = $("#trends-sub-stage");
  if (!mat || !mat.rows.length) {
    stage.innerHTML = '<div class="panel"><p class="sec-sub">暂无可用于生成历年全景横表的数据。</p></div>';
    return;
  }

  const cats = Array.from(new Set(mat.rows.map((r) => r.category)));
  const batches = state.matrixNewestFirst ? mat.batches.slice().reverse() : mat.batches;
  const orderLabel = state.matrixNewestFirst ? "最新在前" : "最早在前";

  document.body.classList.toggle("matrix-fs-mode", Boolean(state.matrixFullscreen));

  toolbar.innerHTML = `
    <div class="matrix-toolbar-grid">
      <input class="input-ctrl toolbar-search" id="mat-search" value="${esc(state.matrixSearch)}" placeholder="搜索横表指标..." />
      <select class="select-ctrl" id="mat-cat">
        <option value="ALL">全部系统类别</option>
        ${cats.map((c) => `<option value="${esc(c)}" ${state.matrixCategory === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
      </select>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:15px;cursor:pointer;">
        <input type="checkbox" id="chk-mat-abn" ${state.matrixOnlyAnomaly ? "checked" : ""} style="width:18px;height:18px;" />
        仅看异常行
      </label>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm" id="btn-mat-order" title="切换年份列排序">${orderLabel}</button>
        <button type="button" class="btn btn-sm btn-soft-blue" id="btn-mat-fullscreen">${state.matrixFullscreen ? "退出全屏" : "全屏看表"}</button>
        ${
          state.isStatic
            ? '<button type="button" class="btn btn-primary btn-sm" id="btn-export-static-csv">导出 CSV</button>'
            : `<a class="btn btn-primary btn-sm" href="/api/matrix/export.xlsx?member_id=${state.memberId}&order=${state.matrixNewestFirst ? "desc" : "asc"}" download>导出 Excel</a>`
        }
      </div>
    </div>
  `;

  const kw = state.matrixSearch.trim().toLowerCase();
  const rows = mat.rows.filter((r) => {
    if (state.matrixOnlyAnomaly && !r.has_anomaly) return false;
    if (state.matrixCategory !== "ALL" && r.category !== state.matrixCategory) return false;
    if (!kw) return true;
    return r.canonical_name.toLowerCase().includes(kw) || r.short_name.toLowerCase().includes(kw);
  });

  // 找出每个指标最近一期存在实测值的批次 ID（用于方案A内嵌「较上次变化」）
  const ascBatches = mat.batches;
  const getLatestBatchId = (row) => {
    for (let i = ascBatches.length - 1; i >= 0; i -= 1) {
      if (row.cells[String(ascBatches[i].id)]) return ascBatches[i].id;
    }
    return null;
  };

  stage.innerHTML = `
    <div class="panel matrix-panel">
      <div class="matrix-fs-bar">
        <strong>历年全景横表 (${rows.length}项 · ${batches.length}年)</strong>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-sm" id="btn-mat-order-fs">${orderLabel}</button>
          <button type="button" class="btn btn-sm btn-primary" id="btn-mat-exit-fs">退出全屏</button>
        </div>
      </div>
      <div class="panel-head matrix-panel-head">
        <div>
          <h2 class="panel-title">历年体检全景横表 (${rows.length}项 / ${batches.length}个年度)</h2>
          <div class="sec-sub sec-sub-hide-mob">首列与表头双冻结滚动，最新年份排最前，近两次变化直接内嵌于最新实测下方</div>
        </div>
      </div>
      <div class="matrix-scroll">
        <table class="matrix-table">
          <thead>
            <tr>
              <th class="col-sticky-left">指标项目 / 参考范围</th>
              ${batches
                .map((b) => {
                  const dt = String(b.checkup_date || "");
                  const yr = dt.slice(0, 4);
                  const md = dt.slice(5, 10);
                  return `<th>
                    <div><span class="mat-th-year">${esc(yr)}</span><span class="mat-th-dash">-</span><span class="mat-th-date">${esc(md)}</span></div>
                    <div class="sec-sub mat-th-hosp">${esc(b.hospital)}</div>
                  </th>`;
                })
                .join("")}
            </tr>
          </thead>
          <tbody>
            ${rows
              .map((r) => {
                const refShow = formatMatrixRef(r);
                const latestBid = getLatestBatchId(r);
                return `<tr class="matrix-row js-mat-row" data-code="${esc(r.indicator_code)}">
                  <td class="col-sticky-left">
                    <div class="mat-ind-name">${esc(r.canonical_name)}</div>
                    <div class="mat-ind-meta sec-sub mono">
                      <span class="mat-ind-cat">${esc(r.category)}${r.standard_unit ? ` · ${esc(r.standard_unit)}` : ""}</span>
                      ${refShow ? `<span class="mat-ind-ref">参考 ${esc(refShow)}</span>` : ""}
                    </div>
                  </td>
                  ${batches
                    .map((b) => {
                      const cell = r.cells[String(b.id)];
                      if (!cell) return '<td class="sec-sub mono">-</td>';
                      const st = cell.computed_status;
                      let tdCls = "";
                      if (st === "high" || st === "low" || st === "abnormal_qualitative") tdCls = "cell-abn";
                      else if (st === "borderline_high" || st === "borderline_low") tdCls = "cell-border";
                      else if (st === "tiered_watch") tdCls = "cell-watch";
                      else if (st === "protective_high") tdCls = "cell-prot";
                      const disp = cell.std_value !== null && cell.std_value !== undefined ? cell.std_value : cell.raw_value_text;
                      const showDelta = b.id === latestBid && r.latest_trend;
                      return `<td class="mono ${tdCls}">
                        <div class="mat-cell-val">${esc(disp)}</div>
                        ${showDelta ? `<div class="mat-cell-delta">${esc(r.latest_trend)}</div>` : ""}
                      </td>`;
                    })
                    .join("")}
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;

  $("#mat-search")?.addEventListener("input", (e) => {
    const pos = e.target.selectionStart || e.target.value.length;
    state.matrixSearch = e.target.value;
    renderPanoramicMatrixView();
    const el = $("#mat-search");
    if (el) {
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  });
  $("#mat-cat")?.addEventListener("change", (e) => {
    state.matrixCategory = e.target.value;
    renderPanoramicMatrixView();
  });
  $("#chk-mat-abn")?.addEventListener("change", (e) => {
    state.matrixOnlyAnomaly = e.target.checked;
    renderPanoramicMatrixView();
  });
  const toggleOrder = () => {
    state.matrixNewestFirst = !state.matrixNewestFirst;
    renderPanoramicMatrixView();
  };
  $("#btn-mat-order")?.addEventListener("click", toggleOrder);
  $("#btn-mat-order-fs")?.addEventListener("click", toggleOrder);
  const toggleFs = () => {
    state.matrixFullscreen = !state.matrixFullscreen;
    renderPanoramicMatrixView();
  };
  $("#btn-mat-fullscreen")?.addEventListener("click", toggleFs);
  $("#btn-mat-exit-fs")?.addEventListener("click", toggleFs);
  $("#btn-export-static-csv")?.addEventListener("click", () => {
    const header = [
      "系统类别",
      "标准指标",
      "标准单位",
      "参考范围",
      ...batches.map((b) => `${b.checkup_date} (${b.hospital})`),
      "近两次变化",
    ];
    const csvRows = [
      header,
      ...rows.map((r) => [
        r.category,
        r.canonical_name,
        r.standard_unit || "",
        formatMatrixRef(r),
        ...batches.map((b) => {
          const cell = r.cells[String(b.id)];
          if (!cell) return "-";
          return cell.std_value !== null && cell.std_value !== undefined ? String(cell.std_value) : cell.raw_value_text;
        }),
        r.latest_trend || "",
      ]),
    ];
    const memberObj = state.members.find((m) => m.id === state.memberId);
    const fname = `${memberObj ? memberObj.name : "健康档案"}-历年全景横表.csv`;
    downloadCsvFile(fname, csvRows);
    showToast("已导出历年全景横表 CSV", "ok");
  });
  $$(".js-mat-row", stage).forEach((tr) => {
    tr.addEventListener("click", () =>
      navActions.setActiveTab("trends", { trendsSubView: "curve", selectedCode: tr.dataset.code })
    );
  });
}
