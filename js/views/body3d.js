/* 3D 数字人体顶级视图 V3.1（体检 / 跑步耐力 / 力量体格 + 骨骼贴体 3D 穴位光珠 + 循证训练推荐） */
import { state } from "../state.js";
import { $, apiFetch, esc, navActions, showToast } from "../utils.js";
import { isStaticMode } from "../vault.js";

const STATUS_META = {
  alert: { hex: 0xdc2626, css: "#dc2626", label: "重点异常", badgeCls: "b3d-st-alert" },
  watch: { hex: 0xd97706, css: "#d97706", label: "随访关注", badgeCls: "b3d-st-watch" },
  ok: { hex: 0x0071e3, css: "#0071e3", label: "正常稳定", badgeCls: "b3d-st-ok" },
};

const HIDE_VISCERAL_KEYWORDS = [
  "corpus cavernosum", "corpus spongiosum", "glans penis", "testis",
  "epididymis", "ductus deferens", "ejaculatory", "seminal gland",
  "urethra", "gingiva", "parotid", "sublingual", "submandibular",
  "tongue", "uvula", "soft palate", "omentum", "mesocolon", "meso-appendix",
];

const HIDE_MUSCLE_KEYWORDS = [
  "bursa", "tendon sheath", "retinaculum", "fascia", "aponeurosis",
  "septum", "ligament", "intermuscular", "sheath of rectus",
];

let threeSession = null;

export function destroyBody3D() {
  if (!threeSession) return;
  const s = threeSession;
  threeSession = null;
  s.disposed = true;
  if (s.rafId) cancelAnimationFrame(s.rafId);
  if (s.resizeObserver) s.resizeObserver.disconnect();
  if (s.onWindowResize) window.removeEventListener("resize", s.onWindowResize);
  if (s.controls) s.controls.dispose();
  if (s.renderer) {
    s.renderer.domElement.removeEventListener("pointerdown", s.onPointerDown);
    s.renderer.domElement.removeEventListener("pointerup", s.onPointerUp);
    s.renderer.domElement.removeEventListener("pointermove", s.onPointerMove);
    s.renderer.dispose();
    s.renderer.domElement.remove();
  }
  if (s.scene) {
    s.scene.traverse((obj) => {
      if (obj.geometry && typeof obj.geometry.dispose === "function") obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => { if (m && typeof m.dispose === "function") m.dispose(); });
      }
    });
  }
  if (s.envTexture && typeof s.envTexture.dispose === "function") s.envTexture.dispose();
  if (s.pmrem && typeof s.pmrem.dispose === "function") s.pmrem.dispose();
}

function getAssetBase() {
  return isStaticMode() ? "./vendor/body3d" : "/static/vendor/body3d";
}

function getEffectiveMode(payload) {
  if (!payload?.sports_modes?.enabled) return "checkup";
  return state.body3dMode === "running" || state.body3dMode === "strength" ? state.body3dMode : "checkup";
}

function getActiveOrgan(payload) {
  const organs = payload?.organs || [];
  if (!organs.length) return null;
  const hit = organs.find((o) => o.id === state.selectedBodyOrganId);
  if (hit) return hit;
  const pref = organs.find((o) => o.id === "knee_r" && o.severity !== "ok")
    || organs.find((o) => o.severity === "alert")
    || organs.find((o) => o.severity === "watch")
    || organs[0];
  state.selectedBodyOrganId = pref.id;
  return pref;
}

function getSportZones(payload, mode) {
  if (mode === "running") return payload?.sports_modes?.running || [];
  if (mode === "strength") return payload?.sports_modes?.strength || [];
  return [];
}

function getActiveSportZone(payload, mode) {
  const zones = getSportZones(payload, mode);
  if (!zones.length) return null;
  const hit = zones.find((z) => z.id === state.selectedSportZoneId);
  if (hit) return hit;
  const pref = mode === "strength"
    ? zones.find((z) => z.id === "str_abs_core") || zones[0]
    : zones.find((z) => z.id === "run_knee_guard") || zones[0];
  state.selectedSportZoneId = pref.id;
  return pref;
}

function getActiveReliefScenario(payload) {
  if (!state.selectedReliefScenarioId) return null;
  return (payload?.relief_scenarios || []).find((s) => s.id === state.selectedReliefScenarioId) || null;
}

function findPlanItem(payload, mode, planItemId) {
  if (!planItemId) return null;
  const plans = payload?.sports_modes?.plans;
  if (!plans) return null;
  if (mode === "running") {
    const rp = plans.running_plan;
    const w = (rp?.workouts || []).find((x) => x.id === planItemId);
    if (w) return w;
    const b = (rp?.synergy_core?.blocks || []).find((x) => x.id === planItemId);
    if (b) return b;
  } else if (mode === "strength") {
    for (const tpl of plans.strength_plan?.templates || []) {
      const d = (tpl.days || []).find((x) => x.id === planItemId);
      if (d) return d;
    }
  }
  return null;
}

function renderRunBarsHtml(daily) {
  const bars = daily?.weekly_run_bars || [];
  if (!bars.some((b) => Number(b.val || 0) > 0)) return "";
  const maxVal = Math.max(10, ...bars.map((b) => Number(b.val || 0)));
  return `<div class="b3d-bars" aria-label="近四周跑量趋势">
    ${bars.map((b) => {
      const pct = Math.max(12, Math.min(100, Math.round((Number(b.val || 0) / maxVal) * 100)));
      return `<div class="b3d-bar-col">
        <span class="b3d-bar-val tabular">${Number(b.val || 0)}</span>
        <div class="b3d-bar-fill ${b.spike ? "is-spike" : ""}" style="height:${pct}%" title="${esc(b.range)}: ${b.val} km"></div>
        <span class="b3d-bar-lbl tabular">${esc(b.label)}</span>
      </div>`;
    }).join("")}
  </div>`;
}

function renderReliefCardHtml(payload, selectedAcuId, fallbackAcuIds) {
  if (!state.body3dShowAcupoints) return "";
  const scenario = getActiveReliefScenario(payload);
  const allAcus = payload?.acupoints || [];
  const targetIds = scenario ? scenario.acupoint_ids : fallbackAcuIds;
  const list = allAcus.filter((a) => (targetIds || []).includes(a.id));
  const title = scenario ? `舒缓速查：${scenario.name}` : `日常舒缓穴位参考 (${list.length} 个)`;

  const stretchesHtml = scenario?.stretches?.length
    ? `<div class="b3d-stretch-list">
        ${scenario.stretches.map((st) => `
          <div class="b3d-stretch-item">
            <div class="b3d-stretch-title">${esc(st.title)}</div>
            <div class="b3d-stretch-detail">${esc(st.detail)}</div>
          </div>`).join("")}
      </div>`
    : "";

  return `<section class="b3d-card b3d-acu-card">
    <div class="b3d-card-head">
      <h3 class="b3d-card-title">${esc(title)}</h3>
      <span class="b3d-tag-teal">${esc(scenario ? scenario.category : "贴体光珠")}</span>
    </div>
    ${scenario ? `<p class="b3d-hero-sub" style="margin-bottom:8px;font-size:14px;">${esc(scenario.summary)}</p>` : ""}
    <div class="b3d-acu-disclaimer">${esc(payload.acupoint_disclaimer || "传统日常舒缓参考，非临床诊疗替代。")} 点击人体上的青色光珠或下方列表查看找穴指引。</div>
    <div class="b3d-acu-list">
      ${list.map((a) => `<button type="button" class="b3d-acu-item ${selectedAcuId === a.id ? "active" : ""}" data-acu-id="${esc(a.id)}">
        <div class="b3d-acu-name">${esc(a.name)}穴</div>
        <div class="b3d-acu-meta"><strong>找穴：</strong>${esc(a.landmark || a.desc)}</div>
        ${a.technique ? `<div class="b3d-acu-meta"><strong>手法：</strong>${esc(a.technique)}</div>` : ""}
        ${a.caution ? `<div class="b3d-acu-caution">注意：${esc(a.caution)}</div>` : ""}
      </button>`).join("")}
    </div>
    ${stretchesHtml}
  </section>`;
}

function renderCheckupInspectorHtml(payload, selectedAcuId) {
  const org = getActiveOrgan(payload);
  if (!org) return `<div class="b3d-card"><p class="b3d-muted">当前成员暂无可展示的器官数据。</p></div>`;
  const st = STATUS_META[org.severity] || STATUS_META.ok;
  const daily = payload.daily_health || {};
  const trackingOn = Boolean(payload.daily_tracking_enabled);
  const readOnly = isStaticMode();

  const indsHtml = org.indicators?.length
    ? org.indicators.map((it) => {
        const badgeCls = it.status === "high" || it.status === "low" || it.status === "abnormal_qualitative"
          ? "b3d-st-alert"
          : (it.status === "normal" || it.status === "protective_high" ? "b3d-st-ok" : "b3d-st-watch");
        return `<button type="button" class="b3d-metric-btn" data-jump-code="${esc(it.code)}">
          <div class="b3d-metric-left">
            <div class="b3d-metric-name">${esc(it.name)}</div>
            <div class="b3d-metric-ref tabular">参考 ${esc(it.ref)} · ${esc(it.checkup_date.slice(0, 7))}</div>
          </div>
          <div class="b3d-metric-right">
            <div class="b3d-metric-val tabular">${esc(it.value)}</div>
            <span class="b3d-mini-badge ${badgeCls}">${esc(it.status_label)} · ${esc(it.delta)}</span>
          </div>
        </button>`;
      }).join("")
    : `<div class="b3d-empty-inline">当前部位暂无关联化验指标记录。</div>`;

  const imgsHtml = org.imagings?.length
    ? `<div class="b3d-timeline">${org.imagings.map((im) => `
        <div class="b3d-tl-row ${im.has_positive ? "is-pos" : ""}">
          <div class="b3d-tl-head tabular">
            <span class="b3d-tl-date">${esc(im.date)}</span>
            <span class="b3d-tl-mod">${esc(im.modality)}${im.grade_label ? " · " + esc(im.grade_label) : ""}${im.dimensions_raw ? " · " + esc(im.dimensions_raw) : ""}</span>
          </div>
          <div class="b3d-tl-text">${esc(im.conclusion_text)}</div>
        </div>`).join("")}</div>`
    : `<div class="b3d-empty-inline">暂无该部位影像档案记录。</div>`;

  let appleHtml = "";
  if (!trackingOn) {
    appleHtml = `<div class="b3d-empty-inline">当前仅对主档案启用日常苹果健康同步，底层已预留多成员扩展字段。</div>`;
  } else if (Number(daily.record_count || 0) === 0) {
    appleHtml = `<div class="b3d-empty-inline">暂未同步苹果健康数据。请按配置指南设置每晚自动投递，或在飞书发送：<code class="b3d-code-sample">苹果健康：步数=9600 跑步=5.2 静息心率=56 HRV=62 睡眠=7.4</code></div>`;
  } else {
    const tiles = [
      { label: "7日均步数", val: daily.avg_steps_7d != null ? Math.round(daily.avg_steps_7d).toLocaleString() : "待同步" },
      { label: "7日累计跑量", val: daily.total_run_km_7d != null ? `${daily.total_run_km_7d} km` : "待同步" },
      { label: "静息心率(7日)", val: daily.avg_resting_hr_7d != null ? `${Math.round(daily.avg_resting_hr_7d)} bpm` : "待同步" },
      { label: "HRV 均值(7日)", val: daily.avg_hrv_7d != null ? `${Math.round(daily.avg_hrv_7d)} ms` : "待同步" },
      { label: "睡眠均值(7日)", val: daily.avg_sleep_7d != null ? `${daily.avg_sleep_7d} h` : "待同步" },
      { label: "最新体重", val: daily.latest_weight_kg != null ? `${daily.latest_weight_kg} kg` : "待同步" },
    ];
    appleHtml = `<div class="b3d-apple-grid">${tiles.map((t) => `<div class="b3d-apple-cell"><div class="b3d-apple-lbl">${esc(t.label)}</div><div class="b3d-apple-val tabular">${esc(t.val)}</div></div>`).join("")}</div>
      ${renderRunBarsHtml(daily)}
      <div class="b3d-muted tabular" style="font-size:13px;">已同步 ${daily.record_count} 天 · 最新 ${esc(daily.latest_date || "无")}${daily.latest_pace_text ? " · 最近配速 " + esc(daily.latest_pace_text) : ""}</div>`;
  }

  const organSyms = org.symptoms || [];
  let symBodyHtml = "";
  if (!trackingOn) {
    symBodyHtml = `<div class="b3d-empty-inline">当前成员暂未开启日常体感录入。</div>`;
  } else {
    const listHtml = organSyms.length
      ? organSyms.map((s) => `<div class="b3d-sym-item">
          <div class="b3d-sym-meta tabular">
            <span>${esc(String(s.logged_at || "").slice(0, 16))}${s.trigger_tag ? " · " + esc(s.trigger_tag) : ""}</span>
            <span class="b3d-sym-right"><strong>强度 ${Number(s.severity)}/10</strong><span class="b3d-src-tag">${s.source === "feishu" ? "飞书" : "网页"}</span>${!readOnly ? `<button type="button" class="b3d-del-sym" data-del-sym="${s.id}">删除</button>` : ""}</span>
          </div>
          <div class="b3d-sym-text">${esc(s.symptom_text)}</div>
        </div>`).join("")
      : `<div class="b3d-empty-inline">当前部位暂无体感记录。${readOnly ? "请在本地 Mac 或飞书发送「体感：...」。" : "可在下方直接记录，或在飞书发「体感：...」。"}</div>`;

    const formHtml = readOnly ? "" : `<form class="b3d-sym-form" id="b3d-sym-form">
      <div class="b3d-sym-row">
        <input class="input-ctrl" id="b3d-sym-text" placeholder="记录体感（如：跑完10公里外侧发紧）" maxlength="160" required />
        <select class="select-ctrl b3d-sev-select" id="b3d-sym-sev" aria-label="不适强度">${[1,2,3,4,5,6,7,8,9,10].map((n) => `<option value="${n}" ${n===3?"selected":""}>${n} 分</option>`).join("")}</select>
      </div>
      <div class="b3d-sym-row">
        <input class="input-ctrl" id="b3d-sym-trigger" placeholder="诱因标签（选填：跑步后/熬夜/久坐）" maxlength="40" />
        <button type="submit" class="btn btn-primary">记入「${esc(org.name)}」</button>
      </div>
    </form>`;
    symBodyHtml = `<div class="b3d-sym-list">${listHtml}</div>${formHtml}`;
  }

  return `
    ${renderReliefCardHtml(payload, selectedAcuId, org.acupoint_ids)}
    <section class="b3d-card b3d-hero-card" style="--b3d-accent:${st.css};">
      <div class="b3d-hero-top">
        <div>
          <h2 class="b3d-hero-title">${esc(org.name)}</h2>
          <div class="b3d-muted" style="font-size:13px;">${esc(payload.member?.name || "")} · 体检指标动态映射</div>
        </div>
        <span class="b3d-status-badge ${st.badgeCls}">${esc(st.label)}</span>
      </div>
      <p class="b3d-hero-sub">${esc(org.summary)}</p>
    </section>
    <section class="b3d-card">
      <div class="b3d-card-head"><h3 class="b3d-card-title">关联核心指标</h3><span class="b3d-muted" style="font-size:13px;">点击跳转历年曲线</span></div>
      <div class="b3d-metric-list">${indsHtml}</div>
    </section>
    <section class="b3d-card">
      <div class="b3d-card-head">
        <h3 class="b3d-card-title">历年影像随访</h3>
        ${org.imaging_link_organ ? `<button type="button" class="b3d-link-btn" data-jump-organ="${esc(org.imaging_link_organ)}">查看影像档案</button>` : `<span class="b3d-muted" style="font-size:13px;">${org.imagings?.length || 0} 条</span>`}
      </div>
      ${imgsHtml}
    </section>
    <section class="b3d-card">
      <div class="b3d-card-head"><h3 class="b3d-card-title">主观体感日志</h3><span class="b3d-muted" style="font-size:13px;">${organSyms.length} 条</span></div>
      ${symBodyHtml}
    </section>
    <section class="b3d-card">
      <div class="b3d-card-head"><h3 class="b3d-card-title">苹果健康日常汇总</h3><span class="b3d-muted" style="font-size:13px;">${trackingOn ? "通道 A" : "预留扩展"}</span></div>
      ${appleHtml}
    </section>`;
}

function renderSportPlanHtml(payload, mode) {
  const plans = payload?.sports_modes?.plans;
  if (!plans) return `<div class="b3d-card"><p class="b3d-muted">暂无训练推荐方案。</p></div>`;
  const activePlanId = state.selectedPlanItemId || "";

  if (mode === "running") {
    const rp = plans.running_plan;
    const kneeCls = rp.knee_status_level === "caution" ? "is-caution" : "is-steady";
    const kneeBadge = rp.knee_status_level === "caution" ? "膝盖黄灯 · 减负替跑" : "膝稳期 · 80/20 节奏";
    const syn = rp.synergy_core;
    return `
      <section class="b3d-card">
        <div class="b3d-card-head">
          <h3 class="b3d-card-title">长跑课型推荐</h3>
          <span class="b3d-status-badge ${rp.knee_status_level === "caution" ? "b3d-st-watch" : "b3d-st-ok"}">${esc(kneeBadge)}</span>
        </div>
        <div class="b3d-muted" style="font-size:13px;font-weight:600;">${esc(rp.framework)}</div>
        <div class="b3d-knee-banner ${kneeCls}">${esc(rp.knee_status_note)}</div>
        <div class="b3d-plan-list" style="margin-top:11px;">
          ${(rp.workouts || []).map((w) => `
            <button type="button" class="b3d-plan-item ${activePlanId === w.id ? "active" : ""}" data-plan-id="${esc(w.id)}">
              <div class="b3d-plan-head">
                <span style="display:inline-flex;align-items:center;gap:6px;">
                  <span class="b3d-plan-tag">${esc(w.tag)}</span>
                  <span class="b3d-plan-name">${esc(w.name)}</span>
                </span>
                <span class="b3d-plan-ratio">${esc(w.ratio)}</span>
              </div>
              <div class="b3d-plan-desc"><strong>强度：</strong>${esc(w.intensity)}</div>
              <div class="b3d-plan-desc">${esc(w.purpose)}</div>
              <div class="b3d-plan-rule">半月板守则：${esc(w.meniscus_rule)}${rp.knee_status_level === "caution" ? " · " + esc(w.alt_when_caution) : ""}</div>
            </button>`).join("")}
        </div>
      </section>

      <section class="b3d-card b3d-synergy-card">
        <div class="b3d-card-head">
          <h3 class="b3d-card-title">${esc(syn.title)}</h3>
          <span class="b3d-tag-teal">协同核心</span>
        </div>
        <p class="b3d-hero-sub" style="font-size:14px;margin-bottom:10px;">${esc(syn.schedule_rule)}</p>
        <div class="b3d-plan-list">
          ${(syn.blocks || []).map((b) => `
            <button type="button" class="b3d-plan-item ${activePlanId === b.id ? "active" : ""}" data-plan-id="${esc(b.id)}">
              <div class="b3d-plan-name">${esc(b.name)}</div>
              <div class="b3d-plan-desc">${esc(b.detail)}</div>
            </button>`).join("")}
        </div>
      </section>`;
  }

  const sp = plans.strength_plan;
  return `
    <section class="b3d-card">
      <div class="b3d-card-head">
        <h3 class="b3d-card-title">周训练组合推荐</h3>
        <span class="b3d-muted" style="font-size:13px;">点击点亮当日肌群</span>
      </div>
      <div class="b3d-muted" style="font-size:13px;font-weight:600;">${esc(sp.framework)}</div>
      <div class="b3d-guardrail-box" style="margin-top:8px;">${esc(sp.recovery_note)}</div>
    </section>
    ${(sp.templates || []).map((tpl) => `
      <section class="b3d-card">
        <div class="b3d-card-head">
          <h3 class="b3d-card-title">${esc(tpl.name)}</h3>
          <span class="b3d-plan-tag">${esc(tpl.freq)}</span>
        </div>
        <p class="b3d-hero-sub" style="font-size:14px;margin-bottom:10px;">${esc(tpl.summary)}</p>
        <div class="b3d-plan-list">
          ${(tpl.days || []).map((d) => `
            <button type="button" class="b3d-plan-item ${activePlanId === d.id ? "active" : ""}" data-plan-id="${esc(d.id)}">
              <div class="b3d-plan-name">${esc(d.label)}</div>
              <div class="b3d-plan-desc">${esc(d.detail)}</div>
            </button>`).join("")}
        </div>
      </section>`).join("")}`;
}

function renderSportDetailHtml(payload, mode) {
  const zone = getActiveSportZone(payload, mode);
  if (!zone) return `<div class="b3d-card"><p class="b3d-muted">暂无运动场景数据。</p></div>`;
  const st = STATUS_META[zone.severity] || STATUS_META.ok;
  const daily = payload.daily_health || {};
  const readOnly = isStaticMode();
  const modeLabel = mode === "strength" ? "力量体格" : "跑步耐力";
  const scen = (payload.relief_scenarios || []).find((s) => s.id === zone.relief_scenario_id);

  const indsHtml = zone.indicators?.length
    ? `<div class="b3d-metric-list">${zone.indicators.map((it) => {
        const badgeCls = it.status === "high" || it.status === "low" || it.status === "abnormal_qualitative"
          ? "b3d-st-alert"
          : (it.status === "normal" || it.status === "protective_high" ? "b3d-st-ok" : "b3d-st-watch");
        return `<button type="button" class="b3d-metric-btn" data-jump-code="${esc(it.code)}">
          <div class="b3d-metric-left"><div class="b3d-metric-name">${esc(it.name)}</div><div class="b3d-metric-ref tabular">参考 ${esc(it.ref)}</div></div>
          <div class="b3d-metric-right"><div class="b3d-metric-val tabular">${esc(it.value)}</div><span class="b3d-mini-badge ${badgeCls}">${esc(it.status_label)}</span></div>
        </button>`;
      }).join("")}</div>` : "";

  const imgsHtml = zone.imagings?.length
    ? `<div class="b3d-timeline" style="margin-top:10px;">${zone.imagings.map((im) => `
        <div class="b3d-tl-row ${im.has_positive ? "is-pos" : ""}">
          <div class="b3d-tl-head tabular"><span class="b3d-tl-date">${esc(im.date)}</span><span class="b3d-tl-mod">${esc(im.modality)}${im.grade_label ? " · " + esc(im.grade_label) : ""}</span></div>
          <div class="b3d-tl-text">${esc(im.conclusion_text)}</div>
        </div>`).join("")}</div>` : "";

  let appleSnippet = "";
  if (Number(daily.record_count || 0) > 0) {
    if (zone.apple_focus === "run_bars") {
      appleSnippet = `<div style="margin-top:10px;"><div class="b3d-muted" style="font-size:13px;font-weight:600;">近 4 周跑量趋势 (km)</div>${renderRunBarsHtml(daily)}</div>`;
    } else if (zone.apple_focus === "cardio") {
      appleSnippet = `<div class="b3d-apple-grid" style="margin-top:10px;margin-bottom:0;">
        <div class="b3d-apple-cell"><div class="b3d-apple-lbl">静息心率(7日)</div><div class="b3d-apple-val tabular">${daily.avg_resting_hr_7d != null ? Math.round(daily.avg_resting_hr_7d) + " bpm" : "待同步"}</div></div>
        <div class="b3d-apple-cell"><div class="b3d-apple-lbl">HRV 均值(7日)</div><div class="b3d-apple-val tabular">${daily.avg_hrv_7d != null ? Math.round(daily.avg_hrv_7d) + " ms" : "待同步"}</div></div>
      </div>`;
    } else {
      appleSnippet = `<div class="b3d-apple-grid" style="margin-top:10px;margin-bottom:0;">
        <div class="b3d-apple-cell"><div class="b3d-apple-lbl">7日均步数</div><div class="b3d-apple-val tabular">${daily.avg_steps_7d != null ? Math.round(daily.avg_steps_7d).toLocaleString() : "待同步"}</div></div>
        <div class="b3d-apple-cell"><div class="b3d-apple-lbl">睡眠均值(7日)</div><div class="b3d-apple-val tabular">${daily.avg_sleep_7d != null ? daily.avg_sleep_7d + " h" : "待同步"}</div></div>
      </div>`;
    }
  } else {
    appleSnippet = `<div class="b3d-empty-inline" style="margin-top:10px;font-size:13px;">苹果健康暂未同步数据；配置通道 A 后将自动联动负荷趋势。</div>`;
  }

  const exHtml = (zone.exercises || []).map((ex) => `
    <div class="b3d-ex-item">
      <div class="b3d-ex-head"><span class="b3d-ex-name">${esc(ex.name)}</span><span class="b3d-ex-target">${esc(ex.target)}</span></div>
      <div class="b3d-ex-cue">${esc(ex.cue)}</div>
      <div class="b3d-ex-caution">避坑：${esc(ex.caution)}</div>
    </div>`).join("");

  const syms = zone.symptoms || [];
  const symHtml = syms.length
    ? `<div class="b3d-sym-list">${syms.map((s) => `<div class="b3d-sym-item">
        <div class="b3d-sym-meta tabular"><span>${esc(String(s.logged_at || "").slice(0, 16))}${s.trigger_tag ? " · " + esc(s.trigger_tag) : ""}</span>
        <span class="b3d-sym-right"><strong>强度 ${Number(s.severity)}/10</strong>${!readOnly ? `<button type="button" class="b3d-del-sym" data-del-sym="${s.id}">删除</button>` : ""}</span></div>
        <div class="b3d-sym-text">${esc(s.symptom_text)}</div>
      </div>`).join("")}</div>`
    : `<div class="b3d-empty-inline">该肌群近期暂无不适体感，保持循序渐进。</div>`;

  const quickSymForm = readOnly ? "" : `<form class="b3d-sym-form" id="b3d-sym-form" data-target-organ="${esc(zone.symptom_organ_id || "spine")}">
    <div class="b3d-sym-row">
      <input class="input-ctrl" id="b3d-sym-text" placeholder="偶发不适记一笔（无需日常打卡）" maxlength="160" required />
      <select class="select-ctrl b3d-sev-select" id="b3d-sym-sev" aria-label="不适强度">${[1,2,3,4,5,6,7,8,9,10].map((n) => `<option value="${n}" ${n===3?"selected":""}>${n} 分</option>`).join("")}</select>
    </div>
    <button type="submit" class="btn btn-sm btn-primary" style="align-self:flex-end;">记入体感</button>
  </form>`;

  return `
    <section class="b3d-card b3d-hero-card" style="--b3d-accent:${st.css};">
      <div class="b3d-hero-top">
        <div><h2 class="b3d-hero-title">${esc(zone.name)}</h2><div class="b3d-muted" style="font-size:13px;">${esc(modeLabel)} · 零手工打卡自动驱动</div></div>
        <span class="b3d-status-badge ${st.badgeCls}">${esc(st.label)}</span>
      </div>
      <div class="b3d-guardrail-box">${esc(zone.guardrail_hint)}</div>
    </section>
    <section class="b3d-card">
      <div class="b3d-card-head"><h3 class="b3d-card-title">1. 体检护栏及负荷</h3><span class="b3d-muted" style="font-size:13px;">自动映射</span></div>
      ${indsHtml}${imgsHtml}${appleSnippet}
    </section>
    <section class="b3d-card">
      <div class="b3d-card-head"><h3 class="b3d-card-title">2. 安全练法参考</h3><span class="b3d-muted" style="font-size:13px;">精简要点</span></div>
      <div class="b3d-ex-list">${exHtml}</div>
    </section>
    <section class="b3d-card">
      <div class="b3d-card-head">
        <h3 class="b3d-card-title">3. 体感及舒缓放松</h3>
        ${scen ? `<button type="button" class="b3d-link-btn" data-open-relief="${esc(scen.id)}">查看「${esc(scen.name)}」穴位包</button>` : ""}
      </div>
      ${symHtml}${quickSymForm}
    </section>`;
}

function renderInspectorHtml(payload, selectedAcuId) {
  const mode = getEffectiveMode(payload);
  if (mode === "checkup") return renderCheckupInspectorHtml(payload, selectedAcuId);

  const subTab = state.body3dSportPanelTab === "detail" ? "detail" : "plan";
  const planLabel = mode === "running" ? "课型推荐" : "周训练方案";
  const detailLabel = mode === "running" ? "部位护栏详情" : "单肌群详情";
  const activeZone = getActiveSportZone(payload, mode);

  return `
    ${state.body3dShowAcupoints ? renderReliefCardHtml(payload, selectedAcuId, activeZone?.acupoint_ids || []) : ""}
    <div class="b3d-submode-tabs" role="tablist" aria-label="运动面板切换">
      <button type="button" class="b3d-submode-btn ${subTab === "plan" ? "active" : ""}" data-subtab="plan">${esc(planLabel)}</button>
      <button type="button" class="b3d-submode-btn ${subTab === "detail" ? "active" : ""}" data-subtab="detail">${esc(detailLabel)}</button>
    </div>
    ${subTab === "plan" ? renderSportPlanHtml(payload, mode) : renderSportDetailHtml(payload, mode)}
  `;
}

function renderOrganLists(payload) {
  const mode = getEffectiveMode(payload);
  const items = mode === "checkup" ? (payload.organs || []) : getSportZones(payload, mode);
  const activeId = mode === "checkup" ? getActiveOrgan(payload)?.id : getActiveSportZone(payload, mode)?.id;

  const desktopList = $("#b3d-organ-rail");
  if (desktopList) {
    desktopList.innerHTML = items.map((o) => {
      const st = STATUS_META[o.severity] || STATUS_META.ok;
      const cnt = mode === "checkup" ? Number(o.anomaly_count || 0) + (o.symptoms?.length || 0) : (o.exercises?.length || 0);
      return `<button type="button" class="b3d-rail-item ${activeId === o.id ? "active" : ""}" data-item-id="${esc(o.id)}">
        <span class="b3d-dot" style="background:${st.css};"></span>
        <span class="b3d-rail-name">${esc(o.name)}</span>
        ${cnt > 0 ? `<span class="b3d-rail-cnt tabular">${cnt}</span>` : ""}
      </button>`;
    }).join("");
    desktopList.querySelectorAll("[data-item-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!threeSession) return;
        if (mode === "checkup") threeSession.selectOrgan(btn.dataset.itemId, true);
        else { state.body3dSportPanelTab = "detail"; state.selectedPlanItemId = ""; threeSession.selectSportZone(btn.dataset.itemId, true); }
      });
    });
  }

  const strip = $("#b3d-mobile-strip");
  if (strip) {
    strip.innerHTML = items.map((o) => {
      const st = STATUS_META[o.severity] || STATUS_META.ok;
      return `<button type="button" class="b3d-chip ${activeId === o.id ? "active" : ""}" data-item-id="${esc(o.id)}">
        <span class="b3d-dot" style="background:${st.css};"></span>
        <span>${esc(o.name)}</span>
      </button>`;
    }).join("");
    strip.querySelectorAll("[data-item-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!threeSession) return;
        if (mode === "checkup") threeSession.selectOrgan(btn.dataset.itemId, true);
        else { state.body3dSportPanelTab = "detail"; state.selectedPlanItemId = ""; threeSession.selectSportZone(btn.dataset.itemId, true); }
      });
    });
  }
}

function renderReliefBar(payload) {
  const bar = $("#b3d-relief-bar");
  if (!bar) return;
  bar.classList.toggle("hidden", !state.body3dShowAcupoints);
  if (!state.body3dShowAcupoints) return;
  const scenarios = payload.relief_scenarios || [];
  bar.innerHTML = `<span class="b3d-relief-lbl">舒缓速查：</span>
    <button type="button" class="b3d-relief-pill ${!state.selectedReliefScenarioId ? "active" : ""}" data-relief-id="">全部穴位</button>
    ${scenarios.map((sc) => `<button type="button" class="b3d-relief-pill ${state.selectedReliefScenarioId === sc.id ? "active" : ""}" data-relief-id="${esc(sc.id)}">${esc(sc.name)}</button>`).join("")}`;
  bar.querySelectorAll("[data-relief-id]").forEach((btn) => {
    btn.addEventListener("click", () => { if (threeSession) threeSession.selectReliefScenario(btn.dataset.reliefId); });
  });
}

function bindInspectorEvents(payload, refreshCb) {
  const box = $("#b3d-inspector");
  if (!box) return;

  box.querySelectorAll("[data-subtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.body3dSportPanelTab = btn.dataset.subtab;
      if (btn.dataset.subtab === "detail") state.selectedPlanItemId = "";
      if (threeSession) { threeSession.refreshAndInspect(); }
    });
  });
  box.querySelectorAll("[data-plan-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (threeSession) threeSession.selectPlanItem(btn.dataset.planId);
    });
  });
  box.querySelectorAll("[data-jump-code]").forEach((btn) => {
    btn.addEventListener("click", () => navActions.setActiveTab("trends", { trendsSubView: "curve", selectedCode: btn.dataset.jumpCode }));
  });
  box.querySelectorAll("[data-jump-organ]").forEach((btn) => {
    btn.addEventListener("click", () => navActions.setActiveTab("imaging", { selectedOrgan: btn.dataset.jumpOrgan }));
  });
  box.querySelectorAll("[data-acu-id]").forEach((btn) => {
    btn.addEventListener("click", () => { if (threeSession) threeSession.selectAcupoint(btn.dataset.acuId); });
  });
  box.querySelectorAll("[data-open-relief]").forEach((btn) => {
    btn.addEventListener("click", () => { if (threeSession) threeSession.openReliefScenario(btn.dataset.openRelief); });
  });
  box.querySelectorAll("[data-del-sym]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = Number(btn.dataset.delSym);
      if (!sid) return;
      try {
        await apiFetch(`/api/symptoms/${sid}`, { method: "DELETE" });
        showToast("已删除该条体感记录", "ok");
        await refreshCb();
      } catch (err) { showToast(err.message, "err"); }
    });
  });

  $("#b3d-sym-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    const text = ($("#b3d-sym-text")?.value || "").trim();
    const sev = Number($("#b3d-sym-sev")?.value || 3);
    const trigger = ($("#b3d-sym-trigger")?.value || "").trim();
    if (!text) return;
    const organId = formEl.dataset.targetOrgan || getActiveOrgan(payload)?.id || "spine";
    try {
      await apiFetch("/api/symptoms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ member_id: state.memberId, organ_id: organId, symptom_text: text, severity: sev, trigger_tag: trigger, source: "web" }),
      });
      showToast("已记入体感日志", "ok");
      await refreshCb();
    } catch (err) { showToast(err.message, "err"); }
  });
}

export async function renderBody3DWorkspace() {
  destroyBody3D();
  const ws = $("#workspace");
  const payload = state.body3d;
  if (!payload || !ws) {
    if (ws) ws.innerHTML = `<div class="callout callout-warn"><span>未加载到 3D 人体数据</span></div>`;
    return;
  }

  const mode = getEffectiveMode(payload);
  const sportsEnabled = Boolean(payload.sports_modes?.enabled);
  const sideTitle = mode === "checkup" ? "部位索引" : (mode === "running" ? "跑步耐力区" : "力量体格肌群");
  const sideSub = mode === "checkup" ? (payload.member?.gender === "F" ? "女性解剖映射" : "男性解剖映射") : "3D 肌肉层";
  const sideFoot = sportsEnabled ? "体检 + 苹果健康自动驱动" : "纯净体检 + 舒缓速查";

  ws.innerHTML = `
    <section class="b3d-shell">
      <aside class="b3d-sidebar" aria-label="部位索引">
        <div class="b3d-sidebar-head">
          <h2 class="b3d-sidebar-title" id="b3d-side-title">${esc(sideTitle)}</h2>
          <span class="b3d-muted" style="font-size:13px;" id="b3d-side-sub">${esc(sideSub)}</span>
        </div>
        <div class="b3d-rail-list" id="b3d-organ-rail"></div>
        <div class="b3d-sidebar-foot">${esc(sideFoot)}</div>
      </aside>

      <section class="b3d-stage-col">
        <div class="b3d-toolbar">
          ${sportsEnabled ? `<div class="b3d-seg b3d-mode-switch" id="b3d-mode-switch" role="group" aria-label="场景模式">
            <button type="button" class="b3d-seg-btn ${mode === "checkup" ? "active" : ""}" data-mode="checkup">体检模式</button>
            <button type="button" class="b3d-seg-btn ${mode === "running" ? "active" : ""}" data-mode="running">跑步耐力</button>
            <button type="button" class="b3d-seg-btn ${mode === "strength" ? "active" : ""}" data-mode="strength">力量体格</button>
          </div>` : ""}
          <div class="b3d-seg" id="b3d-camera-presets" role="group" aria-label="视角切换">
            <button type="button" class="b3d-seg-btn active" data-view="full">全身</button>
            <button type="button" class="b3d-seg-btn" data-view="torso">躯干</button>
            <button type="button" class="b3d-seg-btn" data-view="back">背部</button>
            <button type="button" class="b3d-seg-btn" data-view="knee">右膝</button>
          </div>
          <div class="b3d-seg ${mode === "checkup" ? "" : "hidden"}" id="b3d-layer-modes" role="group" aria-label="通透层级">
            <button type="button" class="b3d-seg-btn ${state.body3dLayerMode === "xray" ? "active" : ""}" data-layer="xray">X光通透</button>
            <button type="button" class="b3d-seg-btn ${state.body3dLayerMode === "balanced" ? "active" : ""}" data-layer="balanced">均衡</button>
            <button type="button" class="b3d-seg-btn ${state.body3dLayerMode === "viscera" ? "active" : ""}" data-layer="viscera">内脏</button>
          </div>
          <button type="button" class="b3d-acu-toggle" id="b3d-btn-acu" aria-pressed="${state.body3dShowAcupoints ? "true" : "false"}">
            <span class="b3d-acu-dot"></span>
            <span>穴位参考</span>
          </button>
        </div>

        <div class="b3d-relief-bar ${state.body3dShowAcupoints ? "" : "hidden"}" id="b3d-relief-bar" aria-label="舒缓速查场景"></div>

        <div class="b3d-canvas-wrap" id="b3d-canvas-wrap">
          <div class="b3d-overlay-layer" id="b3d-anchor-layer"></div>
          <div class="b3d-overlay-layer ${state.body3dShowAcupoints ? "" : "hidden"}" id="b3d-acu-layer">
            <div class="b3d-acu-tip" id="b3d-acu-tip"></div>
          </div>
          <div class="b3d-loading" id="b3d-loading">
            <div class="b3d-spinner"></div>
            <div class="b3d-loading-title" id="b3d-loading-title">正在按需加载 3D 人体引擎...</div>
            <div class="b3d-loading-sub" id="b3d-loading-sub">首次进入加载离线医学白模（约 3.6 MB）</div>
          </div>
        </div>

        <div class="b3d-mobile-strip" id="b3d-mobile-strip" aria-label="部位快速选择"></div>

        <div class="b3d-legend-bar">
          <div class="b3d-legend-items">
            <span class="b3d-legend-it"><span class="b3d-dot" style="background:#dc2626"></span>重点异常</span>
            <span class="b3d-legend-it"><span class="b3d-dot" style="background:#d97706"></span>随访关注</span>
            <span class="b3d-legend-it"><span class="b3d-dot" style="background:#0071e3"></span>正常稳定</span>
            <span class="b3d-legend-it ${state.body3dShowAcupoints ? "" : "hidden"}" id="b3d-legend-acu"><span class="b3d-dot" style="background:#0d9488"></span>贴体穴位光珠</span>
          </div>
          <span class="b3d-muted" style="font-size:13px;">拖拽旋转 · 滚轮缩放 · 点击部位或光珠</span>
        </div>
      </section>

      <aside class="b3d-inspector-col" id="b3d-inspector" aria-label="部位详情"></aside>
    </section>
  `;

  const reloadBody3DData = async () => {
    const fresh = await apiFetch(`/api/body3d?member_id=${state.memberId}`);
    state.body3d = fresh;
    await renderBody3DWorkspace();
  };

  renderOrganLists(payload);
  renderReliefBar(payload);
  const inspectorEl = $("#b3d-inspector");
  if (inspectorEl) {
    inspectorEl.innerHTML = renderInspectorHtml(payload, "");
    bindInspectorEvents(payload, reloadBody3DData);
  }

  await mountThreeScene(payload, reloadBody3DData);
}

async function mountThreeScene(payload, reloadBody3DData) {
  const wrap = $("#b3d-canvas-wrap");
  if (!wrap) return;

  const session = {
    disposed: false,
    rafId: 0,
    resizeObserver: null,
    onWindowResize: null,
    renderer: null,
    scene: null,
    controls: null,
    pmrem: null,
    envTexture: null,
    onPointerDown: null,
    onPointerUp: null,
    onPointerMove: null,
    selectedAcuId: "",
    hoveredAcuId: "",
    selectOrgan: () => {},
    selectSportZone: () => {},
    selectPlanItem: () => {},
    selectAcupoint: () => {},
    selectReliefScenario: () => {},
    openReliefScenario: () => {},
    refreshAndInspect: () => {},
  };
  threeSession = session;

  let THREE, OrbitControls, RoomEnvironment, DRACOLoader, GLTFLoader;
  try {
    [THREE, { OrbitControls }, { RoomEnvironment }, { DRACOLoader }, { GLTFLoader }] = await Promise.all([
      import("three"),
      import("three/addons/controls/OrbitControls.js"),
      import("three/addons/environments/RoomEnvironment.js"),
      import("three/addons/loaders/DRACOLoader.js"),
      import("three/addons/loaders/GLTFLoader.js"),
    ]);
  } catch (err) {
    $("#b3d-loading-title") && ($("#b3d-loading-title").textContent = "3D 引擎模块加载失败");
    $("#b3d-loading-sub") && ($("#b3d-loading-sub").textContent = String(err?.message || err));
    return;
  }
  if (session.disposed) return;

  const scene = new THREE.Scene();
  session.scene = scene;
  const camera = new THREE.PerspectiveCamera(34, 1, 0.02, 40);
  camera.position.set(0.24, 1.02, 3.2);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  } catch (err) {
    $("#b3d-loading-title") && ($("#b3d-loading-title").textContent = "当前浏览器未启用 WebGL");
    $("#b3d-loading-sub") && ($("#b3d-loading-sub").textContent = "请在右侧查看全部指标、影像及练法参考。");
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  wrap.insertBefore(renderer.domElement, wrap.firstChild);
  session.renderer = renderer;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  session.pmrem = pmrem;
  session.envTexture = envTex;

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
  keyLight.position.set(2.4, 3.4, 3.2);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(0xeef4ff, 0.78);
  fillLight.position.set(-2.6, 1.8, 1.4);
  scene.add(fillLight);
  const rimLight = new THREE.DirectionalLight(0xffffff, 0.68);
  rimLight.position.set(0, 2.2, -3.2);
  scene.add(rimLight);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xdbe2ea, 0.65));

  const floorCanvas = document.createElement("canvas");
  floorCanvas.width = 256; floorCanvas.height = 256;
  const fctx = floorCanvas.getContext("2d");
  const fgrad = fctx.createRadialGradient(128, 128, 10, 128, 128, 118);
  fgrad.addColorStop(0, "rgba(15, 23, 42, 0.14)");
  fgrad.addColorStop(0.55, "rgba(15, 23, 42, 0.04)");
  fgrad.addColorStop(1, "rgba(15, 23, 42, 0)");
  fctx.fillStyle = fgrad; fctx.fillRect(0, 0, 256, 256);
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15, 1.15),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(floorCanvas), transparent: true, depthWrite: false })
  );
  shadowPlane.rotation.x = -Math.PI / 2; shadowPlane.position.y = 0.002;
  scene.add(shadowPlane);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.07; controls.enablePan = false;
  controls.minDistance = 0.48; controls.maxDistance = 4.6;
  controls.target.set(0, 0.92, 0); controls.update();
  session.controls = controls;

  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const acuBeadGroup = new THREE.Group();
  acuBeadGroup.visible = Boolean(state.body3dShowAcupoints);
  scene.add(acuBeadGroup);

  const skeletonMeshes = [];
  const visceralMeshes = [];
  const muscleMeshes = [];
  let muscleGroup = null;
  let muscleLoadingPromise = null;
  const customPickables = [];
  const organMeshMap = new Map();
  const organPositions = new Map();
  const sportPositions = new Map();
  const anchorBtns = new Map();
  const acuPositions = new Map(); // acuId -> THREE.Vector3 (anchored directly on bone!)
  const acuBeads = new Map();     // acuId -> { mesh, halo }
  const acuPickables = [];
  let heartMarker = null;

  const boneMatXray = new THREE.MeshPhysicalMaterial({ color: 0xcbd5e1, roughness: 0.44, metalness: 0.06, transparent: true, opacity: 0.46, depthWrite: false });
  const boneMatBalanced = new THREE.MeshPhysicalMaterial({ color: 0xdbe2eb, roughness: 0.48, metalness: 0.04, transparent: true, opacity: 0.88, depthWrite: true });
  const boneMatSubtle = new THREE.MeshPhysicalMaterial({ color: 0xcbd5e1, roughness: 0.5, metalness: 0.02, transparent: true, opacity: 0.24, depthWrite: false });
  const neutralVisceraMat = new THREE.MeshPhysicalMaterial({ color: 0x94a3b8, roughness: 0.34, metalness: 0.04, clearcoat: 0.38, clearcoatRoughness: 0.25, transparent: true, opacity: 0.46 });
  const neutralMuscleMat = new THREE.MeshPhysicalMaterial({ color: 0xcbd5e1, roughness: 0.52, metalness: 0.02, transparent: true, opacity: 0.32, depthWrite: false });

  const acuBeadNormalMat = new THREE.MeshPhysicalMaterial({ color: 0x0d9488, emissive: 0x0d9488, emissiveIntensity: 0.65, roughness: 0.18, metalness: 0.05, clearcoat: 0.9, depthTest: false });
  const acuBeadActiveMat = new THREE.MeshPhysicalMaterial({ color: 0x14b8a6, emissive: 0x5eead4, emissiveIntensity: 1.0, roughness: 0.12, metalness: 0.05, clearcoat: 1.0, depthTest: false });
  const acuHaloMat = new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.26, depthWrite: false, depthTest: false });

  function createOrganMaterial(severity, isSel) {
    const meta = STATUS_META[severity] || STATUS_META.ok;
    return new THREE.MeshPhysicalMaterial({
      color: meta.hex, emissive: meta.hex, emissiveIntensity: isSel ? 0.42 : 0.14,
      roughness: 0.28, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.18,
      transparent: true, opacity: isSel ? 0.95 : 0.82,
    });
  }

  function createMuscleHighlightMaterial(severity) {
    const meta = STATUS_META[severity] || STATUS_META.ok;
    return new THREE.MeshPhysicalMaterial({
      color: meta.hex, emissive: meta.hex, emissiveIntensity: 0.34,
      roughness: 0.38, metalness: 0.04, clearcoat: 0.3, clearcoatRoughness: 0.32,
      transparent: true, opacity: 0.92, depthWrite: true,
    });
  }

  const fly = { active: false, startSph: new THREE.Spherical(), targetSph: new THREE.Spherical(), startLook: new THREE.Vector3(), targetLook: new THREE.Vector3(), progress: 0, duration: 0.68 };
  function startCameraFly(camPos, lookPos) {
    if (!Number.isFinite(camPos.x) || !Number.isFinite(camPos.y) || !Number.isFinite(camPos.z) ||
        !Number.isFinite(lookPos.x) || !Number.isFinite(lookPos.y) || !Number.isFinite(lookPos.z)) return;
    fly.active = true; fly.progress = 0;
    fly.startLook.copy(controls.target); fly.targetLook.copy(lookPos);
    fly.startSph.setFromVector3(camera.position.clone().sub(controls.target));
    fly.targetSph.setFromVector3(camPos.clone().sub(lookPos));
    let dTheta = fly.targetSph.theta - fly.startSph.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    fly.targetSph.theta = fly.startSph.theta + dTheta;
  }
  controls.addEventListener("start", () => { fly.active = false; });

  function getMeshDisplayName(obj) {
    let cur = obj;
    while (cur) {
      if (cur.userData?.za_name) return String(cur.userData.za_name);
      cur = cur.parent;
    }
    cur = obj;
    while (cur) {
      if (cur.name) return String(cur.name).replace(/_/g, " ");
      cur = cur.parent;
    }
    return "";
  }

  const base = getAssetBase();
  const draco = new DRACOLoader();
  draco.setDecoderPath(`${base}/draco/`);
  const loader = new GLTFLoader();
  loader.setDRACOLoader(draco);
  const loadOne = (url) => new Promise((res, rej) => loader.load(url, res, undefined, rej));

  function buildBoneAnchoredBeads() {
    const boneBoxMap = new Map();
    skeletonMeshes.forEach((m) => {
      const nl = (m.userData.zaName || "").toLowerCase().trim();
      if (!nl) return;
      const b = new THREE.Box3().setFromObject(m);
      if (b.isEmpty() || !Number.isFinite(b.min.x)) return;
      if (!boneBoxMap.has(nl)) boneBoxMap.set(nl, b);
      else boneBoxMap.get(nl).union(b);
    });

    const beadGeo = new THREE.SphereGeometry(0.0115, 18, 18);
    const haloGeo = new THREE.SphereGeometry(0.022, 16, 16);

    (payload.acupoints || []).forEach((acu) => {
      let worldPos = new THREE.Vector3(...(acu.pos || [0, 1.0, 0.08]));
      const ba = acu.bone_anchor;
      if (ba?.bone) {
        const key = String(ba.bone).toLowerCase().trim();
        let box = boneBoxMap.get(key);
        if (!box) {
          for (const [k, v] of boneBoxMap.entries()) {
            if (k.includes(key)) { box = v; break; }
          }
        }
        if (box) {
          const [fx, fy, fz] = ba.frac || [0.5, 0.5, 0.5];
          const [dx, dy, dz] = ba.offset || [0, 0, 0];
          worldPos = new THREE.Vector3(
            THREE.MathUtils.lerp(box.min.x, box.max.x, fx) + dx,
            THREE.MathUtils.lerp(box.min.y, box.max.y, fy) + dy,
            THREE.MathUtils.lerp(box.min.z, box.max.z, fz) + dz
          );
        }
      }
      acuPositions.set(acu.id, worldPos);

      const mesh = new THREE.Mesh(beadGeo, acuBeadNormalMat);
      mesh.position.copy(worldPos);
      mesh.renderOrder = 20;
      mesh.userData.acuId = acu.id;
      const halo = new THREE.Mesh(haloGeo, acuHaloMat);
      halo.position.copy(worldPos);
      halo.renderOrder = 19;
      acuBeadGroup.add(halo);
      acuBeadGroup.add(mesh);
      acuBeads.set(acu.id, { mesh, halo });
      acuPickables.push(mesh);
    });
  }

  function refreshAcuBeads() {
    acuBeadGroup.visible = Boolean(state.body3dShowAcupoints);
    if (!state.body3dShowAcupoints) return;
    const scen = getActiveReliefScenario(payload);
    const allowedSet = scen ? new Set(scen.acupoint_ids) : null;
    acuBeads.forEach(({ mesh, halo }, id) => {
      const show = !allowedSet || allowedSet.has(id);
      const isActive = id === session.selectedAcuId || id === session.hoveredAcuId;
      mesh.visible = show;
      halo.visible = show;
      if (show) {
        mesh.material = isActive ? acuBeadActiveMat : acuBeadNormalMat;
        mesh.scale.setScalar(isActive ? 1.5 : 1.0);
        halo.scale.setScalar(isActive ? 1.55 : 1.0);
      }
    });
  }

  async function ensureMuscularLoaded() {
    if (muscleGroup) return true;
    if (muscleLoadingPromise) return muscleLoadingPromise;
    const overlay = $("#b3d-loading");
    $("#b3d-loading-title") && ($("#b3d-loading-title").textContent = "正在按需加载 3D 肌肉解剖层...");
    $("#b3d-loading-sub") && ($("#b3d-loading-sub").textContent = "仅跑步/力量模式首次切换加载（约 4.3 MB，本地离线缓存）");
    overlay?.classList.remove("hidden");

    muscleLoadingPromise = loadOne(`${base}/models/muscular.glb`).then((muscGltf) => {
      if (session.disposed) return false;
      muscleGroup = muscGltf.scene;
      muscleGroup.traverse((obj) => {
        if (!obj.isMesh) return;
        const nm = getMeshDisplayName(obj);
        const nl = nm.toLowerCase();
        if (HIDE_MUSCLE_KEYWORDS.some((kw) => nl.includes(kw))) { obj.visible = false; return; }
        obj.material = neutralMuscleMat;
        obj.userData.zaName = nm;
        muscleMeshes.push(obj);
      });
      rootGroup.add(muscleGroup);
      rootGroup.updateMatrixWorld(true);
      overlay?.classList.add("hidden");
      return true;
    }).catch((err) => {
      muscleLoadingPromise = null;
      showToast(`肌肉模型加载失败：${err?.message || err}`, "err");
      overlay?.classList.add("hidden");
      return false;
    });
    return muscleLoadingPromise;
  }

  function applyLayerMode(mode) {
    state.body3dLayerMode = mode;
    if (getEffectiveMode(payload) !== "checkup") return;
    skeletonMeshes.forEach((m) => {
      if (m.userData.organHighlight) return;
      if (mode === "viscera") m.visible = false;
      else if (mode === "balanced") { m.visible = true; m.material = boneMatBalanced; }
      else { m.visible = true; m.material = boneMatXray; }
    });
    document.querySelectorAll("#b3d-layer-modes .b3d-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.layer === mode));
  }

  function rebuildAnchorPins() {
    const anchorLayer = $("#b3d-anchor-layer");
    if (!anchorLayer) return;
    anchorLayer.innerHTML = "";
    anchorBtns.clear();
    const mode = getEffectiveMode(payload);
    const items = mode === "checkup" ? (payload.organs || []) : getSportZones(payload, mode);
    const activeId = mode === "checkup" ? state.selectedBodyOrganId : state.selectedSportZoneId;

    items.forEach((it) => {
      const st = STATUS_META[it.severity] || STATUS_META.ok;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "b3d-anchor-pin" + (it.id === activeId ? " active" : "");
      btn.innerHTML = `<span class="b3d-pin-dot" style="background:${st.css};"></span><span class="b3d-pin-lbl">${esc(it.name)}</span>`;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (mode === "checkup") selectOrgan(it.id, true);
        else { state.body3dSportPanelTab = "detail"; state.selectedPlanItemId = ""; selectSportZone(it.id, true); }
      });
      anchorLayer.appendChild(btn);
      anchorBtns.set(it.id, btn);
    });
  }

  function refreshSceneVisuals() {
    const mode = getEffectiveMode(payload);
    const isCheckup = mode === "checkup";

    if (muscleGroup) muscleGroup.visible = !isCheckup;
    visceralMeshes.forEach((m) => { m.visible = isCheckup; });
    customPickables.forEach((m) => {
      if (m === heartMarker) m.visible = isCheckup || mode === "running";
      else m.visible = isCheckup;
    });

    if (isCheckup) {
      skeletonMeshes.forEach((m) => { m.userData.organHighlight = false; m.renderOrder = 1; });
      applyLayerMode(state.body3dLayerMode || "xray");
      (payload.organs || []).forEach((org) => {
        const isSel = org.id === state.selectedBodyOrganId;
        const meshes = organMeshMap.get(org.id) || [];
        const mat = createOrganMaterial(org.severity, isSel);
        meshes.forEach((m) => {
          m.material = mat; m.visible = true;
          m.userData.organHighlight = org.source === "skeletal";
          m.renderOrder = isSel ? 5 : 2;
        });
      });
      if (heartMarker) {
        const isHSel = state.selectedBodyOrganId === "heart";
        heartMarker.scale.setScalar(isHSel ? 1.25 : 1.0);
        heartMarker.material.emissiveIntensity = isHSel ? 0.55 : 0.24;
      }
    } else {
      skeletonMeshes.forEach((m) => { m.visible = true; m.material = boneMatSubtle; m.renderOrder = 0; });
      const zones = getSportZones(payload, mode);
      const planItem = findPlanItem(payload, mode, state.selectedPlanItemId);
      const highlightZones = planItem?.highlight_zone_ids?.length
        ? zones.filter((z) => planItem.highlight_zone_ids.includes(z.id))
        : [getActiveSportZone(payload, mode)].filter(Boolean);

      muscleMeshes.forEach((m) => { m.material = neutralMuscleMat; m.renderOrder = 2; });

      let showCardio = false;
      highlightZones.forEach((z) => {
        const kws = (z.muscle_keywords || []).map((k) => k.toLowerCase());
        const hiMat = createMuscleHighlightMaterial(z.severity || "ok");
        const matched = [];
        muscleMeshes.forEach((m) => {
          const nl = (m.userData.zaName || "").toLowerCase();
          if (kws.length > 0 && kws.some((kw) => nl.includes(kw))) {
            m.material = hiMat; m.renderOrder = 6; matched.push(m);
          }
        });
        if (matched.length) {
          const b = new THREE.Box3(); matched.forEach((m) => b.expandByObject(m));
          if (!b.isEmpty() && Number.isFinite(b.max.z)) {
            const c = b.getCenter(new THREE.Vector3());
            sportPositions.set(z.id, new THREE.Vector3(c.x, c.y, z.back ? b.min.z - 0.02 : b.max.z + 0.02));
          }
        }
        if (z.layer === "joint") {
          const patella = organMeshMap.get("knee_r") || [];
          const jMat = createOrganMaterial(z.severity, true);
          jMat.depthTest = false;
          patella.forEach((m) => { m.material = jMat; m.visible = true; m.renderOrder = 10; });
        }
        if (z.layer === "cardio") showCardio = true;
      });
      if (heartMarker) {
        heartMarker.visible = mode === "running";
        if (showCardio) {
          heartMarker.material = createOrganMaterial("watch", true);
          heartMarker.scale.setScalar(1.32);
        }
      }
    }

    refreshAcuBeads();

    const activeId = isCheckup ? state.selectedBodyOrganId : state.selectedSportZoneId;
    anchorBtns.forEach((pin, id) => pin.classList.toggle("active", id === activeId && !state.selectedPlanItemId));
    document.querySelectorAll("#b3d-organ-rail .b3d-rail-item, #b3d-mobile-strip .b3d-chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.itemId === activeId && !state.selectedPlanItemId);
    });
  }

  function updateInspector() {
    const insp = $("#b3d-inspector");
    if (!insp) return;
    insp.innerHTML = renderInspectorHtml(payload, session.selectedAcuId);
    bindInspectorEvents(payload, reloadBody3DData);
  }

  function refreshAndInspect() {
    refreshSceneVisuals();
    updateInspector();
  }

  function selectOrgan(organId, shouldFly = true) {
    const org = (payload.organs || []).find((o) => o.id === organId);
    if (!org) return;
    state.selectedBodyOrganId = organId;
    session.selectedAcuId = "";
    refreshSceneVisuals();
    updateInspector();
    if (shouldFly && organPositions.has(organId)) {
      const p = organPositions.get(organId);
      const off = org.camera_offset || [0.3, 0.08, 0.72];
      startCameraFly(new THREE.Vector3(p.x + off[0], p.y + off[1], p.z + off[2]), p.clone());
    }
  }

  function selectSportZone(zoneId, shouldFly = true) {
    const mode = getEffectiveMode(payload);
    const zone = getSportZones(payload, mode).find((z) => z.id === zoneId);
    if (!zone) return;
    state.selectedSportZoneId = zoneId;
    session.selectedAcuId = "";
    refreshSceneVisuals();
    updateInspector();
    if (shouldFly) {
      const p = sportPositions.get(zone.id) || new THREE.Vector3(...(zone.anchor_pos || [0, 1.09, 0.12]));
      const off = zone.camera_offset || [0.3, 0.08, 0.85];
      startCameraFly(new THREE.Vector3(p.x + off[0], p.y + off[1], p.z + off[2]), p.clone());
    }
  }

  function selectPlanItem(planItemId) {
    const mode = getEffectiveMode(payload);
    const item = findPlanItem(payload, mode, planItemId);
    if (!item) return;
    state.selectedPlanItemId = planItemId;
    session.selectedAcuId = "";
    refreshSceneVisuals();
    updateInspector();
    const look = item.highlight_zone_ids?.includes("run_calf_ankle") && !item.highlight_zone_ids?.includes("run_cardio")
      ? new THREE.Vector3(0, 0.56, 0)
      : new THREE.Vector3(0, 1.04, 0);
    const dist = item.highlight_zone_ids?.length >= 3 ? 2.55 : 1.78;
    startCameraFly(new THREE.Vector3(item.back ? 0.24 : 0.22, look.y + 0.12, item.back ? -dist : dist), look);
  }

  function selectAcupoint(acuId) {
    const acu = (payload.acupoints || []).find((a) => a.id === acuId);
    if (!acu) return;
    session.selectedAcuId = acuId;
    refreshAcuBeads();
    updateInspector();
    const p = acuPositions.get(acuId) || new THREE.Vector3(...acu.pos);
    const signZ = acu.back ? -0.68 : 0.68;
    startCameraFly(new THREE.Vector3(p.x + (p.x >= 0 ? 0.14 : -0.14), p.y + 0.06, p.z + signZ), p);
  }

  function selectReliefScenario(scenarioId) {
    state.selectedReliefScenarioId = scenarioId || "";
    session.selectedAcuId = "";
    renderReliefBar(payload);
    refreshAcuBeads();
    updateInspector();
    const scen = getActiveReliefScenario(payload);
    if (scen) {
      const look = scen.id === "post_run_legs" ? new THREE.Vector3(0, 0.44, 0) : new THREE.Vector3(0, 1.18, 0);
      const camPos = scen.primary_back ? new THREE.Vector3(0.24, look.y + 0.12, -1.65) : new THREE.Vector3(0.18, look.y + 0.12, 1.65);
      startCameraFly(camPos, look);
    }
  }

  function openReliefScenario(scenarioId) {
    if (!state.body3dShowAcupoints) {
      state.body3dShowAcupoints = true;
      $("#b3d-btn-acu")?.setAttribute("aria-pressed", "true");
      $("#b3d-acu-layer")?.classList.remove("hidden");
      $("#b3d-legend-acu")?.classList.remove("hidden");
    }
    selectReliefScenario(scenarioId);
  }

  async function switchMode(newMode) {
    if (!payload?.sports_modes?.enabled && newMode !== "checkup") return;
    if (newMode === state.body3dMode) return;
    state.body3dMode = newMode;
    state.body3dSportPanelTab = "plan";
    state.selectedPlanItemId = "";
    state.selectedSportZoneId = "";
    session.selectedAcuId = "";

    document.querySelectorAll("#b3d-mode-switch .b3d-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === newMode));
    $("#b3d-layer-modes")?.classList.toggle("hidden", newMode !== "checkup");
    const sideTitle = $("#b3d-side-title");
    const sideSub = $("#b3d-side-sub");
    if (sideTitle) sideTitle.textContent = newMode === "checkup" ? "部位索引" : (newMode === "running" ? "跑步耐力区" : "力量体格肌群");
    if (sideSub) sideSub.textContent = newMode === "checkup" ? (payload.member?.gender === "F" ? "女性解剖映射" : "男性解剖映射") : "3D 肌肉层";

    if (newMode !== "checkup") await ensureMuscularLoaded();
    if (session.disposed) return;

    renderOrganLists(payload);
    rebuildAnchorPins();
    refreshSceneVisuals();
    updateInspector();

    if (newMode === "strength") {
      selectPlanItem("ra_d1");
    } else if (newMode === "running") {
      selectPlanItem("easy_run");
    } else {
      const full = getCameraPreset("full");
      startCameraFly(full.pos, full.look);
    }
  }

  session.selectOrgan = selectOrgan;
  session.selectSportZone = selectSportZone;
  session.selectPlanItem = selectPlanItem;
  session.selectAcupoint = selectAcupoint;
  session.selectReliefScenario = selectReliefScenario;
  session.openReliefScenario = openReliefScenario;
  session.refreshAndInspect = refreshAndInspect;

  function getCameraPreset(viewKey) {
    if (viewKey === "torso") return { pos: new THREE.Vector3(0.18, 1.24, 1.18), look: new THREE.Vector3(0, 1.16, 0) };
    if (viewKey === "back") return { pos: new THREE.Vector3(0.24, 1.22, -1.65), look: new THREE.Vector3(0, 1.1, 0) };
    if (viewKey === "knee") {
      const kp = organPositions.get("knee_r") || new THREE.Vector3(-0.09, 0.48, 0.06);
      return { pos: new THREE.Vector3(kp.x - 0.36, kp.y + 0.1, kp.z + 0.72), look: kp.clone() };
    }
    const aspect = wrap.clientWidth / Math.max(1, wrap.clientHeight);
    const dist = aspect < 0.78 ? 3.85 : 3.2;
    return { pos: new THREE.Vector3(0.24, 1.02, dist), look: new THREE.Vector3(0, 0.9, 0) };
  }

  const isFemale = payload.member?.gender === "F";
  try {
    $("#b3d-loading-title") && ($("#b3d-loading-title").textContent = "正在解析骨骼与内脏解剖网格...");
    const [skelGltf, viscGltf] = await Promise.all([
      loadOne(`${base}/models/skeletal.glb`),
      loadOne(`${base}/models/visceral.glb`),
    ]);
    if (session.disposed) return;

    skelGltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.material = boneMatXray; obj.userData.zaName = getMeshDisplayName(obj); skeletonMeshes.push(obj);
    });
    viscGltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      const nm = getMeshDisplayName(obj); const nl = nm.toLowerCase();
      if (HIDE_VISCERAL_KEYWORDS.some((kw) => nl.includes(kw))) { obj.visible = false; return; }
      if (isFemale && nl.includes("prostate")) { obj.visible = false; return; }
      obj.material = neutralVisceraMat; obj.userData.zaName = nm; visceralMeshes.push(obj);
    });

    rootGroup.add(skelGltf.scene);
    rootGroup.add(viscGltf.scene);
    rootGroup.updateMatrixWorld(true);

    const rawBox = new THREE.Box3().setFromObject(rootGroup);
    const rawSize = rawBox.getSize(new THREE.Vector3());
    const rawCenter = rawBox.getCenter(new THREE.Vector3());
    const scale = 1.78 / Math.max(0.001, rawSize.y);
    rootGroup.scale.setScalar(scale);
    rootGroup.position.set(-rawCenter.x * scale, -rawBox.min.y * scale, -rawCenter.z * scale);
    rootGroup.updateMatrixWorld(true);

    // 绑定真实骨性标志的 3D 贴体穴位光珠
    buildBoneAnchoredBeads();

    const allMeshes = [...visceralMeshes, ...skeletonMeshes];
    (payload.organs || []).forEach((org) => {
      if (org.source === "custom") return;
      const matched = allMeshes.filter((m) => (org.mesh_keywords || []).some((kw) => (m.userData.zaName || "").toLowerCase().includes(kw)));
      const highlighted = allMeshes.filter((m) => (org.highlight_keywords || []).some((kw) => (m.userData.zaName || "").toLowerCase().includes(kw)));
      organMeshMap.set(org.id, highlighted);
      highlighted.forEach((m) => { m.userData.organId = org.id; });
      if (matched.length) {
        const b = new THREE.Box3(); matched.forEach((m) => b.expandByObject(m));
        const c = b.getCenter(new THREE.Vector3()); const off = org.anchor_offset || [0, 0, 0];
        organPositions.set(org.id, new THREE.Vector3(c.x + off[0], c.y + off[1], c.z + off[2]));
      } else {
        organPositions.set(org.id, new THREE.Vector3(...(org.fallback_pos || [0, 1.0, 0.08])));
      }
    });

    const lungMeshes = organMeshMap.get("lung") || [];
    const lb = new THREE.Box3();
    if (lungMeshes.length) lungMeshes.forEach((m) => lb.expandByObject(m));
    const hasLungBox = lungMeshes.length > 0 && !lb.isEmpty() && Number.isFinite(lb.max.z);
    const lc = hasLungBox ? lb.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 1.29, 0.02);
    const frontZ = hasLungBox ? lb.max.z : 0.095;

    const heartOrg = (payload.organs || []).find((o) => o.id === "heart");
    if (heartOrg) {
      const heartPos = new THREE.Vector3(lc.x + 0.028, lc.y - 0.02, lc.z + 0.055);
      organPositions.set("heart", heartPos);
      heartMarker = new THREE.Mesh(new THREE.SphereGeometry(0.04, 28, 28), createOrganMaterial(heartOrg.severity, false));
      heartMarker.position.copy(heartPos); heartMarker.userData.organId = "heart";
      scene.add(heartMarker); customPickables.push(heartMarker);
    }

    const breastOrg = (payload.organs || []).find((o) => o.id === "breast");
    if (breastOrg) {
      const bGeo = new THREE.SphereGeometry(0.036, 24, 24);
      const bMeshes = [];
      [-0.082, 0.082].forEach((dx) => {
        const bm = new THREE.Mesh(bGeo, createOrganMaterial(breastOrg.severity, false));
        bm.position.set(lc.x + dx, lc.y - 0.03, frontZ + 0.022);
        bm.scale.set(1.15, 0.92, 0.72); bm.userData.organId = "breast";
        scene.add(bm); bMeshes.push(bm); customPickables.push(bm);
      });
      organMeshMap.set("breast", bMeshes);
      organPositions.set("breast", new THREE.Vector3(lc.x - 0.082, lc.y - 0.03, frontZ + 0.032));
    }

    const uterusOrg = (payload.organs || []).find((o) => o.id === "uterus");
    if (uterusOrg) {
      const uPos = new THREE.Vector3(0, 0.89, 0.055);
      const um = new THREE.Mesh(new THREE.SphereGeometry(0.042, 24, 24), createOrganMaterial(uterusOrg.severity, false));
      um.position.copy(uPos); um.scale.set(1.12, 1.0, 0.82); um.userData.organId = "uterus";
      scene.add(um); organMeshMap.set("uterus", [um]); organPositions.set("uterus", uPos); customPickables.push(um);
    }

    if (getEffectiveMode(payload) !== "checkup") {
      await ensureMuscularLoaded();
    }

    const full = getCameraPreset("full");
    camera.position.copy(full.pos); controls.target.copy(full.look); controls.update();
    rebuildAnchorPins();
    refreshSceneVisuals();
    $("#b3d-loading")?.classList.add("hidden");
  } catch (err) {
    $("#b3d-loading-title") && ($("#b3d-loading-title").textContent = "3D 人体模型加载失败");
    $("#b3d-loading-sub") && ($("#b3d-loading-sub").textContent = String(err?.message || err));
    return;
  }

  // 3D 射线拾取（优先命中 3D 贴体穴位光珠）
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let downPos = { x: 0, y: 0 };
  session.onPointerDown = (e) => { downPos = { x: e.clientX, y: e.clientY }; };
  session.onPointerMove = (e) => {
    if (!state.body3dShowAcupoints) {
      if (session.hoveredAcuId) { session.hoveredAcuId = ""; refreshAcuBeads(); }
      return;
    }
    const rect = renderer.domElement.getBoundingClientRect();
    pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);
    const visibleBeads = acuPickables.filter((m) => m.visible);
    const hits = raycaster.intersectObjects(visibleBeads, false);
    const nextHover = hits.length ? String(hits[0].object.userData?.acuId || "") : "";
    if (nextHover !== session.hoveredAcuId) {
      session.hoveredAcuId = nextHover;
      renderer.domElement.style.cursor = nextHover ? "pointer" : "grab";
      refreshAcuBeads();
    }
  };
  session.onPointerUp = (e) => {
    if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, camera);

    if (state.body3dShowAcupoints) {
      const beadHits = raycaster.intersectObjects(acuPickables.filter((m) => m.visible), false);
      if (beadHits.length && beadHits[0].object.userData?.acuId) {
        selectAcupoint(beadHits[0].object.userData.acuId);
        return;
      }
    }
    if (getEffectiveMode(payload) !== "checkup") return;
    const hits = raycaster.intersectObjects([...visceralMeshes, ...customPickables, ...(organMeshMap.get("knee_r") || [])], false);
    for (const h of hits) {
      const oid = h.object.userData?.organId;
      if (oid) { selectOrgan(oid, true); return; }
    }
  };
  renderer.domElement.addEventListener("pointerdown", session.onPointerDown);
  renderer.domElement.addEventListener("pointerup", session.onPointerUp);
  renderer.domElement.addEventListener("pointermove", session.onPointerMove);

  document.querySelectorAll("#b3d-mode-switch .b3d-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchMode(btn.dataset.mode));
  });
  document.querySelectorAll("#b3d-camera-presets .b3d-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#b3d-camera-presets .b3d-seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
      const p = getCameraPreset(btn.dataset.view);
      startCameraFly(p.pos, p.look);
    });
  });
  document.querySelectorAll("#b3d-layer-modes .b3d-seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyLayerMode(btn.dataset.layer));
  });
  $("#b3d-btn-acu")?.addEventListener("click", () => {
    state.body3dShowAcupoints = !state.body3dShowAcupoints;
    const on = state.body3dShowAcupoints;
    $("#b3d-btn-acu")?.setAttribute("aria-pressed", String(on));
    $("#b3d-acu-layer")?.classList.toggle("hidden", !on);
    $("#b3d-legend-acu")?.classList.toggle("hidden", !on);
    if (!on) {
      state.selectedReliefScenarioId = "";
      session.selectedAcuId = "";
      session.hoveredAcuId = "";
    }
    refreshAcuBeads();
    renderReliefBar(payload);
    updateInspector();
    showToast(on ? "已显示贴体 3D 穴位光珠（点选或悬停光珠显名）" : "已隐藏贴体穴位光珠", "ok");
  });

  function resize() {
    if (session.disposed) return;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h; camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }
  session.onWindowResize = resize;
  window.addEventListener("resize", resize);
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(resize); ro.observe(wrap); session.resizeObserver = ro;
  }
  resize();

  const tmpVec = new THREE.Vector3(), tmpSph = new THREE.Spherical(), tmpOff = new THREE.Vector3(), clock = new THREE.Clock();
  function updateOverlays() {
    const w = wrap.clientWidth, h = wrap.clientHeight;
    if (!w || !h) return;
    const isViewingBack = camera.position.z < controls.target.z - 0.15;
    const mode = getEffectiveMode(payload);
    const items = mode === "checkup" ? (payload.organs || []) : getSportZones(payload, mode);
    const activeId = mode === "checkup" ? state.selectedBodyOrganId : state.selectedSportZoneId;

    items.forEach((it) => {
      const btn = anchorBtns.get(it.id);
      const pos = mode === "checkup"
        ? organPositions.get(it.id)
        : (sportPositions.get(it.id) || new THREE.Vector3(...(it.anchor_pos || [0, 1.09, 0.12])));
      if (!btn || !pos) return;
      const isSel = it.id === activeId;
      // 穴位开启时隐去非选中器官锚点以保持 3D 光珠画面极净
      if (state.body3dShowAcupoints && !isSel) { btn.style.opacity = "0"; btn.style.pointerEvents = "none"; return; }
      if (it.back && !isViewingBack && !isSel) { btn.style.opacity = "0"; btn.style.pointerEvents = "none"; return; }
      if (!it.back && isViewingBack && !isSel) { btn.style.opacity = "0"; btn.style.pointerEvents = "none"; return; }
      tmpVec.copy(pos).project(camera);
      if (tmpVec.z < -1 || tmpVec.z > 1) { btn.style.opacity = "0"; btn.style.pointerEvents = "none"; return; }
      btn.style.left = `${((tmpVec.x * 0.5 + 0.5) * w).toFixed(1)}px`;
      btn.style.top = `${((-tmpVec.y * 0.5 + 0.5) * h).toFixed(1)}px`;
      btn.style.opacity = "1"; btn.style.pointerEvents = "auto";
    });

    // 仅悬停或选中某 1 颗 3D 光珠时才显示紧贴光珠的小巧名称微标
    const tip = $("#b3d-acu-tip");
    if (tip) {
      const targetId = session.hoveredAcuId || session.selectedAcuId;
      if (state.body3dShowAcupoints && targetId && acuPositions.has(targetId)) {
        const acuObj = (payload.acupoints || []).find((a) => a.id === targetId);
        tmpVec.copy(acuPositions.get(targetId)).project(camera);
        if (acuObj && tmpVec.z >= -1 && tmpVec.z <= 1) {
          tip.textContent = `${acuObj.name}穴`;
          tip.style.left = `${((tmpVec.x * 0.5 + 0.5) * w).toFixed(1)}px`;
          tip.style.top = `${((-tmpVec.y * 0.5 + 0.5) * h).toFixed(1)}px`;
          tip.classList.add("visible");
        } else {
          tip.classList.remove("visible");
        }
      } else {
        tip.classList.remove("visible");
      }
    }
  }

  function animate() {
    if (session.disposed) return;
    session.rafId = requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    if (heartMarker && heartMarker.visible) {
      const baseScale = (getEffectiveMode(payload) === "checkup" && state.selectedBodyOrganId === "heart") ? 1.24 : 1.05;
      heartMarker.scale.setScalar(baseScale * (1 + Math.sin(t * 5.2) * 0.045));
    }
    if (fly.active) {
      fly.progress = Math.min(1, fly.progress + dt / fly.duration);
      const e = 1 - Math.pow(1 - fly.progress, 3);
      controls.target.lerpVectors(fly.startLook, fly.targetLook, e);
      tmpSph.radius = THREE.MathUtils.lerp(fly.startSph.radius, fly.targetSph.radius, e);
      tmpSph.phi = THREE.MathUtils.lerp(fly.startSph.phi, fly.targetSph.phi, e);
      tmpSph.theta = THREE.MathUtils.lerp(fly.startSph.theta, fly.targetSph.theta, e);
      tmpOff.setFromSpherical(tmpSph);
      camera.position.copy(controls.target).add(tmpOff);
      if (fly.progress >= 1) fly.active = false;
    }
    controls.update();
    renderer.render(scene, camera);
    updateOverlays();
  }
  animate();
}
