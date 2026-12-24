import {initMap,getPick,resetPick} from "./maps.js";
import {listMaps,saveMap,savePos,getPos,getMeta,setMeta,exportAll,importAll} from "./store.js";
import {CAR_CATALOG,UPGRADE_KEYS,getCarStats} from "./cars.js";
import {mountGarage,unmountGarage} from "./garage3d.js";
import * as engine from "./engine.js";

const screens=[...document.querySelectorAll(".screen")];
let currentCar="default";
let currentMapId=null;
let coins=0;
let upgrades={};
let garageMounted=false;

function show(name){
  screens.forEach(s=>s.classList.remove("active"));
  document.getElementById(`${name}-screen`).classList.add("active");
  if(name==="album")refreshAlbum();
  if(name==="new-map")setupNewMap();
  if(name==="garage")refreshGarage();
  if(name!=="garage"&&garageMounted){garageMounted=false;}
}

async function loadMeta(){
  coins = await getMeta("coins", 0);
  upgrades = await getMeta("upgrades", {});
  currentCar = await getMeta("currentCar", "default");
  document.getElementById("coin-count").textContent = coins;
}

// --- FULLSCREEN + ROTATE (works on every Play button tap) ---
function requestFSAndRotate(){
  const el = document.documentElement;
  try {
    if (el.requestFullscreen) el.requestFullscreen({ navigationUI: "hide" });
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else if (el.mozRequestFullScreen) el.mozRequestFullScreen();
    else if (el.msRequestFullscreen) el.msRequestFullscreen();
  } catch(_){}
  // Try to lock landscape after entering fullscreen
  const tryLock = () => {
    if (screen.orientation && screen.orientation.lock) {
      screen.orientation.lock("landscape").catch(()=>{});
    }
  };
  if (document.fullscreenElement || document.webkitFullscreenElement) tryLock();
  else document.addEventListener("fullscreenchange", function once(){
    document.removeEventListener("fullscreenchange", once);
    tryLock();
  }, { once: true });

  // Show rotate overlay if still portrait (after a tick so FS settles)
  setTimeout(()=>{
    const isPortrait = window.innerHeight > window.innerWidth;
    const isLocked = screen.orientation && screen.orientation.type && screen.orientation.type.startsWith("landscape");
    if (isPortrait && !isLocked) {
      document.getElementById("rotate-overlay").classList.remove("hidden");
    }
  }, 300);
}

document.getElementById("rotate-ok").addEventListener("click",()=>{
  document.getElementById("rotate-overlay").classList.add("hidden");
});

// Click handlers for all [data-go] — plus fullscreen if data-fs
document.querySelectorAll("[data-go]").forEach(b=>{
  b.addEventListener("click",()=>{
    if (b.dataset.fs === "1") requestFSAndRotate();
    show(b.dataset.go);
  });
});

// Home Exit
document.getElementById("home-exit-btn").addEventListener("click", ()=>{
  window.close();
  setTimeout(()=>{
    try{ window.open("about:blank","_self"); window.close(); }catch(_){}
    alert("You can now close this tab.");
  }, 80);
});

// Pause menu
document.getElementById("resume-btn").addEventListener("click",()=>{
  document.getElementById("pause-menu").classList.add("hidden");
  engine.setPaused(false);
});
document.getElementById("pause-btn").addEventListener("click",()=>{
  document.getElementById("pause-menu").classList.remove("hidden");
  engine.setPaused(true);
});
document.getElementById("leave-btn").addEventListener("click",async()=>{
  engine.setDriving(false);
  const s=engine.getCarState();
  if(currentMapId)await savePos(currentMapId,{x:s.x,z:s.z,heading:s.heading});
  document.getElementById("pause-menu").classList.add("hidden");
  show("album");
});

// Garage rendering with 3D
function refreshGarage(){
  const list=document.getElementById("garage-list");
  list.innerHTML="";
  for(const id of Object.keys(CAR_CATALOG)){
    const c=CAR_CATALOG[id];
    const card=document.createElement("div");
    card.className="car-card"+(id===currentCar?" sel":"");
    card.innerHTML=`<i class="fa-solid ${c.icon}"></i><div>${c.name}</div>`;
    card.addEventListener("click",async ()=>{
      currentCar=id;
      await setMeta("currentCar",id);
      refreshGarage();
    });
    list.appendChild(card);
  }
  const active=CAR_CATALOG[currentCar]||CAR_CATALOG.default;
  document.getElementById("garage-car-name").textContent=active.name;
  const stats=getCarStats(currentCar,upgrades[currentCar]||{});
  const chips=document.getElementById("garage-car-specs");
  chips.innerHTML=`
    <span class="spec-chip">Top ${stats.topSpeed} m/s</span>
    <span class="spec-chip">Accel ${stats.accel}</span>
    <span class="spec-chip">Grip ${stats.grip}</span>
    <span class="spec-chip">Turn ${stats.turnRate}</span>
    <span class="spec-chip">Spring ${stats.spring.toFixed(2)}</span>
    <span class="spec-chip">Susp ${stats.suspension.toFixed(2)}</span>
    <span class="spec-chip">Nitro ${stats.nitro.toFixed(2)}</span>
  `;
  document.getElementById("coin-count").textContent=coins;

  // Mount 3D after layout is visible
  setTimeout(()=>{
    const canvas=document.getElementById("garage-canvas");
    if(!canvas)return;
    mountGarage(canvas, active, {gfx:"high"});
    garageMounted=true;
  }, 30);
}

// Upgrades
const upgradePanel=document.getElementById("upgrade-panel");
document.getElementById("garage-upgrade-btn").addEventListener("click",()=>{
  renderUpgradePanel();
  upgradePanel.classList.remove("hidden");
});
document.getElementById("upgrade-close").addEventListener("click",()=>upgradePanel.classList.add("hidden"));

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
    row.innerHTML=`
      <div class="upgrade-row-top">
        <span>${def.label}</span>
        <span>${curVal.toFixed(2)} ${def.unit} · Lv ${lvl}/${maxLvl}</span>
      </div>
      <div class="upgrade-bar"><div class="upgrade-fill" style="width:${pct}%"></div></div>
      <div class="upgrade-actions">
        <button class="primary" data-up="${def.key}" ${lvl>=maxLvl||coins<nextCost?"disabled":""}>
          ${lvl>=maxLvl?"MAX":`Upgrade (${nextCost} <i class="fa-solid fa-coins"></i>)`}
        </button>
      </div>
    `;
    list.appendChild(row);
  }
  list.querySelectorAll("[data-up]").forEach(btn=>{
    btn.addEventListener("click",async ()=>{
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

// Album
async function refreshAlbum(){
  const grid=document.getElementById("album-grid"),maps=await listMaps();
  grid.innerHTML="";
  if(maps.length===0){grid.innerHTML='<p style="color:#93a4bd;font-size:13px">No maps yet. Click New Map.</p>';return;}
  maps.forEach(m=>{
    const d=document.createElement("div");d.className="album-card";
    d.innerHTML=`<strong>${m.name||"Untitled"}</strong><small>${m.mode} · ${m.env}</small><small>${new Date(m.created).toLocaleDateString()}</small>`;
    d.addEventListener("click",()=>startGame(m.id));
    grid.appendChild(d);
  });
}
document.getElementById("album-kebab").addEventListener("click",()=>document.getElementById("album-kebab-menu").classList.toggle("hidden"));
document.getElementById("export-json").addEventListener("click",async()=>{
  const data=await exportAll();
  const blob=new Blob([data],{type:"application/json"});
  const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="car-sim-album.json";a.click();
  document.getElementById("album-kebab-menu").classList.add("hidden");
});
document.getElementById("import-json").addEventListener("click",()=>document.getElementById("import-file").click());
document.getElementById("import-file").addEventListener("change",async(e)=>{
  const f=e.target.files[0];if(!f)return;
  try{const n=await importAll(await f.text());alert(`Imported ${n} map(s)`);refreshAlbum();}catch(err){alert("Import failed: "+err.message);}
  document.getElementById("album-kebab-menu").classList.add("hidden");
});

// New Map
let newMapPick={start:null,end:null,mode:"manual"};
function setupNewMap(){
  resetPick();newMapPick={start:null,end:null,mode:"manual"};
  const modeSel=document.getElementById("map-mode");
  initMap("map",modeSel.value,p=>{newMapPick=p;});
  modeSel.onchange=()=>initMap("map",modeSel.value,p=>{newMapPick=p;});
}
document.getElementById("save-play").addEventListener("click",async()=>{
  const mode=document.getElementById("map-mode").value;
  const env=document.getElementById("env-mode").value;
  const gfx=document.getElementById("gfx-mode").value;
  const brightness=parseFloat(document.getElementById("brightness").value);
  const pick=getPick();
  if(!pick.start){alert("Pick a start point on the map");return;}
  const id="map_"+Date.now();
  const entry={id,name:`Map ${new Date().toLocaleTimeString()}`,mode,env,gfx,brightness,start:[pick.start.lat,pick.start.lng],end:pick.end?[pick.end.lat,pick.end.lng]:null,created:Date.now()};
  await saveMap(entry);
  startGame(id);
});

async function startGame(id){
  const maps=await listMaps(),m=maps.find(x=>x.id===id);if(!m)return;
  currentMapId=id;show("game");
  const canvas=document.getElementById("game-canvas");
  const saved=await getPos(id);
  const start=m.start;
  const specs=getCarStats(currentCar,upgrades[currentCar]||{});
  const opts={gfx:m.gfx,envMode:m.env,brightness:m.brightness,originLat:start[0],originLng:start[1],specs,saveCb:(pos)=>savePos(id,pos)};
  if(saved){opts.startX=saved.x;opts.startZ=saved.z;opts.startHeading=saved.heading||0;}
  engine.initEngine(canvas,opts);
  engine.setDriving(true);
  setupDriveControls();
  // Fullscreen + rotate if still not done
  if (!document.fullscreenElement) requestFSAndRotate();
}

// Drive controls
let controlsBound=false,wheelAngle=0,dragging=false,lastPointerAngle=0;
function setupDriveControls(){
  if(controlsBound)return;controlsBound=true;
  const wheelEl=document.getElementById("steering-wheel");
  const getAng=(el,x,y)=>{const r=el.getBoundingClientRect();return Math.atan2(y-(r.top+r.height/2),x-(r.left+r.width/2))*180/Math.PI;};
  wheelEl.addEventListener("pointerdown",e=>{e.preventDefault();dragging=true;wheelEl.setPointerCapture(e.pointerId);lastPointerAngle=getAng(wheelEl,e.clientX,e.clientY);});
  wheelEl.addEventListener("pointermove",e=>{if(!dragging)return;const a=getAng(wheelEl,e.clientX,e.clientY);let d=a-lastPointerAngle;if(d>180)d-=360;if(d<-180)d+=360;lastPointerAngle=a;wheelAngle=Math.max(-135,Math.min(135,wheelAngle+d));wheelEl.style.transform=`rotate(${wheelAngle}deg)`;engine.setSteer(wheelAngle);});
  const rel=()=>{dragging=false;};
  wheelEl.addEventListener("pointerup",rel);wheelEl.addEventListener("pointercancel",rel);
  const gasBtn=document.getElementById("gas-btn"),brakeBtn=document.getElementById("brake-btn");
  gasBtn.addEventListener("pointerdown",e=>{e.preventDefault();engine.setGas(true);gasBtn.classList.add("active");});
  gasBtn.addEventListener("pointerup",()=>{engine.setGas(false);gasBtn.classList.remove("active");});
  gasBtn.addEventListener("pointercancel",()=>{engine.setGas(false);gasBtn.classList.remove("active");});
  brakeBtn.addEventListener("pointerdown",e=>{e.preventDefault();engine.setBrake(true);brakeBtn.classList.add("active");});
  brakeBtn.addEventListener("pointerup",()=>{engine.setBrake(false);brakeBtn.classList.remove("active");});
  brakeBtn.addEventListener("pointercancel",()=>{engine.setBrake(false);brakeBtn.classList.remove("active");});
  setInterval(()=>{if(!dragging){const rs=240;if(Math.abs(wheelAngle)<rs*.03)wheelAngle=0;else wheelAngle-=Math.sign(wheelAngle)*rs*.03;wheelEl.style.transform=`rotate(${wheelAngle}deg)`;engine.setSteer(wheelAngle);}},30);
}

window.addEventListener("resize",()=>engine.resize());
loadMeta().then(()=>show("menu"));

// --- 7-feature wiring ---
let currentViewMode = 0;
let gameCoins = 0;

document.getElementById("view-btn").addEventListener("click", () => {
  currentViewMode = engine.toggleView();
  const icon = document.querySelector("#view-btn i");
  if (icon) {
    icon.className = currentViewMode === 0 ? "fa-solid fa-eye"
                  : currentViewMode === 1 ? "fa-solid fa-car"
                  : "fa-solid fa-satellite-dish";
  }
});

// Nitro button hold
const nitroBtn = document.getElementById("nitro-btn");
const nitroDown = (e) => { e.preventDefault(); engine.setNitro(true); nitroBtn.classList.add("active"); };
const nitroUp = () => { engine.setNitro(false); nitroBtn.classList.remove("active"); };
nitroBtn.addEventListener("pointerdown", nitroDown);
nitroBtn.addEventListener("pointerup", nitroUp);
nitroBtn.addEventListener("pointercancel", nitroUp);
nitroBtn.addEventListener("pointerleave", nitroUp);
window.addEventListener("keydown", (e) => { if (e.code === "ShiftLeft" || e.code === "ShiftRight") engine.setNitro(true); });
window.addEventListener("keyup", (e) => { if (e.code === "ShiftLeft" || e.code === "ShiftRight") engine.setNitro(false); });

// Expose HUD updaters via global hooks so engine can call them
window.__updateCoins = (n) => {
  gameCoins = n;
  const el = document.getElementById("coin-game-count");
  if (el) el.textContent = n;
};
window.__updateNitro = (v) => {
  const el = document.getElementById("nitro-fill");
  if (el) el.style.width = `${Math.round(v * 100)}%`;
};

// Pause → Change Car picker
const carPicker = document.getElementById("car-picker");
document.getElementById("change-car-btn").addEventListener("click", () => {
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
      // Swap specs live — re-init engine at same position
      const st = engine.getCarState();
      const specs = getCarStats(currentCar, upgrades[currentCar] || {});
      const maps = await listMaps();
      const m = maps.find(x => x.id === currentMapId);
      if (m) {
        engine.initEngine(document.getElementById("game-canvas"), {
          gfx: m.gfx, envMode: m.env, brightness: m.brightness,
          originLat: m.start[0], originLng: m.start[1],
          specs, saveCb: (pos) => savePos(currentMapId, pos),
          startX: st.x, startZ: st.z, startHeading: st.heading,
          viewMode: currentViewMode, timeOfDay: parseFloat(document.getElementById("time-of-day")?.value || 0.5),
          onCoin: window.__updateCoins, onNitro: window.__updateNitro
        });
        engine.setDriving(true);
      }
    });
    list.appendChild(btn);
  }
  document.getElementById("pause-menu").classList.add("hidden");
  carPicker.classList.remove("hidden");
});
document.getElementById("car-picker-close").addEventListener("click", () => {
  carPicker.classList.add("hidden");
  document.getElementById("pause-menu").classList.remove("hidden");
});

// On Leave: persist coins earned in-game to wallet
const origLeaveHandler = document.getElementById("leave-btn").onclick;
document.getElementById("leave-btn").addEventListener("click", async () => {
  if (gameCoins > 0) {
    coins += gameCoins;
    await setMeta("coins", coins);
    const el = document.getElementById("coin-count");
    if (el) el.textContent = coins;
    gameCoins = 0;
    window.__updateCoins(0);
  }
});
