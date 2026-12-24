import {initMap,getPick,resetPick,setViewTo} from "./maps.js";
import {listMaps,saveMap,savePos,getPos,getMeta,setMeta,exportAll,importAll} from "./store.js";
import {CAR_CATALOG,UPGRADE_KEYS,getCarStats} from "./cars.js";
import {mountGarage,unmountGarage} from "./garage3d.js";
import * as engine from "./engine.js";
import {recordError,markBound} from "./diagnose.js";
import {APP_VERSION} from "./version.js";

const screens=[...document.querySelectorAll(".screen")];
let currentCar="default";
let currentMapId=null;
let coins=0;
let upgrades={};
let garageMounted=false;
let currentViewMode=0;
let gameCoins=0;

function __mkAlert(){
  if(document.getElementById("__alert-overlay"))return;
  const overlay=document.createElement("div");
  overlay.id="__alert-overlay";
  overlay.style.cssText="position:fixed;inset:0;background:rgba(0,0,0,.55);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;z-index:10000;padding:20px";
  overlay.innerHTML='<div style="background:var(--panel);color:var(--txt);border:1px solid var(--line);border-radius:16px;padding:24px 22px 18px;max-width:min(380px,86vw);box-shadow:0 20px 60px rgba(0,0,0,.55);text-align:center"><div style="width:52px;height:52px;border-radius:50%;margin:0 auto 14px;background:linear-gradient(135deg,var(--accent),var(--accent-3));display:grid;place-items:center;color:#fff;font-size:22px">!</div><p id="__alert-text" style="font-size:15px;line-height:1.5;margin:0 0 18px;color:var(--txt)"></p><button id="__alert-ok" style="width:100%;padding:12px;border:none;border-radius:10px;font-weight:700;font-size:15px;background:var(--accent);color:#1a0f04;cursor:pointer">Got it</button></div>';
  document.body.appendChild(overlay);
  overlay.querySelector("#__alert-ok").addEventListener("click",()=>{overlay.style.display="none";});
  overlay.addEventListener("click",(e)=>{if(e.target===overlay)overlay.style.display="none";});
}

function __alert(msg){
  __mkAlert();
  document.getElementById("__alert-text").textContent=msg;
  document.getElementById("__alert-overlay").style.display="flex";
}

function __toast(msg,ms=2200){
  let t=document.getElementById("__toast");
  if(!t){
    t=document.createElement("div");
    t.id="__toast";
    t.style.cssText="position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--panel);color:var(--txt);padding:12px 18px;border-radius:12px;font-size:14px;font-weight:600;z-index:9999;border:1px solid var(--line);backdrop-filter:blur(10px);box-shadow:0 10px 30px rgba(0,0,0,.5);max-width:80vw;text-align:center;pointer-events:none;transition:opacity .25s;opacity:0";
    document.body.appendChild(t);
  }
  t.textContent=msg;
  t.style.opacity="1";
  clearTimeout(t._t);
  t._t=setTimeout(()=>{t.style.opacity="0";},ms);
}

function show(name){
  screens.forEach(s=>s.classList.remove("active"));
  const el=document.getElementById(name+"-screen");
  if(el)el.classList.add("active");
  if(name==="album")refreshAlbum();
  if(name==="new-map")setupNewMap();
  if(name==="garage")refreshGarage();
}

async function loadMeta(){
  coins=await getMeta("coins",0);
  upgrades=await getMeta("upgrades",{});
  currentCar=await getMeta("currentCar","default");
  const el=document.getElementById("coin-count");
  if(el)el.textContent=coins;
}

function requestFSAndRotate(){
  const isFS=document.fullscreenElement||document.webkitFullscreenElement||document.mozFullScreenElement||document.msFullscreenElement;
  if(isFS)return;
  const el=document.documentElement;
  const fsCall=el.requestFullscreen?el.requestFullscreen({navigationUI:"hide"}):el.webkitRequestFullscreen?el.webkitRequestFullscreen():null;
  const afterFS=()=>{
    try{
      if(screen.orientation&&screen.orientation.lock){
        screen.orientation.lock("landscape").catch(()=>{});
      }
    }catch(_){}
  };
  if(fsCall&&fsCall.then)fsCall.then(afterFS).catch(afterFS);
  else afterFS();
}

document.querySelectorAll("[data-go]").forEach(b=>{
  if(b.id)markBound(b.id);
  b.__bound=true;
  b.addEventListener("click",()=>{
    try{
      if(b.dataset.fs==="1")requestFSAndRotate();
      show(b.dataset.go);
    }catch(err){
      recordError("nav "+b.dataset.go+": "+err.message);
    }
  });
});

const exitBtn=document.getElementById("home-exit-btn");
if(exitBtn){
  markBound("home-exit-btn");
  exitBtn.addEventListener("click",()=>{
    try{window.close();}catch(_){}
    setTimeout(()=>{
      try{window.open("about:blank","_self");window.close();}catch(_){}
      __toast("You can now close this tab.");
    },80);
  });
}

const resumeBtn=document.getElementById("resume-btn");
if(resumeBtn){
  markBound("resume-btn");
  resumeBtn.addEventListener("click",()=>{
    document.getElementById("pause-menu").classList.add("hidden");
    engine.setPaused(false);
  });
}

const pauseBtn=document.getElementById("pause-btn");
if(pauseBtn){
  markBound("pause-btn");
  pauseBtn.addEventListener("click",()=>{
    document.getElementById("pause-menu").classList.remove("hidden");
    engine.setPaused(true);
  });
}

const leaveBtn=document.getElementById("leave-btn");
if(leaveBtn){
  markBound("leave-btn");
  leaveBtn.addEventListener("click",async()=>{
    engine.setDriving(false);
    const s=engine.getCarState();
    if(currentMapId)await savePos(currentMapId,{x:s.x,z:s.z,heading:s.heading});
    if(gameCoins>0){
      coins+=gameCoins;
      await setMeta("coins",coins);
      const el=document.getElementById("coin-count");
      if(el)el.textContent=coins;
      gameCoins=0;
      if(window.__updateCoins)window.__updateCoins(0);
    }
    document.getElementById("pause-menu").classList.add("hidden");
    show("album");
  });
}

function refreshGarage(){
  const list=document.getElementById("garage-list");
  list.innerHTML="";
  for(const id of Object.keys(CAR_CATALOG)){
    const c=CAR_CATALOG[id];
    const card=document.createElement("div");
    card.className="car-card"+(id===currentCar?" sel":"");
    card.innerHTML='<i class="fa-solid '+c.icon+'"></i><div>'+c.name+'</div>';
    card.addEventListener("click",async()=>{
      currentCar=id;
      await setMeta("currentCar",id);
      refreshGarage();
    });
    list.appendChild(card);
  }
  const active=CAR_CATALOG[currentCar]||CAR_CATALOG.default;
  const nameEl=document.getElementById("garage-car-name");
  if(nameEl)nameEl.textContent=active.name;
  const stats=getCarStats(currentCar,upgrades[currentCar]||{});
  const chips=document.getElementById("garage-car-specs");
  if(chips){
    chips.innerHTML=
      '<span class="spec-chip">Top '+stats.topSpeed+' m/s</span>'+
      '<span class="spec-chip">Accel '+stats.accel+'</span>'+
      '<span class="spec-chip">Grip '+stats.grip+'</span>'+
      '<span class="spec-chip">Turn '+stats.turnRate+'</span>'+
      '<span class="spec-chip">Spring '+stats.spring.toFixed(2)+'</span>'+
      '<span class="spec-chip">Susp '+stats.suspension.toFixed(2)+'</span>'+
      '<span class="spec-chip">Nitro '+stats.nitro.toFixed(2)+'</span>';
  }
  const coinEl=document.getElementById("coin-count");
  if(coinEl)coinEl.textContent=coins;
  setTimeout(()=>{
    const canvas=document.getElementById("garage-canvas");
    if(!canvas)return;
    mountGarage(canvas,active,{gfx:"high"});
    garageMounted=true;
  },30);
}

const upgradePanel=document.getElementById("upgrade-panel");
const upBtn=document.getElementById("garage-upgrade-btn");
if(upBtn){
  markBound("garage-upgrade-btn");
  upBtn.addEventListener("click",()=>{
    renderUpgradePanel();
    upgradePanel.classList.remove("hidden");
  });
}
const upClose=document.getElementById("upgrade-close");
if(upClose){
  markBound("upgrade-close");
  upClose.addEventListener("click",()=>upgradePanel.classList.add("hidden"));
}

function renderUpgradePanel(){
  const carUpgrades=upgrades[currentCar]||(upgrades[currentCar]={});
  const base=CAR_CATALOG[currentCar].base;
  const list=document.getElementById("upgrade-list");
  list.innerHTML="";
  for(const def of UPGRADE_KEYS){
    const lvl=carUpgrades[def.key]||0;
    const maxLvl=Math.round(def.max/def.step);
    const pct=Math.min(100,Math.round((lvl/maxLvl)*100));
    const nextCost=def.cost*(lvl+1);
    const curVal=base[def.key]+lvl*def.step;
    const row=document.createElement("div");
    row.className="upgrade-row";
    const btnHtml=lvl>=maxLvl?"MAX":"Upgrade ("+nextCost+" coins)";
    const disabled=(lvl>=maxLvl||coins<nextCost)?"disabled":"";
    row.innerHTML=
      '<div class="upgrade-row-top"><span>'+def.label+'</span><span>'+curVal.toFixed(2)+' '+def.unit+' · Lv '+lvl+'/'+maxLvl+'</span></div>'+
      '<div class="upgrade-bar"><div class="upgrade-fill" style="width:'+pct+'%"></div></div>'+
      '<div class="upgrade-actions"><button class="primary" data-up="'+def.key+'" '+disabled+'>'+btnHtml+'</button></div>';
    list.appendChild(row);
  }
  list.querySelectorAll("[data-up]").forEach(btn=>{
    btn.addEventListener("click",async()=>{
      const key=btn.dataset.up;
      const def=UPGRADE_KEYS.find(d=>d.key===key);
      const cur=carUpgrades[key]||0;
      const maxLvl=Math.round(def.max/def.step);
      const cost=def.cost*(cur+1);
      if(cur>=maxLvl||coins<cost)return;
      coins-=cost;
      carUpgrades[key]=cur+1;
      await setMeta("coins",coins);
      await setMeta("upgrades",upgrades);
      refreshGarage();
      renderUpgradePanel();
    });
  });
}

async function refreshAlbum(){
  const grid=document.getElementById("album-grid");
  const maps=await listMaps();
  grid.innerHTML="";
  if(maps.length===0){
    grid.innerHTML='<p style="color:#93a4bd;font-size:13px">No maps yet. Click New Map.</p>';
    return;
  }
  maps.forEach(m=>{
    const d=document.createElement("div");
    d.className="album-card";
    d.innerHTML='<strong>'+(m.name||"Untitled")+'</strong><small>'+m.mode+' · '+m.env+'</small><small>'+new Date(m.created).toLocaleDateString()+'</small>';
    d.addEventListener("click",()=>startGame(m.id));
    grid.appendChild(d);
  });
}

const albumKebab=document.getElementById("album-kebab");
if(albumKebab){
  markBound("album-kebab");
  albumKebab.addEventListener("click",()=>document.getElementById("album-kebab-menu").classList.toggle("hidden"));
}
const expBtn=document.getElementById("export-json");
if(expBtn){
  markBound("export-json");
  expBtn.addEventListener("click",async()=>{
    const data=await exportAll();
    const blob=new Blob([data],{type:"application/json"});
    const a=document.createElement("a");
    a.href=URL.createObjectURL(blob);
    a.download="car-sim-album.json";
    a.click();
    document.getElementById("album-kebab-menu").classList.add("hidden");
  });
}
const impBtn=document.getElementById("import-json");
if(impBtn){
  markBound("import-json");
  impBtn.addEventListener("click",()=>document.getElementById("import-file").click());
}
const impFile=document.getElementById("import-file");
if(impFile){
  impFile.addEventListener("change",async(e)=>{
    const f=e.target.files[0];
    if(!f)return;
    try{
      const n=await importAll(await f.text());
      __toast("Imported "+n+" map(s)");
      refreshAlbum();
    }catch(err){
      __toast("Import failed: "+err.message);
    }
    document.getElementById("album-kebab-menu").classList.add("hidden");
  });
}

let newMapPick={start:null,end:null,mode:"manual"};
function setupNewMap(){
  resetPick();
  newMapPick={start:null,end:null,mode:"manual"};
  try{
    if(typeof unmountGarage==="function")unmountGarage(document.getElementById("garage-canvas"));
  }catch(_){}
  const modeSel=document.getElementById("map-mode");
  const envSel=document.getElementById("env-mode");
  const gfxSel=document.getElementById("gfx-mode");
  const brightEl=document.getElementById("brightness");
  const todSel=document.getElementById("time-of-day");
  setTimeout(()=>initMap("map",modeSel.value,p=>{newMapPick=p;}),60);

  // Preload last map settings + position
  (async ()=>{
    try{
      const id=await getLastMapId();
      const maps=await listMaps();
      const m=maps.find(x=>x.id===id);
      if(m){
        if(m.mode && modeSel) modeSel.value=m.mode;
        if(m.env && envSel) envSel.value=m.env;
        if(m.gfx && gfxSel) gfxSel.value=m.gfx;
        if(m.brightness && brightEl) brightEl.value=m.brightness;
        if(m.timeOfDay!==undefined && todSel) todSel.value=m.timeOfDay;
        // Try to restore saved position as current start
        const saved = await getPos(m.id);
        if(saved && saved.x!==undefined){
          // Convert world x/z back to lat/lng
          const originLat = m.start[0], originLng = m.start[1];
          const R = 6378137;
          const lat = originLat - (saved.z / R) * 180 / Math.PI;
          const lng = originLng + (saved.x / (R * Math.cos(originLat * Math.PI / 180))) * 180 / Math.PI;
          setTimeout(()=>setViewTo(lat, lng, 17), 200);
          __toast("Loaded your last position — tap Save & Play to apply settings");
        } else if(m.start){
          setTimeout(()=>setViewTo(m.start[0], m.start[1], 16), 200);
          __toast("Loaded last map — tap Save & Play to resume");
        }
      }
    }catch(err){ console.warn("preload failed", err); }
  })();

  let t=null;
  modeSel.onchange=()=>{
    if(t)clearTimeout(t);
    t=setTimeout(()=>{
      try{initMap("map",modeSel.value,p=>{newMapPick=p;});}catch(e){console.warn(e);}
    },120);
  };
}

const savePlay=document.getElementById("save-play");
if(savePlay){
  markBound("save-play");
  savePlay.addEventListener("click",async()=>{
    const mode=document.getElementById("map-mode").value;
    const env=document.getElementById("env-mode").value;
    const gfx=document.getElementById("gfx-mode").value;
    const brightness=parseFloat(document.getElementById("brightness").value);
    const todEl=document.getElementById("time-of-day");
    const timeOfDay=todEl?parseFloat(todEl.value):0.5;
    const pick=getPick();

    // If no pick but we're returning from pause (have a last map), just update last map in place
    if(!pick.start){
      const lastId = await getLastMapId();
      if(lastId){
        const maps = await listMaps();
        const m = maps.find(x=>x.id===lastId);
        if(m){
          m.gfx = gfx;
          m.env = env;
          m.brightness = brightness;
          m.timeOfDay = timeOfDay;
          await saveMap(m);
          __toast("Settings updated — resuming...");
          startGame(lastId);
          return;
        }
      }
      __toast("Pick a start point on the map");
      return;
    }

    const id="map_"+Date.now();
    const entry={
      id,
      name:"Map "+new Date().toLocaleTimeString(),
      mode,env,gfx,brightness,timeOfDay,
      start:[pick.start.lat,pick.start.lng],
      end:pick.end?[pick.end.lat,pick.end.lng]:null,
      created:Date.now()
    };
    await saveMap(entry);
    startGame(id);
  });
}


// ===== Location search (Nominatim) + preset chips =====
let __lastSearchTime = 0;
async function doMapSearch(query){
  query = (query||"").trim();
  if(!query) return;
  const now = Date.now();
  if(now - __lastSearchTime < 1100){
    __toast("Please wait a moment before searching again");
    return;
  }
  __lastSearchTime = now;
  __toast("Searching for \"" + query + "\"...");
  try{
    const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(query);
    const r = await fetch(url, {headers: {"Accept-Language": navigator.language || "en"}});
    if(!r.ok) throw new Error("HTTP " + r.status);
    const results = await r.json();
    if(!results || results.length === 0){
      __toast("Not found: " + query);
      return;
    }
    const hit = results[0];
    const lat = parseFloat(hit.lat);
    const lng = parseFloat(hit.lon);
    setViewTo(lat, lng, 14);
    __toast("Found: " + (hit.display_name || query).slice(0, 60));
  }catch(err){
    console.error("search err", err);
    __toast("Search failed — check internet");
  }
}
const mapSearchInput = document.getElementById("map-search-input");
const mapSearchBtn = document.getElementById("map-search-btn");
if(mapSearchInput && mapSearchBtn){
  markBound("map-search-input");
  markBound("map-search-btn");
  mapSearchBtn.addEventListener("click", () => doMapSearch(mapSearchInput.value));
  mapSearchInput.addEventListener("keydown", (e) => {
    if(e.key === "Enter"){ e.preventDefault(); doMapSearch(mapSearchInput.value); }
  });
}
document.querySelectorAll(".preset-chip").forEach(btn => {
  btn.addEventListener("click", () => {
    const lat = parseFloat(btn.dataset.lat);
    const lng = parseFloat(btn.dataset.lng);
    const zoom = parseFloat(btn.dataset.zoom || "14");
    if(!isNaN(lat) && !isNaN(lng)){
      setViewTo(lat, lng, zoom);
      __toast("Jumped to " + btn.textContent.trim());
    }
  });
});

loadMeta().then(()=>show("menu")).catch(err=>{
  recordError("loadMeta: "+err.message);
  show("menu");
});


// ===== startGame (added v1.1.7 fix — hoisted function) =====
async function startGame(id){
  const maps=await listMaps();
  const m=maps.find(x=>x.id===id);
  if(!m)return;
  currentMapId=id;
  if(typeof setLastMapId==="function") await setLastMapId(id);
  show("game");
  const canvas=document.getElementById("game-canvas");
  const saved=await getPos(id);
  const start=m.start;
  const specs=getCarStats(currentCar,upgrades[currentCar]||{});
  const opts={
    gfx:m.gfx,
    envMode:m.env,
    brightness:m.brightness,
    originLat:start[0],
    originLng:start[1],
    specs,
    saveCb:(pos)=>savePos(id,pos),
    timeOfDay:m.timeOfDay!==undefined?m.timeOfDay:0.5,
    viewMode:typeof currentViewMode!=="undefined"?currentViewMode:0,
    onCoin:window.__updateCoins,
    onNitro:window.__updateNitro
  };
  if(saved){
    opts.startX=saved.x;
    opts.startZ=saved.z;
    opts.startHeading=saved.heading||0;
  }
  engine.initEngine(canvas,opts);
  engine.setDriving(true);
  if(typeof setupDriveControls==="function") setupDriveControls();
  if(typeof initMinimap==="function") initMinimap();
  setTimeout(()=>{try{engine.resize();}catch(_){}},80);
  setTimeout(()=>{try{engine.resize();}catch(_){}},300);
  if(!document.fullscreenElement && typeof requestFSAndRotate==="function") requestFSAndRotate();
}
