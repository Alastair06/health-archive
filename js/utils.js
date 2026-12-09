/* 通用 DOM 工具、Toast、API 请求、图表生命周期与离线 Markdown 渲染 */
import { STATUS_META, state } from "./state.js";
import { getStaticApiData, isStaticMode } from "./vault.js";

export const isMobileViewport = () => window.innerWidth <= 767;
export const isTabletOrBelow = () => window.innerWidth <= 959;

export function formatCompactDateLabel(dateStr) {
  const s = String(dateStr || "").trim();
  if (!isMobileViewport()) return s;
  const m = s.match(/^20(\d{2})-(\d{2})-\d{2}$/);
  return m ? `${m[1]}-${m[2]}` : s;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const navActions = {
  setActiveTab: async () => {},
  loadCurrentTab: async () => {},
  refreshMembers: async () => {},
  openMemberManager: () => {},
};

export function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function showToast(msg, type = "info", ms = 3200) {
  const box = $("#toast-container");
  if (!box) return;
  const el = document.createElement("div");
  el.className = `toast ${type === "ok" ? "toast-ok" : type === "err" ? "toast-err" : ""}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, ms);
}

export async function apiFetch(url, opts = {}) {
  if (isStaticMode()) {
    return getStaticApiData(url);
  }
  const resp = await fetch(url, opts);
  const json = await resp.json().catch(() => ({ ok: false, message: `请求失败 (${resp.status})` }));
  if (!resp.ok || json.ok === false) {
    throw new Error(json.message || json.detail || `接口异常 (${resp.status})`);
  }
  return json.data;
}

export function registerChart(key, chart) {
  disposeChartKey(key);
  state.charts[key] = chart;
  return chart;
}

export function registerResizeObserver(dom, chart) {
  if (!dom || !chart || typeof ResizeObserver === "undefined") return null;
  const ro = new ResizeObserver(() => {
    try {
      chart.resize();
    } catch (_) {}
  });
  ro.observe(dom);
  state.observers.push(ro);
  return ro;
}

export function disposeChartKey(key) {
  if (state.charts[key]) {
    try {
      state.charts[key].dispose();
    } catch (_) {}
    delete state.charts[key];
  }
}

export function destroyCharts() {
  Object.values(state.charts).forEach((ch) => {
    try {
      ch.dispose();
    } catch (_) {}
  });
  state.charts = {};
  state.observers.forEach((ro) => {
    try {
      ro.disconnect();
    } catch (_) {}
  });
  state.observers = [];
}

export function renderStatusBadge(status) {
  const m = STATUS_META[status] || { label: status || "未判定", cls: "st-neutral" };
  return `<span class="badge ${m.cls}">${esc(m.label)}</span>`;
}

export function renderDeltaText(curr, prev) {
  if (curr === null || curr === undefined || prev === null || prev === undefined) return "";
  const diff = Number(curr) - Number(prev);
  if (!Number.isFinite(diff)) return "";
  if (Math.abs(diff) < 1e-6) return '<span class="sec-sub">较上期持平</span>';
  const sign = diff > 0 ? "+" : "";
  const arrow = diff > 0 ? "↑" : "↓";
  return `<span class="sec-sub mono">${sign}${diff.toFixed(2).replace(/\.?0+$/, "")} ${arrow}</span>`;
}

export function openDrawer(htmlContent) {
  const backdrop = $("#drawer-backdrop");
  const panel = $("#drawer-panel");
  panel.innerHTML = htmlContent;
  backdrop.classList.remove("hidden");
  document.body.classList.add("drawer-open");
  const closeBtn = $("#drawer-close-btn", panel);
  closeBtn?.addEventListener("click", closeDrawer);
}

export function closeDrawer() {
  $("#drawer-backdrop")?.classList.add("hidden");
  if ($("#mobile-picker-backdrop")?.classList.contains("hidden") !== false) {
    document.body.classList.remove("drawer-open");
  }
}

export function openMobilePicker(htmlContent) {
  const backdrop = $("#mobile-picker-backdrop");
  const sheet = $("#mobile-picker-sheet");
  if (!backdrop || !sheet) return;
  sheet.innerHTML = htmlContent;
  backdrop.classList.remove("hidden");
  document.body.classList.add("drawer-open");
  $("#mobile-picker-close", sheet)?.addEventListener("click", closeMobilePicker);
}

export function closeMobilePicker() {
  $("#mobile-picker-backdrop")?.classList.add("hidden");
  if ($("#drawer-backdrop")?.classList.contains("hidden") !== false) {
    document.body.classList.remove("drawer-open");
  }
}

export function downloadCsvFile(filename, rows) {
  const escCell = (val) => {
    const s = String(val ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csvBody = rows.map((row) => row.map(escCell).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF" + csvBody], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function renderSimpleMarkdown(mdText) {
  const lines = String(mdText || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let inList = false;

  const inlineFmt = (raw) =>
    esc(raw)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, '<code style="background:var(--slate-3);padding:1px 5px;border-radius:4px;">$1</code>');

  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      closeList();
      continue;
    }
    if (/^#{1,4}\s+/.test(line)) {
      closeList();
      const level = Math.min(4, line.match(/^#+/)[0].length);
      const text = line.replace(/^#+\s+/, "");
      const fs = level === 1 ? 20 : level === 2 ? 18 : 16;
      out.push(`<h${level} style="font-size:${fs}px;font-weight:700;color:var(--slate-12);margin:14px 0 6px;">${inlineFmt(text)}</h${level}>`);
      continue;
    }
    if (/^[-*]\s+/.test(line) || /^\d+[.、]\s+/.test(line)) {
      if (!inList) {
        out.push('<ul style="margin:6px 0 10px;padding-left:20px;line-height:1.7;">');
        inList = true;
      }
      const body = line.replace(/^(?:[-*]|\d+[.、])\s+/, "");
      out.push(`<li>${inlineFmt(body)}</li>`);
      continue;
    }
    if (line.startsWith(">")) {
      closeList();
      out.push(`<div class="callout" style="margin:8px 0;">${inlineFmt(line.replace(/^>\s*/, ""))}</div>`);
      continue;
    }
    if (line.startsWith("|") && line.endsWith("|")) {
      closeList();
      const tableLines = [line];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith("|")) {
        i += 1;
        tableLines.push(lines[i].trim());
      }
      const rows = tableLines
        .filter((r) => !/^\|[\s:|-]+\|$/.test(r))
        .map((r) => r.slice(1, -1).split("|").map((c) => c.trim()));
      if (rows.length) {
        const head = rows[0];
        const body = rows.slice(1);
        out.push(
          `<div style="overflow:auto;margin:10px 0;"><table class="data-table"><thead><tr>${head
            .map((h) => `<th>${inlineFmt(h)}</th>`)
            .join("")}</tr></thead><tbody>${body
            .map((r) => `<tr>${r.map((c) => `<td>${inlineFmt(c)}</td>`).join("")}</tr>`)
            .join("")}</tbody></table></div>`
        );
      }
      continue;
    }
    closeList();
    out.push(`<p style="margin:6px 0 10px;line-height:1.7;font-size:15px;">${inlineFmt(line)}</p>`);
  }
  closeList();
  return out.join("");
}
