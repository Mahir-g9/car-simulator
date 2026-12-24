import {APP_VERSION as _FILE_VER, APP_BUILD as _FILE_BUILD} from "./version.js";
const APP_VERSION = (typeof window !== "undefined" && window.__APP_VERSION) || _FILE_VER;
const APP_BUILD = (typeof window !== "undefined" && window.__APP_BUILD) || _FILE_BUILD;

let errors = [];
let boundIds = new Set();

export function recordError(msg){
  errors.push({time: new Date().toLocaleTimeString(), msg});
  renderErrorBanner();
}

export function markBound(id){ boundIds.add(id); }

export function initDiagnostics(){
  // Global error handlers — show anything that would otherwise vanish in console
  window.addEventListener("error", e => {
    recordError(`${e.message} @ ${e.filename?.split("/").pop() || "?"}:${e.lineno}`);
  });
  window.addEventListener("unhandledrejection", e => {
    // Ignore known harmless SW InvalidStateError
    const msg = String(e.reason?.message || e.reason || "");
    if (msg.includes("InvalidStateError") || msg.includes("invalid state")) return;
    recordError(`Promise: ${e.reason?.message || e.reason}`);
  });

  // Version badge (top-right, tappable)
  const badge = document.createElement("div");
  badge.id = "__ver-badge";
  badge.textContent = `${APP_VERSION} ▾`;
  badge.style.cssText = `
    position:fixed;top:8px;right:8px;z-index:9998;
    background:var(--panel);color:var(--sub);border:1px solid var(--line);
    border-radius:999px;padding:4px 10px;font-size:11px;font-weight:700;
    cursor:pointer;user-select:none;opacity:.75;
  `;
  badge.addEventListener("click", () => openDiagnostics());
  document.body.appendChild(badge);

  // Error banner container
  const errBar = document.createElement("div");
  errBar.id = "__err-banner";
  errBar.style.cssText = `
    position:fixed;top:0;left:0;right:0;z-index:9999;
    background:#b91c1c;color:#fff;padding:6px 12px;font-size:12px;
    font-weight:600;display:none;cursor:pointer;text-align:center;
  `;
  errBar.textContent = "⚠ Tap to see error";
  errBar.addEventListener("click", () => openDiagnostics());
  document.body.appendChild(errBar);
}

function renderErrorBanner(){
  const bar = document.getElementById("__err-banner");
  if(!bar)return;
  if(errors.length === 0){ bar.style.display = "none"; return; }
  bar.style.display = "block";
  bar.textContent = `⚠ ${errors.length} error${errors.length>1?"s":""} — ${errors[errors.length-1].msg.slice(0,60)} (tap)`;
}

function openDiagnostics(){
  let panel = document.getElementById("__diag-panel");
  if(panel){ panel.remove(); return; }

  panel = document.createElement("div");
  panel.id = "__diag-panel";
  panel.style.cssText = `
    position:fixed;inset:0;background:rgba(14,20,22,.97);color:#e6efee;
    z-index:10001;padding:18px;overflow:auto;font-family:monospace;font-size:12px;
  `;

  const expected = ["home-exit-btn","resume-btn","pause-btn","leave-btn",
    "save-play","view-btn","nitro-btn","change-car-btn","car-picker-close",
    "garage-upgrade-btn","upgrade-close","album-kebab","export-json","import-json"];

  const boundList = expected.map(id => {
    const exists = !!document.getElementById(id);
    const bound = boundIds.has(id) || (document.getElementById(id)?.__bound);
    const status = !exists ? "❌ MISSING" : bound ? "✅ bound" : "⚠ exists, no handler";
    return `<div>${id}: ${status}</div>`;
  }).join("");

  const errList = errors.length
    ? errors.map(e => `<div style="color:#fca5a5;padding:4px 0;border-bottom:1px solid #29383a">${e.time} — ${e.msg}</div>`).join("")
    : "<div style='color:#4ade80'>No errors recorded</div>";

  panel.innerHTML = `
    <h2 style="margin:0 0 12px;font-size:16px">Diagnostics — ${APP_VERSION} (${APP_BUILD})</h2>
    <button id="__diag-close" style="float:right;background:#f97316;color:#1a0f04;border:none;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer">Close</button>

    <h3 style="color:#f97316;margin:16px 0 6px">Errors (${errors.length})</h3>
    <button id="__diag-copy-errs" style="margin-bottom:6px;padding:6px 12px;background:#f97316;color:#1a0f04;border:none;border-radius:6px;font-weight:700;cursor:pointer;font-size:11px">📋 Copy all errors</button>
    <div id="__diag-err-list" style="background:#151d1f;border:1px solid #29383a;border-radius:8px;padding:8px;max-height:160px;overflow:auto">${errList}</div>

    <h3 style="color:#f97316;margin:16px 0 6px">Button handlers</h3>
    <div style="background:#151d1f;border:1px solid #29383a;border-radius:8px;padding:8px">${boundList}</div>

    <h3 style="color:#f97316;margin:16px 0 6px">Quick actions</h3>
    <button id="__diag-install" style="display:block;width:100%;padding:10px;margin:4px 0;background:#22c55e;color:#06130a;border:none;border-radius:8px;font-weight:700;cursor:pointer">📲 Install app (PWA)</button>
    <button id="__diag-force" style="display:block;width:100%;padding:10px;margin:4px 0;background:#16a3a3;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer">Force-show each screen</button>
    <button id="__diag-reload" style="display:block;width:100%;padding:10px;margin:4px 0;background:#8b5cf6;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer">Hard reload (clear cache)</button>
    <button id="__diag-fresh" style="display:block;width:100%;padding:10px;margin:4px 0;background:#facc15;color:#1a0f04;border:none;border-radius:8px;font-weight:700;cursor:pointer">⚡ Force fresh load (bypass HTML cache)</button>
    <div style="margin-top:10px;color:#94a8a6;font-size:11px">User agent: <br>${navigator.userAgent.slice(0,80)}</div>
  `;

  document.body.appendChild(panel);

  panel.querySelector("#__diag-close").addEventListener("click", () => panel.remove());

  panel.querySelector("#__diag-copy-errs").addEventListener("click", () => {
    const txt = errors.length === 0 ? "No errors" : errors.map(e => e.time + " — " + e.msg).join("\n") + "\n\nUserAgent: " + navigator.userAgent + "\nVersion: " + APP_VERSION + " (" + APP_BUILD + ")";
    const btn = panel.querySelector("#__diag-copy-errs");
    const showCopied = () => {
      btn.textContent = "✓ Copied!";
      setTimeout(()=>{btn.textContent="📋 Copy all errors";}, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(showCopied).catch(() => {
        // fallback: select textarea
        const ta = document.createElement("textarea");
        ta.value = txt;
        ta.style.cssText = "position:fixed;top:0;left:0;width:100%;height:100px;z-index:99999";
        document.body.appendChild(ta);
        ta.select();
        try{document.execCommand("copy");showCopied();}catch(_){alert("Copy manually: " + txt);}
        ta.remove();
      });
    } else {
      const ta = document.createElement("textarea");
      ta.value = txt;
      ta.style.cssText = "position:fixed;top:0;left:0;width:100%;height:100px;z-index:99999";
      document.body.appendChild(ta);
      ta.select();
      try{document.execCommand("copy");showCopied();}catch(_){}
      ta.remove();
    }
  });
  const installBtn = panel.querySelector("#__diag-install");
  if (installBtn) {
    if (window.__deferredInstallPrompt) {
      installBtn.addEventListener("click", async () => {
        window.__deferredInstallPrompt.prompt();
        const choice = await window.__deferredInstallPrompt.userChoice;
        installBtn.textContent = choice.outcome === "accepted" ? "✓ Install accepted" : "✗ Cancelled";
        window.__deferredInstallPrompt = null;
      });
    } else {
      installBtn.textContent = "📲 Install (use browser menu → Install)";
      installBtn.addEventListener("click", () => {
        alert("Your browser doesn't support auto-install. Use the browser menu (⋮) → \"Install app\" or \"Add to Home screen\".");
      });
    }
  }
  panel.querySelector("#__diag-force").addEventListener("click", () => {
    document.querySelectorAll(".screen").forEach(s => {
      s.classList.add("active");
    });
    panel.remove();
  });
  panel.querySelector("#__diag-fresh").addEventListener("click", () => {
    // Clear SW + caches + navigate with random cache-bust
    try { if ("serviceWorker" in navigator) navigator.serviceWorker.getRegistrations().then(rs=>rs.forEach(r=>r.unregister())); } catch(_){}
    try { if ("caches" in window) caches.keys().then(keys=>keys.forEach(k=>caches.delete(k))); } catch(_){}
    const url = location.pathname + "?fresh=" + Date.now();
    location.replace(url);
  });
  panel.querySelector("#__diag-reload").addEventListener("click", () => {
    if("caches" in window){
      caches.keys().then(keys => keys.forEach(k => caches.delete(k))).finally(() => location.reload(true));
    } else {
      location.reload(true);
    }
  });
}
