/* 个人健康档案工作台前端主入口（纯离线原生 ES Modules） */
import { STATUS_META, state } from "./state.js";
import {
  $,
  $$,
  apiFetch,
  closeDrawer,
  closeMobilePicker,
  destroyCharts,
  esc,
  isMobileViewport,
  navActions,
  openDrawer,
  renderStatusBadge,
  showToast,
} from "./utils.js";
import { ensureVaultUnlocked, isStaticMode, lockVault } from "./vault.js";
import { destroyBody3D, renderBody3DWorkspace } from "./views/body3d.js";
import { renderImagingWorkspace } from "./views/imaging.js";
import { renderIngestWorkspace } from "./views/ingest.js";
import { mountTopbarAiButton } from "./views/insights.js";
import { renderOverview } from "./views/overview.js";
import { renderTrendChartArea, renderTrendsWorkspace } from "./views/trends.js";

function renderMemberPills() {
  const wrap = $("#member-pills");
  if (wrap) {
    wrap.innerHTML = state.members
      .map(
        (m) => `
      <button type="button" class="member-pill ${m.id === state.memberId ? "active" : ""}" data-member-id="${m.id}">
        <span>${esc(m.name)}</span>
        <span class="pill-cnt">${Number(m.report_count || 0)}份</span>
      </button>`
      )
      .join("");
    $$(".member-pill", wrap).forEach((btn) => {
      btn.addEventListener("click", () => switchMember(Number(btn.dataset.memberId)));
    });
  }
  const sel = $("#member-select");
  if (sel) {
    sel.innerHTML = state.members
      .map((m) => `<option value="${m.id}" ${m.id === state.memberId ? "selected" : ""}>${esc(m.name)} (${Number(m.report_count || 0)}份)</option>`)
      .join("");
  }
  const faceLbl = $("#member-select-label");
  if (faceLbl) {
    const cur = state.members.find((m) => m.id === state.memberId);
    faceLbl.textContent = cur ? `${cur.name} (${Number(cur.report_count || 0)}份)` : "选择成员";
  }
}

async function switchMember(memberId) {
  if (state.memberId === memberId && state.overview) return;
  state.memberId = memberId;
  state.overviewStratTab = "";
  state.overviewStratExpanded = {};
  state.selectedCode = "";
  state.selectedOrgan = "";
  state.selectedBodyOrganId = "";
  state.body3dMode = "checkup";
  state.body3dSportPanelTab = "plan";
  state.selectedSportZoneId = "";
  state.selectedPlanItemId = "";
  state.selectedReliefScenarioId = "";
  state.editingRecordId = null;
  state.overview = null;
  state.body3d = null;
  state.trends = null;
  state.matrix = null;
  state.imaging = null;
  state.inbox = null;
  state.reports = [];
  renderMemberPills();
  await loadCurrentTab();
}

export async function refreshMembers(preferId = null) {
  const members = await apiFetch("/api/members");
  state.members = members;
  if (preferId && members.some((m) => m.id === preferId)) {
    state.memberId = preferId;
  } else if (!state.memberId || !members.some((m) => m.id === state.memberId)) {
    const def = members.find((m) => m.is_default) || members[0];
    state.memberId = def ? def.id : null;
  }
  renderMemberPills();
}

export async function setActiveTab(tab, opts = {}) {
  state.activeTab = tab;
  state.matrixFullscreen = false;
  document.body.classList.remove("matrix-fs-mode");
  if (opts.trendsSubView) state.trendsSubView = opts.trendsSubView;
  document.body.classList.toggle("matrix-active", tab === "trends" && state.trendsSubView === "matrix");
  if (opts.selectedCode) state.selectedCode = opts.selectedCode;
  if (opts.selectedOrgan) state.selectedOrgan = opts.selectedOrgan;

  $$(".nav-tab, .mobile-nav-item").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tab);
  });
  if (isMobileViewport()) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  await loadCurrentTab();
}

export async function loadCurrentTab() {
  destroyCharts();
  destroyBody3D();
  const ws = $("#workspace");
  if (!state.memberId) {
    ws.innerHTML = '<div class="panel"><p>请先在右上角新增家庭成员。</p></div>';
    return;
  }
  ws.innerHTML = '<div class="skeleton"></div>';
  try {
    if (state.activeTab === "overview") {
      state.overview = await apiFetch(`/api/overview?member_id=${state.memberId}`);
      renderOverview();
    } else if (state.activeTab === "body3d") {
      state.body3d = await apiFetch(`/api/body3d?member_id=${state.memberId}`);
      await renderBody3DWorkspace();
    } else if (state.activeTab === "trends") {
      if (!state.trends) {
        state.trends = await apiFetch(`/api/trends?member_id=${state.memberId}`);
      }
      if (state.trendsSubView === "matrix" && !state.matrix) {
        state.matrix = await apiFetch(`/api/matrix?member_id=${state.memberId}`);
      }
      await renderTrendsWorkspace();
    } else if (state.activeTab === "imaging") {
      state.imaging = await apiFetch(`/api/imaging?member_id=${state.memberId}`);
      renderImagingWorkspace();
    } else if (state.activeTab === "ingest") {
      const [inbox, reports, trends] = await Promise.all([
        apiFetch(`/api/scan-inbox?member_id=${state.memberId}`),
        apiFetch(`/api/reports?member_id=${state.memberId}`),
        state.trends ? Promise.resolve(state.trends) : apiFetch(`/api/trends?member_id=${state.memberId}`),
      ]);
      state.inbox = inbox;
      state.reports = reports;
      state.trends = trends;
      renderIngestWorkspace();
    }
  } catch (err) {
    ws.innerHTML = `<div class="callout callout-warn"><span>加载失败：${esc(err.message)}</span></div>`;
    showToast(err.message, "err");
  }
}

function openMemberModal(mode = "create") {
  const modal = $("#member-modal");
  const titleEl = $("#member-modal-title");
  const delBtn = $("#btn-delete-member");
  const curMember = state.members.find((m) => m.id === state.memberId);

  modal.dataset.mode = mode;
  if (mode === "edit" && curMember) {
    titleEl.textContent = `管理成员档案（${curMember.name}）`;
    $("#m-name").value = curMember.name || "";
    $("#m-gender").value = curMember.gender || "U";
    $("#m-birth-year").value = curMember.birth_year || "";
    if (state.members.length > 1) {
      delBtn?.classList.remove("hidden");
    } else {
      delBtn?.classList.add("hidden");
    }
  } else {
    titleEl.textContent = "新增家庭成员档案";
    $("#member-form").reset();
    delBtn?.classList.add("hidden");
  }
  modal.classList.remove("hidden");
}

function bindGlobalModals() {
  const modal = $("#member-modal");
  $("#btn-add-member")?.addEventListener("click", () => openMemberModal("create"));
  $("#btn-edit-member")?.addEventListener("click", () => openMemberModal("edit"));
  ["#btn-close-member-modal", "#btn-cancel-member"].forEach((sel) => {
    $(sel)?.addEventListener("click", () => modal.classList.add("hidden"));
  });
  modal?.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });

  $("#btn-delete-member")?.addEventListener("click", async () => {
    const cur = state.members.find((m) => m.id === state.memberId);
    if (!cur) return;
    if (!window.confirm(`确定移除成员「${cur.name}」及其全部体检归档记录？此操作不可撤销。`)) return;
    try {
      await apiFetch(`/api/members/${cur.id}`, { method: "DELETE" });
      modal.classList.add("hidden");
      state.memberId = null;
      state.overview = null;
      state.trends = null;
      state.matrix = null;
      state.imaging = null;
      await refreshMembers();
      await loadCurrentTab();
      showToast(`已移除成员「${cur.name}」`, "ok");
    } catch (err) {
      showToast(err.message, "err");
    }
  });

  $("#member-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("#m-name").value.trim();
    const gender = $("#m-gender").value;
    const by = $("#m-birth-year").value.trim();
    const isEdit = modal.dataset.mode === "edit" && state.memberId;
    try {
      if (isEdit) {
        const updated = await apiFetch(`/api/members/${state.memberId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            gender,
            birth_year: by ? Number(by) : null,
          }),
        });
        modal.classList.add("hidden");
        state.overview = null;
        state.trends = null;
        state.matrix = null;
        await refreshMembers(updated.id);
        await loadCurrentTab();
        showToast(`已更新成员「${updated.name}」档案`, "ok");
      } else {
        const created = await apiFetch("/api/members", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            gender,
            birth_year: by ? Number(by) : null,
          }),
        });
        $("#member-form").reset();
        modal.classList.add("hidden");
        await refreshMembers(created.id);
        showToast(`已新增成员「${created.name}」`, "ok");
      }
    } catch (err) {
      showToast(err.message, "err");
    }
  });

  const drawer = $("#drawer-backdrop");
  drawer?.addEventListener("click", (e) => {
    if (e.target === drawer) closeDrawer();
  });

  const picker = $("#mobile-picker-backdrop");
  picker?.addEventListener("click", (e) => {
    if (e.target === picker) closeMobilePicker();
  });

  $("#member-select")?.addEventListener("change", (e) => {
    const mid = Number(e.target.value);
    if (mid) switchMember(mid);
  });

  $$(".nav-tab, .mobile-nav-item").forEach((btn) => {
    btn.addEventListener("click", () => setActiveTab(btn.dataset.tab));
  });
}

navActions.setActiveTab = setActiveTab;
navActions.loadCurrentTab = loadCurrentTab;
navActions.refreshMembers = refreshMembers;
navActions.openMemberManager = () => openMemberModal("edit");

window.HealthApp = {
  state,
  esc,
  apiFetch,
  showToast,
  renderStatusBadge,
  STATUS_META,
  loadCurrentTab,
  openDrawer,
  closeDrawer,
  renderTrendChartArea,
};

async function boot() {
  state.isStatic = isStaticMode();
  if (state.isStatic) {
    document.body.classList.add("mode-static");
    $("#btn-edit-member")?.classList.add("local-only");
    $("#btn-add-member")?.classList.add("local-only");
    document.querySelectorAll('.nav-tab[data-tab="ingest"]').forEach((el) => el.classList.add("local-only"));
    const ver = document.querySelector(".brand-ver");
    if (ver) ver.textContent = "加密镜像";
  }

  bindGlobalModals();
  mountTopbarAiButton();

  if (state.isStatic) {
    const actions = $("#top-actions");
    if (actions && !$("#btn-vault-lock")) {
      const lockBtn = document.createElement("button");
      lockBtn.id = "btn-vault-lock";
      lockBtn.type = "button";
      lockBtn.className = "btn btn-sm";
      lockBtn.textContent = "锁定";
      lockBtn.title = "清除本地解密状态并锁定";
      lockBtn.addEventListener("click", lockVault);
      actions.appendChild(lockBtn);
    }
  }

  try {
    const meta = await ensureVaultUnlocked();
    state.vaultGeneratedAt = meta.generatedAt || "";
    const syncTag = $("#mobile-sync-tag");
    if (syncTag && state.isStatic && state.vaultGeneratedAt) {
      syncTag.textContent = `快照 ${state.vaultGeneratedAt.slice(5, 10)}`;
    }
    await refreshMembers();
    await loadCurrentTab();
  } catch (err) {
    $("#workspace").innerHTML = `<div class="callout callout-warn"><span>初始化工作台失败：${esc(err.message)}</span></div>`;
  }
}

document.addEventListener("DOMContentLoaded", boot);
