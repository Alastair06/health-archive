/* M3 AI 趋势复盘及个人知识库单向归档抽屉 */
import { m3State, state } from "../state.js";
import { apiFetch, esc, openDrawer, renderSimpleMarkdown, showToast } from "../utils.js";

export function mountTopbarAiButton() {
  const actions = document.getElementById("top-actions");
  if (!actions || document.getElementById("btn-ai-review")) return;
  const btn = document.createElement("button");
  btn.id = "btn-ai-review";
  btn.type = "button";
  btn.className = "btn btn-sm btn-primary";
  btn.textContent = "AI 趋势复盘";
  btn.addEventListener("click", openAiInsightsDrawer);
  actions.appendChild(btn);
}

export async function openAiInsightsDrawer() {
  if (!state.memberId) return;
  openDrawer('<div class="skeleton"></div>');
  try {
    const list = await apiFetch(`/api/insights?member_id=${state.memberId}`);
    m3State.insightsHistory = list || [];
    if (!m3State.activeInsight || !list.some((x) => x.id === m3State.activeInsight.id)) {
      m3State.activeInsight = list[0] || null;
    }
    renderAiDrawerContent();
  } catch (err) {
    showToast(err.message, "err");
  }
}

export function renderAiDrawerContent() {
  const curMember = state.members.find((m) => m.id === state.memberId);
  const ins = m3State.activeInsight;

  openDrawer(`
    <div class="panel-head drawer-head-sticky">
      <div style="min-width:0;">
        <h2 class="panel-title">${esc(curMember ? curMember.name : "")} AI 趋势复盘</h2>
        <div class="sec-sub mob-hide-sub">汇总历年脱敏数值及阳性影像变化生成复盘报告，并支持单向沉淀至个人知识库</div>
      </div>
      <button type="button" class="btn btn-sm" id="drawer-close-btn">关闭</button>
    </div>

    ${
      state.isStatic
        ? '<div class="callout" style="margin-bottom:16px;">当前展示本地同步的历史 AI 复盘与就医清单（只读加密镜像）。如需重新生成或沉淀知识库，请在本地 Mac 工作台操作。</div>'
        : `<div class="panel" style="background:var(--slate-2);padding:16px;margin-bottom:16px;">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
              <div class="seg-switch">
                <button type="button" class="seg-btn ${m3State.insightScope === "multi_year_trend" ? "active" : ""}" id="ai-scope-trend" style="font-size:14px;padding:6px 12px;">多年趋势深度复盘</button>
                <button type="button" class="seg-btn ${m3State.insightScope === "visit_prep" ? "active" : ""}" id="ai-scope-visit" style="font-size:14px;padding:6px 12px;">专科就医前问题清单</button>
              </div>
              ${
                m3State.insightScope === "visit_prep"
                  ? `<input class="input-ctrl" id="ai-dept-input" value="${esc(m3State.insightDept)}" placeholder="输入拟就诊专科（如 消化内科 / 呼吸内科）" style="flex:1;min-width:220px;height:38px;" />`
                  : ""
              }
              <button type="button" class="btn btn-primary btn-sm" id="btn-gen-ai">生成 AI 分析报告</button>
            </div>
            <div class="sec-sub">报告正文仅使用已脱敏统计值，严禁向外部大模型发送身份证、手机号或工作单位名称。</div>
          </div>`
    }

    <div id="ai-gen-status"></div>

    ${
      ins
        ? `<article class="panel" style="margin-bottom:18px;">
            <div class="panel-head">
              <div>
                <h3 style="margin:0;font-size:18px;color:var(--slate-12);">${esc(ins.title)}</h3>
                <div class="sec-sub">生成时间：${esc(ins.created_at)} / 来源模型：${esc(ins.model_name || "本地容灾引擎")}</div>
              </div>
              ${state.isStatic ? "" : `<button type="button" class="btn btn-soft-blue btn-sm" id="btn-archive-kb" data-id="${ins.id}">单向沉淀至知识库</button>`}
            </div>
            <div id="ai-kb-result"></div>
            <div style="border-top:1px solid var(--slate-3);padding-top:12px;">
              ${renderSimpleMarkdown(ins.content_md)}
            </div>
          </article>`
        : `<div class="callout">${state.isStatic ? "暂无已同步的历史复盘报告。" : "点击上方「生成 AI 分析报告」，系统将综合多年异常走向及影像结论为您起草复盘报告。"}</div>`
    }

    ${
      m3State.insightsHistory.length
        ? `<div>
            <h3 style="font-size:16px;margin:0 0 8px;">已保存历史复盘 (${m3State.insightsHistory.length}条)</h3>
            ${m3State.insightsHistory
              .map(
                (it) => `<div class="batch-row js-pick-insight" data-id="${it.id}" style="${ins && ins.id === it.id ? "border-color:var(--blue-9);background:var(--blue-2);" : ""}">
                  <div>
                    <div style="font-weight:700;">${esc(it.title)}</div>
                    <div class="sec-sub">${esc(it.created_at)} / ${esc(it.model_name)}</div>
                  </div>
                  <span class="badge st-neutral">${it.scope === "visit_prep" ? "就医清单" : "趋势复盘"}</span>
                </div>`
              )
              .join("")}
          </div>`
        : ""
    }
  `);

  document.getElementById("ai-scope-trend")?.addEventListener("click", () => {
    m3State.insightScope = "multi_year_trend";
    renderAiDrawerContent();
  });
  document.getElementById("ai-scope-visit")?.addEventListener("click", () => {
    m3State.insightScope = "visit_prep";
    renderAiDrawerContent();
  });
  document.getElementById("ai-dept-input")?.addEventListener("input", (e) => {
    m3State.insightDept = e.target.value;
  });

  document.getElementById("btn-gen-ai")?.addEventListener("click", async () => {
    const btn = document.getElementById("btn-gen-ai");
    const box = document.getElementById("ai-gen-status");
    btn.disabled = true;
    btn.textContent = "大模型推演中...";
    box.innerHTML = '<div class="skeleton" style="margin-bottom:14px;"></div>';
    try {
      const res = await apiFetch("/api/insights/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          member_id: state.memberId,
          scope: m3State.insightScope,
          department: m3State.insightScope === "visit_prep" ? m3State.insightDept.trim() : "",
        }),
      });
      m3State.activeInsight = res;
      m3State.insightsHistory = await apiFetch(`/api/insights?member_id=${state.memberId}`);
      renderAiDrawerContent();
      showToast("已生成并落盘 03-趋势分析与可视化", "ok");
    } catch (err) {
      box.innerHTML = `<div class="callout callout-warn" style="margin-bottom:14px;">${esc(err.message)}</div>`;
      showToast(err.message, "err");
      btn.disabled = false;
      btn.textContent = "生成 AI 分析报告";
    }
  });

  document.getElementById("btn-archive-kb")?.addEventListener("click", async (e) => {
    const id = e.currentTarget.dataset.id;
    const resBox = document.getElementById("ai-kb-result");
    try {
      const out = await apiFetch(`/api/insights/${id}/archive-kb`, { method: "POST" });
      resBox.innerHTML = `<div class="callout" style="margin-bottom:12px;">已单向写入至知识库：<code style="word-break:break-all;">${esc(out.archived_path)}</code></div>`;
      showToast("已单向沉淀至 Obsidian 健康知识库", "ok");
    } catch (err) {
      showToast(err.message, "err");
    }
  });

  document.querySelectorAll(".js-pick-insight").forEach((el) => {
    el.addEventListener("click", () => {
      const picked = m3State.insightsHistory.find((x) => String(x.id) === String(el.dataset.id));
      if (picked) {
        m3State.activeInsight = picked;
        renderAiDrawerContent();
      }
    });
  });
}
