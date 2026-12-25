// @ts-nocheck
import { initMap, getPick, resetPick, setViewTo } from "./maps.js";
import { listMaps, saveMap, savePos, getPos, getMeta, setMeta, exportAll, importAll } from "./store.js";
import { CAR_CATALOG, UPGRADE_KEYS, getCarStats } from "./cars.js";
import { mountGarage, unmountGarage } from "./garage3d.js";
import * as engine from "./engine.js";
import { recordError, markBound } from "./diagnose.js";

const screens = [...document.querySelectorAll(".screen")];
let currentCar = "default";
let currentMapId = null;
let coins = 0;
let upgrades = {};
let garageMounted = false;
let currentViewMode = 0;
let gameCoins = 0;
let controlsBound = false;
let wheelAngle = 0;
let dragging = false;
let lastPointerAngle = 0;

function __mkAlert() {
  if (document.getElementById("__alert-overlay")) return;
  const o = document.createElement("div");
  o.id = "__alert-overlay";
  o.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;z-index:10000;padding:20px";
  o.innerHTML = '<div style="background:var(--panel);color:var(--txt);border:1px solid var(--line);border-radius:16px;padding:24px 22px 18px;max-width:min(380px,86vw);box-shadow:0 20px 60px rgba(0,0,0,.55);text-align:center"><div style="width:52px;height:52px;border-radius:50%;margin:0 auto 14px;background:linear-gradient(135deg,var(--accent),var(--accent-3));display:grid;place-items:center;color:#fff;font-size:22px">!</div><p id="__alert-text" style="font-size:15px;line-height:1.5;margin:0 0 18px;color:var(--txt)"></p><button id="__alert-ok" style="width:100%;padding:12px;border:none;border-radius:10px;font-weight:700;font-size:15px;background:var(--accent);color:#1a0f04;cursor:pointer">Got it</button></div>';
  document.body.appendChild(o);
  o.querySelector("#__alert-ok").addEventListener("click", () => { o.style.display = "none"; });
  o.addEventListener("click", (e) => { if (e.target === o) o.style.display = "none"; });
}
function __alert(msg) {
  __mkAlert();
  document.getElementById("__alert-text").textContent = msg;
  document.getElementById("__alert-overlay").style.display = "flex";
}
function __toast(msg, ms = 2200) {
  let t = document.getElementById("__toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "__toast";
    t.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--panel);color:var(--txt);padding:12px 18px;border-radius:12px;font-size:14px;font-weight:600;z-index:9999;border:1px solid var(--line);backdrop-filter:blur(10px);box-shadow:0 10px 30px rgba(0,0,0,.5);max-width:80vw;text-align:center;pointer-events:none;transition:opacity .25s;opacity:0";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.opacity = "1";
  clearTimeout(t._t);
  t._t = setTimeout(() => { t.style.opacity = "0"; }, ms);
}

async function getLastMapId() { return await getMeta("lastMapId", null); }
async function setLastMapId(id) { await setMeta("lastMapId", id); }

function show(name) {
  screens.forEach(s => s.classList.remove("active"));
  const el = document.getElementById(name + "-screen");
  if (el) el.classList.add("active");
  if (name === "album") refreshAlbum();
  if (name === "new-map") setupNewMap();
  if (name === "garage") refreshGarage();
}

async function loadMeta() {
  coins = await getMeta("coins", 0);
  upgrades = await getMeta("upgrades", {});
  currentCar = await getMeta("currentCar", "default");
  const el = document.getElementById("coin-count");
  if (el) el.textContent = coins;
}

function isStandalone(){
  try {
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) return true;
    if (navigator.standalone === true) return true;
    if (document.referrer && document.referrer.startsWith("android-app://")) return true;
  } catch(_){}
  return false;
}
let __fsEverAttempted = false;
function requestFSAndRotate(){
  if (isStandalone()) return;
  if (__fsEverAttempted) return;
  __fsEverAttempted = true;
  const isFS = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
  if (isFS) return;
  const el = document.documentElement;
  const fsCall = el.requestFullscreen
    ? el.requestFullscreen({ navigationUI: "hide" })
    : el.webkitRequestFullscreen ? el.webkitRequestFullscreen() : null;
  const afterFS = () => {
    try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock("landscape").catch(()=>{}); } catch(_){}
  };
  if (fsCall && fsCall.then) fsCall.then(afterFS).catch(afterFS);
  else afterFS();
}

document.querySelectorAll("[data-go]").forEach(b => {
  if (b.id) markBound(b.id);
  b.__bound = true;
  b.addEventListener("click", () => {
    try {
      if (b.dataset.fs === "1") requestFSAndRotate();
      show(b.dataset.go);
    } catch (err) { recordError("nav " + b.dataset.go + ": " + err.message); }
  });
});

const exitBtn = document.getElementById("home-exit-btn");
if (exitBtn) {
  markBound("home-exit-btn");
  exitBtn.addEventListener("click", () => {
    try { window.close(); } catch (_) {}
    setTimeout(() => {
      try { window.open("about:blank", "_self"); window.close(); } catch (_) {}
      __toast("You can now close this tab.");
    }, 80);
  });
}

const resumeBtn = document.getElementById("resume-btn");
if (resumeBtn) {
  markBound("resume-btn");
  resumeBtn.addEventListener("click", () => {
    document.getElementById("pause-menu").classList.add("hidden");
    engine.setPaused(false);
  });
}
const pauseBtn = document.getElementById("pause-btn");
if (pauseBtn) {
  markBound("pause-btn");
  pauseBtn.addEventListener("click", () => {
    document.getElementById("pause-menu").classList.remove("hidden");
    engine.setPaused(true);
  });
}
const leaveBtn = document.getElementById("leave-btn");
if (leaveBtn) {
  markBound("leave-btn");
  leaveBtn.addEventListener("click", async () => {
    engine.setDriving(false);
    const s = engine.getCarState();
    if (currentMapId) await savePos(currentMapId, { x: s.x, z: s.z, heading: s.heading });
    if (gameCoins > 0) {
      coins += gameCoins;
      await setMeta("coins", coins);
      const el = document.getElementById("coin-count");
      if (el) el.textContent = coins;
      gameCoins = 0;
      if (window.__updateCoins) window.__updateCoins(0);
    }
    document.getElementById("pause-menu").classList.add("hidden");
    show("album");
  });
}

function refreshGarage() {
  const list = document.getElementById("garage-list");
  list.innerHTML = "";
  for (const id of Object.keys(CAR_CATALOG)) {
    const c = CAR_CATALOG[id];
    const card = document.createElement("div");
    card.className = "car-card" + (id === currentCar ? " sel" : "");
    card.innerHTML = '<i class="fa-solid ' + c.icon + '"></i><div>' + c.name + '</div>';
    card.addEventListener("click", async () => {
      currentCar = id;
      await setMeta("currentCar", id);
      refreshGarage();
    });
    list.appendChild(card);
  }
  const active = CAR_CATALOG[currentCar] || CAR_CATALOG.default;
  const nameEl = document.getElementById("garage-car-name");
  if (nameEl) nameEl.textContent = active.name;
  const stats = getCarStats(currentCar, upgrades[currentCar] || {});
  const chips = document.getElementById("garage-car-specs");
  if (chips) {
    chips.innerHTML =
      '<span class="spec-chip">Top ' + stats.topSpeed + ' m/s</span>' +
      '<span class="spec-chip">Accel ' + stats.accel + '</span>' +
      '<span class="spec-chip">Grip ' + stats.grip + '</span>' +
      '<span class="spec-chip">Turn ' + stats.turnRate + '</span>' +
      '<span class="spec-chip">Spring ' + stats.spring.toFixed(2) + '</span>' +
      '<span class="spec-chip">Susp ' + stats.suspension.toFixed(2) + '</span>' +
      '<span class="spec-chip">Nitro ' + stats.nitro.toFixed(2) + '</span>';
  }
  const coinEl = document.getElementById("coin-count");
  if (coinEl) coinEl.textContent = coins;
  setTimeout(() => {
    const canvas = document.getElementById("garage-canvas");
    if (!canvas) return;
    mountGarage(canvas, active, { gfx: "high", upgrades: upgrades[currentCar] || {} });
    garageMounted = true;
  }, 30);
}

const upgradePanel = document.getElementById("upgrade-panel");
const upBtn = document.getElementById("garage-upgrade-btn");
if (upBtn) {
  markBound("garage-upgrade-btn");
  upBtn.addEventListener("click", () => {
    renderUpgradePanel();
    upgradePanel.classList.remove("hidden");
  });
}
const upClose = document.getElementById("upgrade-close");
if (upClose) {
  markBound("upgrade-close");
  upClose.addEventListener("click", () => upgradePanel.classList.add("hidden"));
}
function renderUpgradePanel() {
  const carUpgrades = upgrades[currentCar] || (upgrades[currentCar] = {});
  const base = CAR_CATALOG[currentCar].base;
  const list = document.getElementById("upgrade-list");
  list.innerHTML = "";
  for (const def of UPGRADE_KEYS) {
    const lvl = carUpgrades[def.key] || 0;
    const maxLvl = Math.round(def.max / def.step);
    const pct = Math.min(100, Math.round((lvl / maxLvl) * 100));
    const nextCost = def.cost * (lvl + 1);
    const curVal = base[def.key] + lvl * def.step;
    const row = document.createElement("div");
    row.className = "upgrade-row";
    const btnHtml = lvl >= maxLvl ? "MAX" : "Upgrade (" + nextCost + " coins)";
    const disabled = (lvl >= maxLvl || coins < nextCost) ? "disabled" : "";
    row.innerHTML =
      '<div class="upgrade-row-top"><span>' + def.label + '</span><span>' + curVal.toFixed(2) + ' ' + def.unit + ' · Lv ' + lvl + '/' + maxLvl + '</span></div>' +
      '<div class="upgrade-bar"><div class="upgrade-fill" style="width:' + pct + '%"></div></div>' +
      '<div class="upgrade-actions"><button class="primary" data-up="' + def.key + '" ' + disabled + '>' + btnHtml + '</button></div>';
    list.appendChild(row);
  }
  list.querySelectorAll("[data-up]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const key = btn.dataset.up;
      const def = UPGRADE_KEYS.find(d => d.key === key);
      const cur = carUpgrades[key] || 0;
      const maxLvl = Math.round(def.max / def.step);
      const cost = def.cost * (cur + 1);
      if (cur >= maxLvl || coins < cost) return;
      coins -= cost;
      carUpgrades[key] = cur + 1;
      await setMeta("coins", coins);
      await setMeta("upgrades", upgrades);
      refreshGarage();
      renderUpgradePanel();
    });
  });
}

async function refreshAlbum() {
  const grid = document.getElementById("album-grid");
  const maps = await listMaps();
  grid.innerHTML = "";
  if (maps.length === 0) {
    grid.innerHTML = '<p style="color:#93a4bd;font-size:13px">No maps yet. Click New Map.</p>';
    return;
  }
  maps.sort((a, b) => (b.created || 0) - (a.created || 0));
  maps.forEach(m => {
    const d = document.createElement("div");
    d.className = "album-card";
    const when = m.created ? new Date(m.created).toLocaleString() : "";
    d.innerHTML = '<strong>' + (m.name || "Untitled") + '</strong><small>' + m.mode + ' · ' + m.env + ' · ' + m.gfx + '</small><small>' + when + '</small>';
    d.addEventListener("click", () => startGame(m.id));
    grid.appendChild(d);
  });
}
const albumKebab = document.getElementById("album-kebab");
if (albumKebab) {
  markBound("album-kebab");
  albumKebab.addEventListener("click", () => document.getElementById("album-kebab-menu").classList.toggle("hidden"));
}
const expBtn = document.getElementById("export-json");
if (expBtn) {
  markBound("export-json");
  expBtn.addEventListener("click", async () => {
    const data = await exportAll();
    const blob = new Blob([data], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "car-sim-album.json";
    a.click();
    document.getElementById("album-kebab-menu").classList.add("hidden");
  });
}
const impBtn = document.getElementById("import-json");
if (impBtn) {
  markBound("import-json");
  impBtn.addEventListener("click", () => document.getElementById("import-file").click());
}
const impFile = document.getElementById("import-file");
if (impFile) {
  impFile.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const n = await importAll(await f.text());
      __toast("Imported " + n + " map(s)");
      refreshAlbum();
    } catch (err) {
      __toast("Import failed: " + err.message);
    }
    document.getElementById("album-kebab-menu").classList.add("hidden");
  });
}

let newMapPick = { start: null, end: null, mode: "manual" };
function setupNewMap() {
  resetPick();
  newMapPick = { start: null, end: null, mode: "manual" };
  try {
    if (typeof unmountGarage === "function") unmountGarage(document.getElementById("garage-canvas"));
  } catch (_) {}
  const modeSel = document.getElementById("map-mode");
  const envSel = document.getElementById("env-mode");
  const gfxSel = document.getElementById("gfx-mode");
  const brightEl = document.getElementById("brightness");
  const todSel = document.getElementById("time-of-day");
  setTimeout(() => initMap("map", modeSel.value, p => { newMapPick = p; }), 60);
  (async () => {
    try {
      const id = await getLastMapId();
      const maps = await listMaps();
      const m = maps.find(x => x.id === id);
      if (m) {
        if (m.mode && modeSel) modeSel.value = m.mode;
        if (m.env && envSel) envSel.value = m.env;
        if (m.gfx && gfxSel) gfxSel.value = m.gfx;
        if (m.brightness && brightEl) brightEl.value = m.brightness;
        if (m.timeOfDay !== undefined && todSel) todSel.value = m.timeOfDay;
        const saved = await getPos(m.id);
        if (saved && saved.x !== undefined) {
          const oLat = m.start[0], oLng = m.start[1], R = 6378137;
          const lat = oLat - (saved.z / R) * 180 / Math.PI;
          const lng = oLng + (saved.x / (R * Math.cos(oLat * Math.PI / 180))) * 180 / Math.PI;
          setTimeout(() => setViewTo(lat, lng, 17), 200);
          __toast("Loaded your last position — tap Save & Play to apply settings");
        } else if (m.start) {
          setTimeout(() => setViewTo(m.start[0], m.start[1], 16), 200);
          __toast("Loaded last map — tap Save & Play to resume");
        }
      }
    } catch (err) { console.warn("preload failed", err); }
  })();
  let t = null;
  modeSel.onchange = () => {
    if (t) clearTimeout(t);
    t = setTimeout(() => { try { initMap("map", modeSel.value, p => { newMapPick = p; }); } catch (e) { console.warn(e); } }, 120);
  };
}

let __lastSearchTime = 0;
async function doMapSearch(query) {
  query = (query || "").trim();
  if (!query) return;
  const now = Date.now();
  if (now - __lastSearchTime < 1100) { __toast("Please wait a moment before searching again"); return; }
  __lastSearchTime = now;
  __toast('Searching for "' + query + '"...');
  try {
    const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(query);
    const r = await fetch(url, { headers: { "Accept-Language": navigator.language || "en" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const results = await r.json();
    if (!results || results.length === 0) { __toast("Not found: " + query); return; }
    const hit = results[0];
    setViewTo(parseFloat(hit.lat), parseFloat(hit.lon), 14);
    __toast("Found: " + (hit.display_name || query).slice(0, 60));
  } catch (err) {
    console.error("search err", err);
    __toast("Search failed — check internet");
  }
}
const mapSearchInput = document.getElementById("map-search-input");
const mapSearchBtn = document.getElementById("map-search-btn");
if (mapSearchInput && mapSearchBtn) {
  markBound("map-search-input");
  markBound("map-search-btn");
  mapSearchBtn.addEventListener("click", () => doMapSearch(mapSearchInput.value));
  mapSearchInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doMapSearch(mapSearchInput.value); } });
}
document.querySelectorAll(".preset-chip").forEach(btn => {
  btn.addEventListener("click", () => {
    const lat = parseFloat(btn.dataset.lat), lng = parseFloat(btn.dataset.lng), zoom = parseFloat(btn.dataset.zoom || "14");
    if (!isNaN(lat) && !isNaN(lng)) { setViewTo(lat, lng, zoom); __toast("Jumped to " + btn.textContent.trim()); }
  });
});

const savePlay = document.getElementById("save-play");
if (savePlay) {
  markBound("save-play");
  savePlay.addEventListener("click", async () => {
    const mode = document.getElementById("map-mode").value;
    const env = document.getElementById("env-mode").value;
    const gfx = document.getElementById("gfx-mode").value;
    const brightness = parseFloat(document.getElementById("brightness").value);
    const todEl = document.getElementById("time-of-day");
    const timeOfDay = todEl ? parseFloat(todEl.value) : 0.5;
    const pick = getPick();
    if (!pick.start) {
      const lastId = await getLastMapId();
      if (lastId) {
        const maps = await listMaps();
        const m = maps.find(x => x.id === lastId);
        if (m) {
          m.gfx = gfx; m.env = env; m.brightness = brightness; m.timeOfDay = timeOfDay;
          await saveMap(m);
          __toast("Settings updated — resuming...");
          startGame(lastId);
          return;
        }
      }
      __toast("Pick a start point on the map");
      return;
    }
    const id = "map_" + Date.now();
    const entry = {
      id, name: "Map " + new Date().toLocaleTimeString(),
      mode, env, gfx, brightness, timeOfDay,
      start: [pick.start.lat, pick.start.lng],
      end: pick.end ? [pick.end.lat, pick.end.lng] : null,
      created: Date.now()
    };
    await saveMap(entry);
    startGame(id);
  });
}

let minimapCtx = null, minimapLast = { x: 0, z: 0, heading: 0 };
function initMinimap() {
  const c = document.getElementById("minimap");
  if (!c) return;
  minimapCtx = c.getContext("2d");
  window.__updateMinimap = (x, z, heading) => {
    minimapLast.x = x; minimapLast.z = z; minimapLast.heading = heading;
    drawMinimap();
  };
}
function drawMinimap() {
  if (!minimapCtx) return;
  const c = document.getElementById("minimap");
  const w = c.width, h = c.height, cx = w / 2, cy = h / 2, scale = 0.6;
  minimapCtx.clearRect(0, 0, w, h);
  minimapCtx.fillStyle = "rgba(20,30,34,.85)";
  minimapCtx.beginPath(); minimapCtx.arc(cx, cy, cx - 2, 0, Math.PI * 2); minimapCtx.fill();
  minimapCtx.save();
  minimapCtx.beginPath(); minimapCtx.arc(cx, cy, cx - 2, 0, Math.PI * 2); minimapCtx.clip();
  minimapCtx.strokeStyle = "rgba(255,255,255,.06)";
  minimapCtx.lineWidth = 1;
  const step = 40, offX = ((minimapLast.x * scale) % step + step) % step, offZ = ((minimapLast.z * scale) % step + step) % step;
  for (let i = -step; i < w + step; i += step) {
    minimapCtx.beginPath(); minimapCtx.moveTo(i - offX, 0); minimapCtx.lineTo(i - offX, h); minimapCtx.stroke();
    minimapCtx.beginPath(); minimapCtx.moveTo(0, i - offZ); minimapCtx.lineTo(w, i - offZ); minimapCtx.stroke();
  }
  if (engine.getCoinPickups) {
    const picks = engine.getCoinPickups();
    if (picks) {
      for (const coin of picks) {
        if (coin.userData.collected) continue;
        const dx = (coin.position.x - minimapLast.x) * scale, dz = (coin.position.z - minimapLast.z) * scale;
        if (Math.hypot(dx, dz) > cx) continue;
        minimapCtx.fillStyle = "#facc15";
        minimapCtx.beginPath(); minimapCtx.arc(cx + dx, cy + dz, 2.5, 0, Math.PI * 2); minimapCtx.fill();
      }
    }
  }
  minimapCtx.restore();
  minimapCtx.save();
  minimapCtx.translate(cx, cy);
  minimapCtx.rotate(-minimapLast.heading);
  minimapCtx.fillStyle = "#f97316";
  minimapCtx.beginPath();
  minimapCtx.moveTo(0, -10);
  minimapCtx.lineTo(6, 8);
  minimapCtx.lineTo(0, 4);
  minimapCtx.lineTo(-6, 8);
  minimapCtx.closePath();
  minimapCtx.fill();
  minimapCtx.restore();
  minimapCtx.strokeStyle = "rgba(255,255,255,.35)";
  minimapCtx.lineWidth = 2;
  minimapCtx.beginPath(); minimapCtx.arc(cx, cy, cx - 2, 0, Math.PI * 2); minimapCtx.stroke();
}

async function startGame(id) {
  const maps = await listMaps();
  const m = maps.find(x => x.id === id);
  if (!m) return;
  currentMapId = id;
  await setLastMapId(id);
  show("game");

  const loadingEl = document.getElementById("game-loading");
  const statusEl = document.getElementById("gl-status");
  const fillEl = document.getElementById("gl-fill");
  const stepEls = [...document.querySelectorAll("#gl-steps span")];
  const order = ["fetch", "chunks", "car"];
  function setStep(name) {
    const idx = order.indexOf(name);
    stepEls.forEach(s => {
      const i = order.indexOf(s.dataset.step);
      s.classList.toggle("done", i <= idx);
    });
  }
  function setProgress(pct, msg) {
    if (fillEl) fillEl.style.width = Math.max(0, Math.min(100, pct)) + "%";
    if (msg && statusEl) statusEl.textContent = msg;
  }
  if (loadingEl) loadingEl.classList.remove("hidden");
  setStep("fetch");
  setProgress(5, "Preparing map scene...");

  const canvas = document.getElementById("game-canvas");
  const saved = await getPos(id);
  const start = m.start;
  const specs = getCarStats(currentCar, upgrades[currentCar] || {});
  const opts = {
    gfx: m.gfx,
    envMode: m.env,
    brightness: m.brightness,
    originLat: start[0],
    originLng: start[1],
    specs,
    carId: currentCar,
    upgrades: upgrades[currentCar] || {},
    saveCb: (pos) => savePos(id, pos),
    timeOfDay: m.timeOfDay !== undefined ? m.timeOfDay : 0.5,
    viewMode: currentViewMode,
    onCoin: window.__updateCoins,
    onNitro: window.__updateNitro
  };
  if (saved) {
    opts.startX = saved.x;
    opts.startZ = saved.z;
    opts.startHeading = saved.heading || 0;
  }
  engine.initEngine(canvas, opts);
  setupDriveControls();
  initMinimap();

  // Preload all initial chunks before starting driving (lag-free)
  try {
    await engine.preloadStart((pct, msg) => {
      if (pct > 45) setStep("chunks");
      setProgress(pct, msg);
    });
  } catch (err) {
    console.warn("preload error", err);
  }
  setStep("car");
  setProgress(99, "Ready!");
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  setProgress(100, "Ready!");
  setTimeout(() => {
    if (loadingEl) loadingEl.classList.add("hidden");
  }, 180);
  engine.setDriving(true);
  setTimeout(() => { try { engine.resize(); } catch (_) {} }, 80);
  setTimeout(() => { try { engine.resize(); } catch (_) {} }, 300);
  if (!document.fullscreenElement) requestFSAndRotate();
}

function setupDriveControls() {
  if (controlsBound) return;
  controlsBound = true;
  const wheelEl = document.getElementById("steering-wheel");
  const getAng = (el, x, y) => {
    const r = el.getBoundingClientRect();
    return Math.atan2(y - (r.top + r.height / 2), x - (r.left + r.width / 2)) * 180 / Math.PI;
  };
  wheelEl.addEventListener("pointerdown", e => {
    e.preventDefault();
    dragging = true;
    wheelEl.setPointerCapture(e.pointerId);
    lastPointerAngle = getAng(wheelEl, e.clientX, e.clientY);
  });
  wheelEl.addEventListener("pointermove", e => {
    if (!dragging) return;
    const a = getAng(wheelEl, e.clientX, e.clientY);
    let d = a - lastPointerAngle;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    lastPointerAngle = a;
    wheelAngle = Math.max(-135, Math.min(135, wheelAngle + d));
    wheelEl.style.transform = "rotate(" + wheelAngle + "deg)";
    engine.setSteer(wheelAngle);
  });
  const rel = () => { dragging = false; };
  wheelEl.addEventListener("pointerup", rel);
  wheelEl.addEventListener("pointercancel", rel);

  const gasBtn = document.getElementById("gas-btn");
  const brakeBtn = document.getElementById("brake-btn");
  gasBtn.addEventListener("pointerdown", e => { e.preventDefault(); engine.setGas(true); gasBtn.classList.add("active"); });
  gasBtn.addEventListener("pointerup", () => { engine.setGas(false); gasBtn.classList.remove("active"); });
  gasBtn.addEventListener("pointercancel", () => { engine.setGas(false); gasBtn.classList.remove("active"); });
  gasBtn.addEventListener("pointerleave", () => { engine.setGas(false); gasBtn.classList.remove("active"); });
  brakeBtn.addEventListener("pointerdown", e => { e.preventDefault(); engine.setBrake(true); brakeBtn.classList.add("active"); });
  brakeBtn.addEventListener("pointerup", () => { engine.setBrake(false); brakeBtn.classList.remove("active"); });
  brakeBtn.addEventListener("pointercancel", () => { engine.setBrake(false); brakeBtn.classList.remove("active"); });
  brakeBtn.addEventListener("pointerleave", () => { engine.setBrake(false); brakeBtn.classList.remove("active"); });

  setInterval(() => {
    if (!dragging) {
      const rs = 240;
      if (Math.abs(wheelAngle) < rs * 0.03) wheelAngle = 0;
      else wheelAngle -= Math.sign(wheelAngle) * rs * 0.03;
      wheelEl.style.transform = "rotate(" + wheelAngle + "deg)";
      engine.setSteer(wheelAngle);
    }
  }, 30);
}

window.__updateCoins = (n) => {
  gameCoins = n;
  const el = document.getElementById("coin-game-count");
  if (el) el.textContent = n;
};
window.__updateNitro = (v) => {
  const el = document.getElementById("nitro-fill");
  if (el) el.style.width = Math.round(v * 100) + "%";
};

const viewBtn = document.getElementById("view-btn");
if (viewBtn) {
  markBound("view-btn");
  viewBtn.addEventListener("click", () => {
    currentViewMode = engine.toggleView();
    const i = viewBtn.querySelector("i");
    if (i) i.className = currentViewMode === 0 ? "fa-solid fa-eye" : currentViewMode === 1 ? "fa-solid fa-car" : "fa-solid fa-satellite-dish";
  });
}

const nitroBtn = document.getElementById("nitro-btn");
if (nitroBtn) {
  markBound("nitro-btn");
  const down = (e) => { e.preventDefault(); engine.setNitro(true); nitroBtn.classList.add("active"); };
  const up = () => { engine.setNitro(false); nitroBtn.classList.remove("active"); };
  nitroBtn.addEventListener("pointerdown", down);
  nitroBtn.addEventListener("pointerup", up);
  nitroBtn.addEventListener("pointercancel", up);
  nitroBtn.addEventListener("pointerleave", up);
}
window.addEventListener("keydown", e => { if (e.code === "ShiftLeft" || e.code === "ShiftRight") engine.setNitro(true); });
window.addEventListener("keyup", e => { if (e.code === "ShiftLeft" || e.code === "ShiftRight") engine.setNitro(false); });

const carPicker = document.getElementById("car-picker");
const changeCarBtn = document.getElementById("change-car-btn");
if (changeCarBtn) {
  markBound("change-car-btn");
  changeCarBtn.addEventListener("click", () => {
    const list = document.getElementById("car-picker-list");
    list.innerHTML = "";
    for (const id of Object.keys(CAR_CATALOG)) {
      const c = CAR_CATALOG[id];
      const btn = document.createElement("button");
      btn.textContent = c.name;
      btn.className = id === currentCar ? "primary" : "";
      btn.addEventListener("click", async () => {
        currentCar = id;
        await setMeta("currentCar", id);
        carPicker.classList.add("hidden");
        document.getElementById("pause-menu").classList.add("hidden");
        const specs = getCarStats(currentCar, upgrades[currentCar] || {});
        engine.setCar(currentCar, specs, upgrades[currentCar] || {});
        engine.setPaused(false);
      });
      list.appendChild(btn);
    }
    document.getElementById("pause-menu").classList.add("hidden");
    carPicker.classList.remove("hidden");
  });
}
const pickerClose = document.getElementById("car-picker-close");
if (pickerClose) {
  markBound("car-picker-close");
  pickerClose.addEventListener("click", () => {
    carPicker.classList.add("hidden");
    document.getElementById("pause-menu").classList.remove("hidden");
  });
}

window.addEventListener("resize", () => engine.resize());

const __mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
function __applyTheme(isLight) { document.documentElement.dataset.theme = isLight ? "light" : "dark"; }
if (__mq) {
  __applyTheme(__mq.matches);
  if (__mq.addEventListener) __mq.addEventListener("change", e => __applyTheme(e.matches));
  else if (__mq.addListener) __mq.addListener(e => __applyTheme(e.matches));
} else {
  __applyTheme(false);
}

window.addEventListener("load", () => {
  try { if (!document.querySelector(".screen.active")) show("menu"); } catch (err) { recordError("init: " + err.message); }
});
loadMeta().then(() => show("menu")).catch(err => {
  recordError("loadMeta: " + err.message);
  show("menu");
});

// ============================================================
// BOOT SEQUENCE — Splash 1s → 3D car boot loader → menu
// ============================================================
let _bootCanvasRenderer = null, _bootRaf = null, _bootScene = null, _bootCamera = null, _bootCar = null;

async function _startBootCarScene(){
  try {
    const THREE = await import("three");
    const { buildCarModel } = await import("./car3d.js");
    const { CAR_CATALOG } = await import("./cars.js");
    const canvas = document.getElementById("boot-canvas");
    if (!canvas) return;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 100);
    camera.position.set(0, 1.6, 7.2);
    camera.lookAt(0, 0.9, 0);

    const envC = document.createElement("canvas");
    envC.width = 256; envC.height = 256;
    const ec = envC.getContext("2d");
    const g = ec.createRadialGradient(128, 100, 10, 128, 128, 160);
    g.addColorStop(0, "#2a313a");
    g.addColorStop(1, "#0c0e11");
    ec.fillStyle = g; ec.fillRect(0, 0, 256, 256);
    const envTex = new THREE.CanvasTexture(envC);
    envTex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = envTex;

    scene.add(new THREE.HemisphereLight(0xc7d6ea, 0x111418, 0.8));
    const key = new THREE.DirectionalLight(0xfff1dc, 2.4);
    key.position.set(5, 8, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x4a7c82, 1.4);
    rim.position.set(-5, 4, -4);
    scene.add(rim);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(9, 48),
      new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.35, metalness: 0.55 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    let def = CAR_CATALOG.default;
    try {
      const savedId = await getMeta("currentCar", "default");
      if (CAR_CATALOG[savedId]) def = CAR_CATALOG[savedId];
    } catch(_){}
    const car = buildCarModel(def, {});
    car.scale.setScalar(0.9);
    car.position.y = 0.06;
    scene.add(car);

    _bootCanvasRenderer = renderer;
    _bootScene = scene;
    _bootCamera = camera;
    _bootCar = car;

    let last = performance.now();
    const loop = (now) => {
      _bootRaf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (_bootCar) _bootCar.rotation.y += dt * 0.55;
      renderer.render(scene, camera);
    };
    _bootRaf = requestAnimationFrame(loop);
  } catch (err) {
    console.warn("boot car scene failed", err);
  }
}

function _stopBootCarScene(){
  if (_bootRaf) { cancelAnimationFrame(_bootRaf); _bootRaf = null; }
  try {
    if (_bootCanvasRenderer) {
      _bootCanvasRenderer.dispose();
      _bootCanvasRenderer = null;
    }
    if (_bootScene) {
      _bootScene.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
        }
      });
      _bootScene = null;
    }
    _bootCamera = null;
    _bootCar = null;
  } catch(_){}
}

function _setBootStep(key, state){
  const li = document.querySelector('#boot-checks li[data-key="' + key + '"]');
  if (!li) return;
  li.classList.remove("active", "done");
  if (state === "active") li.classList.add("active");
  else if (state === "done") li.classList.add("done");
}
function _setBootProgress(pct, msg){
  const fill = document.getElementById("boot-fill");
  const status = document.getElementById("boot-status");
  if (fill) fill.style.width = Math.max(0, Math.min(100, pct)) + "%";
  if (msg && status) status.textContent = msg;
}

async function runBootSequence(){
  // 1) Splash for 1 second
  await new Promise(r => setTimeout(r, 1000));
  const splash = document.getElementById("boot-splash");
  if (splash) splash.classList.add("fade-out");
  const loader = document.getElementById("boot-loader");
  if (loader) loader.classList.remove("hidden");

  // 2) Kick off 3D spinning car immediately
  _startBootCarScene();
  _setBootProgress(4, "Booting engine…");

  // 3) Check every boot step one by one
  const steps = [
    { key: "html",        label: "HTML / CSS / JS modules",   pct: 8,  fn: async () => { if (!document.getElementById("menu-screen")) throw new Error("DOM"); } },
    { key: "three",       label: "Three.js WebGL engine",     pct: 30, fn: async () => { const T = await import("three"); if (!T.WebGLRenderer) throw new Error("no WebGL"); } },
    { key: "leaflet",     label: "Leaflet map & Overpass API", pct: 44, fn: async () => { if (typeof window.L === "undefined") { await new Promise(res => { const s = document.createElement("script"); s.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"; s.onload = res; s.onerror = res; document.head.appendChild(s); }); } } },
    { key: "fontawesome", label: "Font Awesome icons",        pct: 54, fn: async () => { try { await document.fonts.ready; } catch(_){} } },
    { key: "catalog",     label: "Car catalog & upgrades",    pct: 64, fn: async () => { await loadMeta(); } },
    { key: "car3d",       label: "3D car models",             pct: 78, fn: async () => { const m = await import("./car3d.js"); if (!m.buildCarModel) throw new Error("car3d"); } },
    { key: "traffic",     label: "Traffic & environment",     pct: 92, fn: async () => { await import("./traffic.js"); } },
  ];
  for (const st of steps){
    _setBootStep(st.key, "active");
    _setBootProgress(st.pct, st.label + "…");
    try {
      await st.fn();
      _setBootStep(st.key, "done");
    } catch (err){
      console.warn("Boot step failed:", st.key, err);
      _setBootStep(st.key, "done");
    }
    await new Promise(r => setTimeout(r, 90));
  }
  _setBootProgress(100, "Ready!");
  await new Promise(r => setTimeout(r, 260));
  _stopBootCarScene();
  if (loader) loader.classList.add("hidden");
  show("menu");
}

// Orientation change: once user rotates to landscape, remember to never force FS
let __screenIsLandscape = window.innerWidth > window.innerHeight;
window.addEventListener("orientationchange", () => {
  setTimeout(() => { __screenIsLandscape = window.innerWidth > window.innerHeight; }, 150);
});
window.addEventListener("resize", () => {
  __screenIsLandscape = window.innerWidth > window.innerHeight;
  if (_bootCanvasRenderer && _bootCamera) {
    _bootCamera.aspect = window.innerWidth / window.innerHeight;
    _bootCamera.updateProjectionMatrix();
    _bootCanvasRenderer.setSize(window.innerWidth, window.innerHeight, false);
  }
});

// Replace old auto-init with boot sequence
window.addEventListener("load", () => {
  try {
    if (!document.querySelector(".screen.active")) {
      // will show menu after boot
    }
  } catch (err) { recordError("init: " + err.message); }
});

// Kick off the boot sequence (the old loadMeta().then(show("menu")) at the bottom is replaced)

runBootSequence().catch(err => { console.warn("boot failed", err); loadMeta().then(() => show("menu")).catch(() => show("menu")); });
