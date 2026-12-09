/* 端到端加密静态镜像层（PBKDF2-SHA256 + AES-256-GCM 本地浏览器内存解密） */

const SESSION_KEY = "health_vault_session_v1";
let vaultData = null;
let vaultMeta = { generated_at: "" };
let cachedEncObj = null;

export function isStaticMode() {
  const meta = document.querySelector('meta[name="health-app-mode"]');
  return meta?.content === "static";
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToB64(bytes) {
  let bin = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) {
    bin += String.fromCharCode(arr[i]);
  }
  return btoa(bin);
}

export async function deriveKey(passphrase, saltBytes, iterations = 310000, extractable = true) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    extractable,
    ["decrypt"]
  );
}

async function importRawAesKey(keyB64) {
  const raw = b64ToBytes(keyB64);
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}

export async function decryptVaultWithKey(encObj, aesKey) {
  const iv = b64ToBytes(encObj.iv);
  const cipher = b64ToBytes(encObj.ciphertext);
  const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, cipher);
  const text = new TextDecoder().decode(plainBuf);
  return JSON.parse(text);
}

function saveSessionKey(keyB64, rememberPermanent) {
  try {
    sessionStorage.setItem(SESSION_KEY, keyB64);
    if (rememberPermanent) {
      localStorage.setItem(
        SESSION_KEY,
        JSON.stringify({
          keyB64,
          permanent: true,
        })
      );
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  } catch (_) {}
}

function loadStoredKeyB64() {
  try {
    const s = sessionStorage.getItem(SESSION_KEY);
    if (s) return s;
    const rawLocal = localStorage.getItem(SESSION_KEY);
    if (!rawLocal) return "";
    const parsed = JSON.parse(rawLocal);
    if (parsed?.keyB64 && (parsed.permanent || (parsed.expiresAt && Date.now() < parsed.expiresAt))) {
      return parsed.keyB64;
    }
    localStorage.removeItem(SESSION_KEY);
  } catch (_) {}
  return "";
}

async function fetchEncryptedVault() {
  if (cachedEncObj) return cachedEncObj;
  const resp = await fetch("./data/vault.enc.json", { cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`无法读取加密数据文件 (${resp.status})`);
  }
  const obj = await resp.json();
  cachedEncObj = obj;
  vaultMeta = { generated_at: obj.generated_at || "" };
  return obj;
}

export function lockVault() {
  vaultData = null;
  try {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
  } catch (_) {}
  const ws = document.getElementById("workspace");
  if (ws) ws.innerHTML = "";
  const lockEl = document.getElementById("vault-lock-screen");
  if (lockEl) {
    lockEl.classList.remove("hidden");
  }
  window.location.reload();
}

export async function ensureVaultUnlocked() {
  const lockEl = document.getElementById("vault-lock-screen");
  if (!isStaticMode()) {
    lockEl?.classList.add("hidden");
    return { generatedAt: "" };
  }

  let encObj;
  try {
    encObj = await fetchEncryptedVault();
  } catch (err) {
    if (lockEl) {
      lockEl.classList.remove("hidden");
      lockEl.innerHTML = `<div class="vault-lock-card">
        <div class="callout callout-warn" style="margin-bottom:0;">加载加密档案失败：${err.message}</div>
      </div>`;
    }
    throw err;
  }

  const storedKeyB64 = loadStoredKeyB64();
  if (storedKeyB64) {
    try {
      const aesKey = await importRawAesKey(storedKeyB64);
      vaultData = await decryptVaultWithKey(encObj, aesKey);
      lockEl?.classList.add("hidden");
      return { generatedAt: vaultData.generated_at || encObj.generated_at || "" };
    } catch (_) {
      try {
        sessionStorage.removeItem(SESSION_KEY);
        localStorage.removeItem(SESSION_KEY);
      } catch (_) {}
    }
  }

  if (!lockEl) {
    throw new Error("缺少加密锁屏挂载容器");
  }

  const syncDate = String(encObj.generated_at || "").slice(0, 10);
  lockEl.classList.remove("hidden");
  lockEl.innerHTML = `
    <div class="vault-lock-card">
      <div class="vault-lock-head">
        <div class="brand-mark" style="width:44px;height:44px;border-radius:12px;">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
            <path d="M9 12h2l1.5-3 2 6L16 12h1.5"/>
          </svg>
        </div>
        <div>
          <h1 class="vault-lock-title">个人健康档案加密解锁</h1>
          <div class="sec-sub">${syncDate ? `数据快照日期：${syncDate}` : "只读加密移动镜像"}</div>
        </div>
      </div>

      <p class="vault-lock-desc">
        本地端到端加密，口令仅在当前设备浏览器内存中解密，不上传任何服务器。
      </p>

      <form id="vault-unlock-form" class="vault-lock-form">
        <label class="vault-field">
          <span class="sec-sub" style="font-weight:600;color:var(--slate-11);">访问口令</span>
          <input
            type="password"
            id="vault-pass-input"
            class="input-ctrl"
            autocomplete="current-password"
            placeholder="请输入个人解锁口令"
            required
          />
        </label>

        <label class="vault-remember-row">
          <input type="checkbox" id="vault-remember-chk" style="width:18px;height:18px;" />
          <span>本机永久记住解锁（直到手动点击「锁定」）</span>
        </label>

        <div id="vault-lock-error" class="vault-lock-error hidden" role="alert"></div>

        <button type="submit" class="btn btn-primary" id="btn-vault-unlock" style="width:100%;height:46px;font-size:16px;">
          解锁进入
        </button>
      </form>
    </div>
  `;

  return new Promise((resolve) => {
    const form = document.getElementById("vault-unlock-form");
    const inp = document.getElementById("vault-pass-input");
    const chk = document.getElementById("vault-remember-chk");
    const errBox = document.getElementById("vault-lock-error");
    const btn = document.getElementById("btn-vault-unlock");

    setTimeout(() => inp?.focus(), 60);

    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pass = inp?.value || "";
      if (!pass) return;
      errBox?.classList.add("hidden");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "本地解密中...";
      }
      try {
        const saltBytes = b64ToBytes(encObj.salt);
        const iterations = Number(encObj.iterations || 310000);
        const aesKey = await deriveKey(pass, saltBytes, iterations, true);
        vaultData = await decryptVaultWithKey(encObj, aesKey);
        const rawKeyBuf = await crypto.subtle.exportKey("raw", aesKey);
        saveSessionKey(bytesToB64(new Uint8Array(rawKeyBuf)), Boolean(chk?.checked));
        if (inp) inp.value = "";
        lockEl.classList.add("hidden");
        resolve({ generatedAt: vaultData.generated_at || encObj.generated_at || "" });
      } catch (_) {
        if (errBox) {
          errBox.textContent = "口令错误或数据校验未通过，请重新输入";
          errBox.classList.remove("hidden");
        }
        if (btn) {
          btn.disabled = false;
          btn.textContent = "解锁进入";
        }
        inp?.focus();
        inp?.select();
      }
    });
  });
}

export function getVaultMeta() {
  return vaultMeta;
}

export function getStaticApiData(url) {
  if (!vaultData) {
    throw new Error("请先解锁加密档案");
  }
  const u = new URL(url, window.location.origin);
  const path = u.pathname;
  const mid = u.searchParams.get("member_id");

  if (path === "/api/members") {
    return vaultData.members || [];
  }
  if (path === "/api/overview" && mid) {
    const mData = vaultData.by_member?.[String(mid)];
    if (!mData?.overview) throw new Error("未找到成员健康总览快照");
    return mData.overview;
  }
  if (path === "/api/trends" && mid) {
    const mData = vaultData.by_member?.[String(mid)];
    if (!mData?.trends) throw new Error("未找到成员指标趋势快照");
    return mData.trends;
  }
  if (path === "/api/matrix" && mid) {
    const mData = vaultData.by_member?.[String(mid)];
    if (!mData?.matrix) throw new Error("未找到成员全景横表快照");
    return mData.matrix;
  }
  if (path === "/api/imaging" && mid) {
    const mData = vaultData.by_member?.[String(mid)];
    if (!mData?.imaging) throw new Error("未找到成员影像档案快照");
    return mData.imaging;
  }
  if (path === "/api/insights" && mid) {
    const mData = vaultData.by_member?.[String(mid)];
    return mData?.insights || [];
  }
  const repMatch = path.match(/^\/api\/reports\/(\d+)$/);
  if (repMatch) {
    const detail = vaultData.reports_detail?.[repMatch[1]];
    if (!detail) throw new Error("未找到该次体检批次详情");
    return detail;
  }
  throw new Error("当前为只读加密镜像模式，请在本地 Mac 工作台修改数据");
}
