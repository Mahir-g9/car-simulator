import {initMap,getPick,resetPick} from "./maps.js";
import {listMaps,saveMap,savePos,getPos,exportAll,importAll} from "./store.js";
import * as engine from "./engine.js";
const screens=[...document.querySelectorAll(".screen")];
let currentCar="default",currentMapId=null;
function show(name){
  screens.forEach(s=>s.classList.remove("active"));
  document.getElementById(`${name}-screen`).classList.add("active");
  if(name==="album")refreshAlbum();
  if(name==="new-map")setupNewMap();
  if(name==="garage")refreshGarage();
}
document.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",()=>show(b.dataset.go)));
document.getElementById("resume-btn").addEventListener("click",()=>{document.getElementById("pause-menu").classList.add("hidden");engine.setPaused(false);});
document.getElementById("pause-btn").addEventListener("click",()=>{document.getElementById("pause-menu").classList.remove("hidden");engine.setPaused(true);});
document.getElementById("leave-btn").addEventListener("click",async()=>{
  engine.setDriving(false);
  const s=engine.getCarState();
  if(currentMapId)await savePos(currentMapId,{x:s.x,z:s.z,heading:s.heading});
  document.getElementById("pause-menu").classList.add("hidden");
  show("album");
});
function refreshGarage(){
  const list=document.getElementById("garage-list");
  list.innerHTML=`<div class="car-card ${currentCar==="default"?"sel":""}" data-car="default"><i class="fa-solid fa-car"></i><div>Default</div></div>`;
  list.querySelectorAll(".car-card").forEach(c=>c.addEventListener("click",()=>{currentCar=c.dataset.car;refreshGarage();}));
}
async function refreshAlbum(){
  const grid=document.getElementById("album-grid"),maps=await listMaps();
  grid.innerHTML="";
  if(maps.length===0){grid.innerHTML='<p style="color:#93a4bd;font-size:13px">No maps yet. Click New Map.</p>';return;}
  maps.forEach(m=>{
    const d=document.createElement("div");d.className="album-card";
    d.innerHTML=`<strong>${m.name||"Untitled"}</strong><small>${m.mode} · ${m.env}</small><small>${new Date(m.created).toLocaleDateString()}</small>`;
    d.addEventListener("click",()=>startGame(m.id));grid.appendChild(d);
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
  await saveMap(entry);startGame(id);
});
async function startGame(id){
  const maps=await listMaps(),m=maps.find(x=>x.id===id);if(!m)return;
  currentMapId=id;show("game");
  const canvas=document.getElementById("game-canvas");
  const saved=await getPos(id);
  const start=m.start;
  const R=6378137,originLat=start[0],originLng=start[1];
  const opts={gfx:m.gfx,envMode:m.env,brightness:m.brightness,originLat,originLng,saveCb:(pos)=>savePos(id,pos)};
  if(saved){
    const dLat=(start[0]-originLat)*Math.PI/180;
    opts.startX=saved.x;opts.startZ=saved.z;opts.startHeading=saved.heading||0;
  }
  engine.initEngine(canvas,opts);
  engine.setDriving(true);
  setupDriveControls();
  try{await document.documentElement.requestFullscreen();}catch(_){}
  if(innerHeight>innerWidth)alert("Rotate your phone to landscape for best view");
}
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
show("menu");
