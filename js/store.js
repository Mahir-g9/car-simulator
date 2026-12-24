const DB_NAME="car-sim",DB_VER=2,STORE="album",POS_STORE="positions";
function hasIDB(){return "indexedDB" in window;}
function openDB(){
  return new Promise((res,rej)=>{
    if(!hasIDB())return res(null);
    const rq=indexedDB.open(DB_NAME,DB_VER);
    rq.onupgradeneeded=()=>{const db=rq.result;if(!db.objectStoreNames.contains(STORE))db.createObjectStore(STORE,{keyPath:"id"});if(!db.objectStoreNames.contains(POS_STORE))db.createObjectStore(POS_STORE,{keyPath:"id"});};
    rq.onsuccess=()=>res(rq.result);rq.onerror=()=>rej(rq.error);
  });
}
export async function listMaps(){
  const db=await openDB();
  if(!db)return JSON.parse(localStorage.getItem("car-sim-album")||"[]");
  return new Promise(res=>{const tx=db.transaction(STORE,"readonly").objectStore(STORE).getAll();tx.onsuccess=()=>res(tx.result||[]);tx.onerror=()=>res([]);});
}
export async function saveMap(entry){
  const db=await openDB();
  if(!db){const a=JSON.parse(localStorage.getItem("car-sim-album")||"[]").filter(x=>x.id!==entry.id);a.push(entry);localStorage.setItem("car-sim-album",JSON.stringify(a));return entry;}
  return new Promise(res=>{const tx=db.transaction(STORE,"readwrite");tx.objectStore(STORE).put(entry);tx.oncomplete=()=>res(entry);});
}
export async function savePos(id,pos){
  const db=await openDB();
  if(!db){const p=JSON.parse(localStorage.getItem("car-sim-pos")||"{}");p[id]=pos;localStorage.setItem("car-sim-pos",JSON.stringify(p));return;}
  return new Promise(res=>{const tx=db.transaction(POS_STORE,"readwrite");tx.objectStore(POS_STORE).put({id,...pos});tx.oncomplete=()=>res();});
}
export async function getPos(id){
  const db=await openDB();
  if(!db){const p=JSON.parse(localStorage.getItem("car-sim-pos")||"{}");return p[id]||null;}
  return new Promise(res=>{const tx=db.transaction(POS_STORE,"readonly").objectStore(POS_STORE).get(id);tx.onsuccess=()=>res(tx.result||null);tx.onerror=()=>res(null);});
}
export async function deleteMap(id){
  const db=await openDB();
  if(!db){const a=JSON.parse(localStorage.getItem("car-sim-album")||"[]").filter(x=>x.id!==id);localStorage.setItem("car-sim-album",JSON.stringify(a));return;}
  return new Promise(res=>{const tx=db.transaction([STORE,POS_STORE],"readwrite");tx.objectStore(STORE).delete(id);tx.objectStore(POS_STORE).delete(id);tx.oncomplete=()=>res();});
}
export async function exportAll(){const maps=await listMaps();return JSON.stringify(maps,null,2);}
export async function importAll(json){
  const arr=JSON.parse(json);if(!Array.isArray(arr))throw new Error("Invalid JSON");
  for(const e of arr)await saveMap(e);return arr.length;
}
