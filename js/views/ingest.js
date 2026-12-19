/* 视图四：报告录入（收件箱扫描、多源上传、双栏核对、手工补录含影像及长按1秒撤回台账） */
import { ORGAN_OPTIONS, state } from "../state.js";
import { $, $$, apiFetch, esc, navActions, showToast } from "../utils.js";
import { openBatchDrawer } from "./overview.js";

function renderDualPaneDraftHtml(draft, dictList) {
  const pages = draft.page_images || [];
  const safeIdx = Math.max(0, Math.min(state.viewerPageIdx, pages.length - 1));
  state.viewerPageIdx = safeIdx;
  const curImg = pages[safeIdx] || "";
  const meta = draft.report_meta || {};

  return `
    <div class="panel" style="border-color:var(--blue-7);background:var(--blue-2);">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">双栏原件核对工作台 (草稿 ${esc(draft.draft_id)})</h2>
          <div class="sec-sub">左栏缩放浏览原始页图，右栏异常及未映射新项优先置顶，确认无误后正式入库</div>
        </div>
        <div style="display:flex;gap:10px;">
          <button type="button" class="btn btn-sm" id="btn-discard-draft">放弃草稿</button>
          <button type="button" class="btn btn-primary" id="btn-confirm-draft">确认无误并入库</button>
        </div>
      </div>

      <div class="draft-meta-grid">
        <input class="input-ctrl" type="date" id="d-date" value="${esc(meta.checkup_date || "")}" />
        <input class="input-ctrl" id="d-label" value="${esc(meta.checkup_label || "")}" placeholder="年度标签" />
        <input class="input-ctrl" id="d-hosp" value="${esc(meta.hospital || "")}" placeholder="体检机构" />
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:14px;cursor:pointer;">
          <input type="checkbox" id="d-replace-dup" style="width:18px;height:18px;" /> 覆盖重复批次
        </label>
      </div>

      <div class="verify-split">
        <div class="verify-viewer">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;gap:6px;align-items:center;">
              <button type="button" class="btn btn-sm" id="v-prev">上一页</button>
              <select class="select-ctrl" id="v-page-sel" style="height:36px;">
                ${pages.map((_, i) => `<option value="${i}" ${i === safeIdx ? "selected" : ""}>第 ${i + 1} / ${pages.length} 页</option>`).join("")}
              </select>
              <button type="button" class="btn btn-sm" id="v-next">下一页</button>
            </div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn btn-sm js-zoom" data-z="1">适应</button>
              <button type="button" class="btn btn-sm js-zoom" data-z="1.4">140%</button>
              <button type="button" class="btn btn-sm js-zoom" data-z="1.8">180%</button>
            </div>
          </div>
          <div class="viewer-frame">
            ${
              curImg
                ? `<img id="v-img" src="${esc(curImg)}" alt="原件第 ${safeIdx + 1} 页" style="width:${Math.round(state.viewerZoom * 100)}%;max-width:none;" />`
                : '<div class="sec-sub">当前草稿无原件页图</div>'
            }
          </div>
        </div>

        <div class="panel" style="padding:16px;">
          <div style="margin-bottom:10px;font-weight:700;">检验指标核对 (${draft.indicators.length}项)</div>
          <div class="table-scroll-x" style="max-height:62vh;overflow:auto;">
            <table class="data-table">
              <thead>
                <tr><th>原名称 / 归并标准项</th><th>结果</th><th>单位</th><th>页码</th><th>移除</th></tr>
              </thead>
              <tbody>
                ${draft.indicators
                  .map(
                    (row, idx) => `<tr style="${row.is_unmapped ? "background:#FFFBEB;" : row.needs_attention ? "background:#FEF2F2;" : ""}">
                      <td>
                        <div style="font-weight:600;">${esc(row.raw_name)}</div>
                        <div style="display:flex;align-items:center;gap:6px;margin-top:4px;">
                          <select class="select-ctrl js-draft-map" data-idx="${idx}" style="height:34px;font-size:13px;max-width:190px;">
                            <option value="">待手动指定标准项</option>
                            ${dictList
                              .map((d) => `<option value="${esc(d.code)}" ${row.indicator_code === d.code ? "selected" : ""}>${esc(d.canonical_name)} (${esc(d.code)})</option>`)
                              .join("")}
                          </select>
                          <label class="sec-sub" style="display:inline-flex;align-items:center;gap:4px;font-size:13px;">
                            <input type="checkbox" class="js-draft-rem" data-idx="${idx}" ${row.is_unmapped ? "checked" : ""} /> 记别名
                          </label>
                        </div>
                      </td>
                      <td><input class="input-ctrl js-draft-val mono" data-idx="${idx}" value="${esc(row.raw_value_text)}" style="height:36px;width:105px;" /></td>
                      <td><input class="input-ctrl js-draft-unit" data-idx="${idx}" value="${esc(row.raw_unit || row.std_unit || "")}" style="height:36px;width:90px;" /></td>
                      <td><button type="button" class="btn btn-sm js-jump-page" data-page="${(row.source_page || 1) - 1}">P${row.source_page || 1}</button></td>
                      <td><button type="button" class="btn btn-sm js-draft-drop" data-idx="${idx}">删</button></td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
          ${
            draft.imagings && draft.imagings.length
              ? `<div style="margin-top:14px;border-top:1px solid var(--slate-4);padding-top:12px;">
                  <div style="font-weight:700;margin-bottom:8px;">影像检查识别预览 (${draft.imagings.length}条)</div>
                  <div style="display:flex;flex-direction:column;gap:8px;max-height:220px;overflow:auto;">
                    ${draft.imagings
                      .map(
                        (im) => `<div style="padding:8px 10px;border:1px solid var(--slate-4);border-radius:8px;background:var(--slate-1);font-size:14px;">
                          <div style="display:flex;gap:6px;align-items:center;margin-bottom:4px;">
                            <strong>${esc(im.organ)}</strong>
                            <span class="badge st-neutral">${esc(im.modality)}</span>
                            ${im.grade_label ? `<span class="badge st-borderline_high">${esc(im.grade_label)}</span>` : ""}
                            ${im.max_diameter_mm ? `<span class="badge st-high">${im.max_diameter_mm} mm</span>` : ""}
                          </div>
                          <div class="sec-sub">${esc(im.conclusion_text)}</div>
                        </div>`
                      )
                      .join("")}
                  </div>
                </div>`
              : ""
          }
        </div>
      </div>
    </div>
  `;
}

function renderManualRowsBox(dictList) {
  const box = $("#manual-rows-box");
  if (!box) return;
  box.innerHTML = state.manualRows
    .map(
      (r, i) => `<div class="manual-row-grid">
        <select class="select-ctrl js-man-code" data-idx="${i}">
          ${dictList.map((d) => `<option value="${esc(d.code)}" ${r.indicator_code === d.code ? "selected" : ""}>${esc(d.canonical_name)} (${esc(d.standard_unit || "无单位")})</option>`).join("")}
        </select>
        <input class="input-ctrl js-man-val" data-idx="${i}" value="${esc(r.raw_value_text)}" placeholder="实测数值或定性结果" />
        <input class="input-ctrl js-man-unit" data-idx="${i}" value="${esc(r.raw_unit)}" placeholder="单位(留空用标准)" />
        <input class="input-ctrl js-man-ref" data-idx="${i}" value="${esc(r.ref_text)}" placeholder="参考范围(选填)" />
        <button type="button" class="btn btn-sm js-man-del" data-idx="${i}">移除</button>
      </div>`
    )
    .join("");

  $$(".js-man-code", box).forEach((s) => s.addEventListener("change", () => (state.manualRows[Number(s.dataset.idx)].indicator_code = s.value)));
  $$(".js-man-val", box).forEach((s) => s.addEventListener("input", () => (state.manualRows[Number(s.dataset.idx)].raw_value_text = s.value)));
  $$(".js-man-unit", box).forEach((s) => s.addEventListener("input", () => (state.manualRows[Number(s.dataset.idx)].raw_unit = s.value)));
  $$(".js-man-ref", box).forEach((s) => s.addEventListener("input", () => (state.manualRows[Number(s.dataset.idx)].ref_text = s.value)));
  $$(".js-man-del", box).forEach((b) =>
    b.addEventListener("click", () => {
      if (state.manualRows.length <= 1) return;
      state.manualRows.splice(Number(b.dataset.idx), 1);
      renderManualRowsBox(dictList);
    })
  );
}

function renderManualImagingsBox() {
  const box = $("#manual-imagings-box");
  if (!box) return;
  if (!state.manualImagings.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `
    <div style="border-top:1px solid var(--slate-3);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
      <div class="sec-sub" style="font-weight:600;">补充影像诊断结论（自动抽取分级标签及毫米病灶尺寸）</div>
      ${state.manualImagings
        .map(
          (im, i) => `<div class="manual-img-grid">
            <select class="select-ctrl js-img-organ" data-idx="${i}">
              ${ORGAN_OPTIONS.map((org) => `<option value="${esc(org)}" ${im.organ === org ? "selected" : ""}>${esc(org)}</option>`).join("")}
            </select>
            <input class="input-ctrl js-img-mod" data-idx="${i}" value="${esc(im.modality)}" placeholder="检查方式(CT/彩超)" />
            <input class="input-ctrl js-img-conc" data-idx="${i}" value="${esc(im.conclusion_text)}" placeholder="所见或结论原文（如 甲状腺结节 TI-RADS 2类，5.2mm×3.1mm）" />
            <button type="button" class="btn btn-sm js-img-del" data-idx="${i}">移除</button>
          </div>`
        )
        .join("")}
    </div>
  `;

  $$(".js-img-organ", box).forEach((s) => s.addEventListener("change", () => (state.manualImagings[Number(s.dataset.idx)].organ = s.value)));
  $$(".js-img-mod", box).forEach((s) => s.addEventListener("input", () => (state.manualImagings[Number(s.dataset.idx)].modality = s.value)));
  $$(".js-img-conc", box).forEach((s) => s.addEventListener("input", () => (state.manualImagings[Number(s.dataset.idx)].conclusion_text = s.value)));
  $$(".js-img-del", box).forEach((b) =>
    b.addEventListener("click", () => {
      state.manualImagings.splice(Number(b.dataset.idx), 1);
      renderManualImagingsBox();
    })
  );
}

function bindIngestEvents(inbox, dictList) {
  $("#btn-rescan-inbox")?.addEventListener("click", navActions.loadCurrentTab);

  $$(".js-parse-inbox").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const b = inbox.pending_batches[Number(btn.dataset.idx)];
      btn.disabled = true;
      btn.textContent = "解析中...";
      try {
        const draft = await apiFetch("/api/reports/parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            member_id: state.memberId,
            source_paths: b.source_files,
            label_hint: b.label,
          }),
        });
        state.activeDraft = draft;
        state.viewerPageIdx = 0;
        state.viewerZoom = 1.0;
        renderIngestWorkspace();
        showToast("原件解析完成，请核对后写入库", "ok");
      } catch (err) {
        showToast(err.message, "err");
        btn.disabled = false;
        btn.textContent = "解析核对";
      }
    });
  });

  const dz = $("#drop-zone");
  const fp = $("#file-picker");
  const uploadFiles = async (files) => {
    if (!files || !files.length) return;
    const fd = new FormData();
    fd.append("member_id", String(state.memberId));
    fd.append("label_hint", $("#up-label")?.value.trim() || "");
    fd.append("hospital_hint", $("#up-hosp")?.value.trim() || "");
    Array.from(files).forEach((f) => fd.append("files", f));
    dz.style.opacity = "0.6";
    try {
      const draft = await apiFetch("/api/reports/parse", { method: "POST", body: fd });
      state.activeDraft = draft;
      state.viewerPageIdx = 0;
      renderIngestWorkspace();
      showToast("上传文件已进入双栏核对工作台", "ok");
    } catch (err) {
      showToast(err.message, "err");
    } finally {
      dz.style.opacity = "1";
    }
  };
  dz?.addEventListener("click", () => fp.click());
  fp?.addEventListener("change", () => uploadFiles(fp.files));
  dz?.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("dragover");
  });
  dz?.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz?.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    uploadFiles(e.dataTransfer.files);
  });

  if (state.activeDraft) {
    const draft = state.activeDraft;
    $("#v-prev")?.addEventListener("click", () => {
      if (state.viewerPageIdx > 0) {
        state.viewerPageIdx -= 1;
        renderIngestWorkspace();
      }
    });
    $("#v-next")?.addEventListener("click", () => {
      if (state.viewerPageIdx < (draft.page_images?.length || 1) - 1) {
        state.viewerPageIdx += 1;
        renderIngestWorkspace();
      }
    });
    $("#v-page-sel")?.addEventListener("change", (e) => {
      state.viewerPageIdx = Number(e.target.value);
      renderIngestWorkspace();
    });
    $$(".js-zoom").forEach((b) =>
      b.addEventListener("click", () => {
        state.viewerZoom = Number(b.dataset.z);
        const img = $("#v-img");
        if (img) img.style.width = `${Math.round(state.viewerZoom * 100)}%`;
      })
    );
    $$(".js-jump-page").forEach((b) =>
      b.addEventListener("click", () => {
        state.viewerPageIdx = Math.max(0, Number(b.dataset.page));
        renderIngestWorkspace();
      })
    );
    $$(".js-draft-map").forEach((sel) =>
      sel.addEventListener("change", () => {
        const row = draft.indicators[Number(sel.dataset.idx)];
        row.indicator_code = sel.value;
        row.is_unmapped = !sel.value;
      })
    );
    $$(".js-draft-val").forEach((inp) =>
      inp.addEventListener("input", () => {
        draft.indicators[Number(inp.dataset.idx)].raw_value_text = inp.value;
      })
    );
    $$(".js-draft-unit").forEach((inp) =>
      inp.addEventListener("input", () => {
        draft.indicators[Number(inp.dataset.idx)].raw_unit = inp.value;
      })
    );
    $$(".js-draft-drop").forEach((b) =>
      b.addEventListener("click", () => {
        draft.indicators.splice(Number(b.dataset.idx), 1);
        renderIngestWorkspace();
      })
    );
    $("#btn-discard-draft")?.addEventListener("click", async () => {
      const did = draft.draft_id;
      state.activeDraft = null;
      renderIngestWorkspace();
      try {
        await apiFetch(`/api/staging/${encodeURIComponent(did)}`, { method: "DELETE" });
      } catch (_) {}
      showToast("已放弃草稿并清理暂存目录", "info");
    });
    $("#btn-confirm-draft")?.addEventListener("click", async () => {
      const rem = [];
      $$(".js-draft-rem").forEach((chk) => {
        if (!chk.checked) return;
        const r = draft.indicators[Number(chk.dataset.idx)];
        if (r && r.raw_name && r.indicator_code) {
          rem.push({ raw_name: r.raw_name, indicator_code: r.indicator_code });
        }
      });
      draft.report_meta.checkup_date = $("#d-date").value;
      draft.report_meta.checkup_label = $("#d-label").value.trim();
      draft.report_meta.hospital = $("#d-hosp").value.trim();
      try {
        const res = await apiFetch("/api/reports/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            draft_id: draft.draft_id,
            report_meta: draft.report_meta,
            indicators: draft.indicators,
            imagings: draft.imagings,
            remember_aliases: rem,
            allow_replace_duplicate: Boolean($("#d-replace-dup").checked),
          }),
        });
        state.activeDraft = null;
        state.overview = null;
        state.trends = null;
        state.matrix = null;
        state.imaging = null;
        await navActions.refreshMembers(state.memberId);
        await navActions.loadCurrentTab();
        showToast(`入库成功 (${res.saved_indicators} 项指标)，CSV 及档案已刷新`, "ok");
      } catch (err) {
        showToast(err.message, "err");
      }
    });
  }

  renderManualRowsBox(dictList);
  renderManualImagingsBox();
  $("#btn-add-manual-row")?.addEventListener("click", () => {
    state.manualRows.push({ indicator_code: "UA", raw_value_text: "", raw_unit: "", ref_text: "", note: "" });
    renderManualRowsBox(dictList);
  });
  $("#btn-add-manual-img")?.addEventListener("click", () => {
    state.manualImagings.push({ organ: "甲状腺", modality: "彩超", conclusion_text: "" });
    renderManualImagingsBox();
  });
  $("#manual-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const validInds = state.manualRows.filter((r) => r.raw_value_text.trim());
    const validImgs = state.manualImagings
      .filter((im) => im.conclusion_text.trim())
      .map((im) => ({
        organ: im.organ,
        modality: im.modality.trim() || "影像检查",
        exam_item_name: `${im.organ}${im.modality.trim() || "检查"}`,
        findings_text: im.conclusion_text.trim(),
        conclusion_text: im.conclusion_text.trim(),
      }));
    if (!validInds.length && !validImgs.length) {
      showToast("请至少填写一项检验指标或影像诊断结论", "err");
      return;
    }
    try {
      await apiFetch("/api/reports/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          member_id: state.memberId,
          checkup_date: $("#man-date").value,
          checkup_label: $("#man-label").value.trim(),
          hospital: $("#man-hosp").value.trim(),
          indicators: validInds,
          imagings: validImgs,
        }),
      });
      state.manualRows = [{ indicator_code: "UA", raw_value_text: "", raw_unit: "", ref_text: "", note: "" }];
      state.manualImagings = [];
      state.overview = null;
      state.trends = null;
      state.matrix = null;
      state.imaging = null;
      await navActions.refreshMembers(state.memberId);
      await navActions.loadCurrentTab();
      showToast("手工补录已写入并刷新历年走势及影像档案", "ok");
    } catch (err) {
      showToast(err.message, "err");
    }
  });

  $$(".js-view-rpt").forEach((b) =>
    b.addEventListener("click", () => openBatchDrawer(Number(b.dataset.id)))
  );

  $$(".js-hold-del").forEach((btn) => {
    const fill = $(".hold-fill", btn);
    let timer = null;
    let startTs = 0;
    const resetHold = () => {
      if (timer) cancelAnimationFrame(timer);
      timer = null;
      fill.style.width = "0%";
    };
    btn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      startTs = performance.now();
      const step = async (now) => {
        const pct = Math.min(100, ((now - startTs) / 1000) * 100);
        fill.style.width = `${pct}%`;
        if (pct >= 100) {
          timer = null;
          try {
            await apiFetch(`/api/reports/${btn.dataset.id}`, { method: "DELETE" });
            state.overview = null;
            state.trends = null;
            state.matrix = null;
            state.imaging = null;
            await navActions.refreshMembers(state.memberId);
            await navActions.loadCurrentTab();
            showToast("已安全撤回该体检批次并重算全部曲线", "ok");
          } catch (err) {
            resetHold();
            showToast(err.message, "err");
          }
        } else {
          timer = requestAnimationFrame(step);
        }
      };
      timer = requestAnimationFrame(step);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => {
      btn.addEventListener(ev, () => {
        if (timer) {
          const elapsed = performance.now() - startTs;
          resetHold();
          if (elapsed > 60 && elapsed < 980) {
            showToast("请长按撤回按钮保持 1 秒以确认删除", "info", 2000);
          }
        }
      });
    });
  });
}

export function renderIngestWorkspace() {
  const ws = $("#workspace");
  const inbox = state.inbox || { pending_batches: [], already_imported: [], skipped_duplicates: [] };
  const dictList = state.trends?.dictionary || [];

  const draftSection = state.activeDraft ? renderDualPaneDraftHtml(state.activeDraft, dictList) : "";

  ws.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:20px;">
      <div class="two-col-split">
        <div class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">本地报告目录智能扫描</h2>
              <div class="sec-sub">自动识别待导入新报告，自动过滤纯图封装重复 PDF 及长拼接图</div>
            </div>
            <button type="button" class="btn btn-sm btn-soft-blue" id="btn-rescan-inbox">重新扫描</button>
          </div>
          <div style="margin-bottom:12px;">
            ${
              inbox.pending_batches.length
                ? inbox.pending_batches
                    .map(
                      (b, idx) => `<div class="batch-row" style="cursor:default;">
                        <div>
                          <div style="font-weight:700;color:var(--slate-12);">${esc(b.label)} <span class="badge st-neutral">${esc(b.ingest_mode === "pdf_text" ? "电子PDF" : "截图OCR")}</span></div>
                          <div class="sec-sub">包含 ${b.file_count} 个文件</div>
                        </div>
                        <button type="button" class="btn btn-primary btn-sm js-parse-inbox" data-idx="${idx}">解析核对</button>
                      </div>`
                    )
                    .join("")
                : `<div class="callout" style="margin-bottom:8px;">当前成员目录已全部归档（已录入 ${inbox.already_imported.length} 批），暂无新增待导入报告。</div>`
            }
          </div>
          ${
            inbox.skipped_duplicates.length
              ? `<details style="font-size:14px;color:var(--slate-9);">
                  <summary style="cursor:pointer;font-weight:600;">已自动跳过 ${inbox.skipped_duplicates.length} 个重复冗余文件</summary>
                  <ul style="margin:8px 0 0;padding-left:18px;">
                    ${inbox.skipped_duplicates.map((s) => `<li><code>${esc(s.file)}</code>：${esc(s.reason)}</li>`).join("")}
                  </ul>
                </details>`
              : ""
          }
        </div>

        <div class="panel">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">新增上传体检报告或手机截图</h2>
              <div class="sec-sub">支持拖拽电子 PDF 或多张小程序连续截图进入双栏核对台</div>
            </div>
          </div>
          <div class="upload-meta-grid">
            <input class="input-ctrl" id="up-label" placeholder="年度标签（如 2026年度）" />
            <input class="input-ctrl" id="up-hosp" placeholder="机构名称（选填）" />
          </div>
          <div class="drop-zone" id="drop-zone" tabindex="0">
            <div style="font-weight:700;color:var(--blue-9);margin-bottom:4px;">点击选择文件或拖拽至此区域</div>
            <div class="sec-sub">支持 .pdf / .jpg / .jpeg / .png（单批次上限 50 MB，内存脱敏后入草稿区）</div>
            <input type="file" id="file-picker" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" class="hidden" />
          </div>
        </div>
      </div>

      ${draftSection}

      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">快捷手工补录早年体检断点</h2>
            <div class="sec-sub">适合补充只有零星纸质化验单或单科影像结论的早年年份记录</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btn-add-manual-row">+ 添加一项指标</button>
            <button type="button" class="btn btn-sm btn-soft-blue" id="btn-add-manual-img">+ 添加影像结论</button>
          </div>
        </div>
        <form id="manual-form" style="display:flex;flex-direction:column;gap:12px;">
          <div class="manual-meta-grid">
            <input class="input-ctrl" type="date" id="man-date" required />
            <input class="input-ctrl" id="man-label" placeholder="年度标签（如 2019年度补录）" required />
            <input class="input-ctrl" id="man-hosp" placeholder="体检机构（如 福建省人民医院）" required />
          </div>
          <div id="manual-rows-box" style="display:flex;flex-direction:column;gap:8px;"></div>
          <div id="manual-imagings-box"></div>
          <div style="display:flex;justify-content:flex-end;">
            <button type="submit" class="btn btn-primary">提交早年补录并刷新走势</button>
          </div>
        </form>
      </div>

      <div class="panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">已入库批次管理台账 (${state.reports.length}批)</h2>
            <div class="sec-sub">如需撤回错误批次，请按住撤回按钮保持 1 秒触发安全级联删除</div>
          </div>
          <div style="display:flex;gap:10px;">
            <a class="btn btn-sm" href="/api/export?format=csv&member_id=${state.memberId}" download>导出全量 CSV</a>
            <a class="btn btn-sm" href="/api/export?format=json&member_id=${state.memberId}" download>导出个人 JSON</a>
          </div>
        </div>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>体检日期</th><th>年度标签</th><th>体检机构</th><th>来源方式</th><th>指标 / 影像</th><th>批次操作</th></tr>
            </thead>
            <tbody>
              ${
                state.reports.length
                  ? state.reports
                      .map(
                        (r) => `<tr>
                          <td class="mono">${esc(r.checkup_date)}</td>
                          <td><strong>${esc(r.checkup_label)}</strong></td>
                          <td>${esc(r.hospital)}</td>
                          <td><span class="badge st-neutral">${esc(r.ingest_mode === "pdf_text" ? "电子PDF" : r.ingest_mode === "image_ocr" ? "截图OCR" : "手工补录")}</span></td>
                          <td class="mono">${Number(r.indicator_count || 0)} 项 / ${Number(r.imaging_count || 0)} 影像</td>
                          <td style="display:flex;gap:8px;align-items:center;">
                            <button type="button" class="btn btn-sm js-view-rpt" data-id="${r.id}">详情</button>
                            <button type="button" class="hold-del-btn js-hold-del" data-id="${r.id}" title="长按 1 秒安全撤回该批次">
                              <span class="hold-fill"></span>
                              <span style="position:relative;z-index:1;">长按撤回</span>
                            </button>
                          </td>
                        </tr>`
                      )
                      .join("")
                  : '<tr><td colspan="6" class="sec-sub">暂无已入库体检记录</td></tr>'
              }
            </tbody>
          </table>
        </div>
        <div class="mobile-cards">
          ${
            state.reports.length
              ? state.reports
                  .map(
                    (r) => `<div class="mobile-card-item">
                      <div class="mobile-card-head">
                        <div>
                          <strong style="color:var(--slate-12);">${esc(r.checkup_label)}</strong>
                          <div class="sec-sub mono">${esc(r.checkup_date)} / ${esc(r.hospital)}</div>
                        </div>
                        <span class="badge st-neutral">${esc(r.ingest_mode === "pdf_text" ? "电子PDF" : r.ingest_mode === "image_ocr" ? "截图OCR" : "手工补录")}</span>
                      </div>
                      <div class="mobile-card-kv">
                        <span class="sec-sub mono">${Number(r.indicator_count || 0)} 项 / ${Number(r.imaging_count || 0)} 影像</span>
                        <div style="display:flex;gap:8px;align-items:center;">
                          <button type="button" class="btn btn-sm js-view-rpt" data-id="${r.id}">详情</button>
                          <button type="button" class="hold-del-btn js-hold-del" data-id="${r.id}" title="长按 1 秒安全撤回该批次">
                            <span class="hold-fill"></span>
                            <span style="position:relative;z-index:1;">长按撤回</span>
                          </button>
                        </div>
                      </div>
                    </div>`
                  )
                  .join("")
              : '<div class="sec-sub">暂无已入库体检记录</div>'
          }
        </div>
      </div>
    </div>
  `;

  bindIngestEvents(inbox, dictList);
}
