import * as THREE from "three";
const CHUNK=120, RADIUS=3, UNLOAD=6;
const cache=new Map(), groups=new Map();
export function createTerrain(scene, originLat, originLng, envMode, gfx){
  const R=6378137;
  const toXZ=(lat,lng)=>{
    const dLat=(lat-originLat)*Math.PI/180, dLng=(lng-originLng)*Math.PI/180;
    return {x:dLng*R*Math.cos(originLat*Math.PI/180), z:-dLat*R};
  };
  const toLatLng=(x,z)=>{
    const lat=originLat-(z/R)*180/Math.PI;
    const lng=originLng+(x/(R*Math.cos(originLat*Math.PI/180)))*180/Math.PI;
    return [lat,lng];
  };
  const roadCache=new Map();
  async function fetchRoads(lat,lng){
    const key=`${Math.round(lat*1000)}:${Math.round(lng*1000)}`;
    if(roadCache.has(key))return roadCache.get(key);
    const d=0.008;
    const q=`[out:json][timeout:8];way["highway"](${lat-d},${lng-d},${lat+d},${lng+d});out geom;`;
    try{
      const r=await fetch("https://overpass-api.de/api/interpreter",{method:"POST",body:q});
      const j=await r.json();
      roadCache.set(key,j); return j;
    }catch(_){return null;}
  }
  function buildChunkMesh(cx,cz,roads){
    const g=new THREE.Group();
    g.position.set(cx*CHUNK,0,cz*CHUNK);
    const groundMat=new THREE.MeshStandardMaterial({color:envMode==="jungle"?0x1a2e1a:0x151921,roughness:1});
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(CHUNK,CHUNK),groundMat);
    ground.rotation.x=-Math.PI/2;ground.receiveShadow=gfx!=="low";g.add(ground);
    if(roads&&roads.elements){
      for(const el of roads.elements){
        if(el.type!=="way"||!el.geometry)continue;
        const hw=el.tags?.highway||"residential";
        const width=hw==="motorway"?14:hw==="trunk"?12:hw==="primary"?10:hw==="secondary"?8:6;
        const pts=el.geometry.map(p=>toXZ(p.lat,p.lon));
        for(let i=0;i<pts.length-1;i++){
          const a=pts[i],b=pts[i+1];
          const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
          if(len<0.5)continue;
          const midX=(a.x+b.x)/2-cx*CHUNK, midZ=(a.z+b.z)/2-cz*CHUNK;
          const road=new THREE.Mesh(new THREE.PlaneGeometry(width,len),new THREE.MeshStandardMaterial({color:0x262b36,roughness:.85,metalness:gfx==="veryhigh"?.3:.1}));
          road.rotation.x=-Math.PI/2;road.position.set(midX,.02,midZ);
          road.rotation.z=-Math.atan2(dx,dz);g.add(road);
        }
      }
    }
    if(envMode==="jungle"){
      const trunkMat=new THREE.MeshStandardMaterial({color:0x5D3C25,roughness:.9});
      const leafMat=new THREE.MeshStandardMaterial({color:0x2e7d32,roughness:.8});
      const n=gfx==="low"?3:gfx==="medium"?6:gfx==="high"?10:14;
      for(let i=0;i<n;i++){
        const t=new THREE.Mesh(new THREE.CylinderGeometry(.3,.4,3,6),trunkMat);
        t.position.set((Math.random()-.5)*(CHUNK-20),1.5,(Math.random()-.5)*(CHUNK-20));g.add(t);
        const l=new THREE.Mesh(new THREE.SphereGeometry(2,8,6),leafMat);
        l.position.copy(t.position);l.position.y=4.5;g.add(l);
      }
    } else {
      const mats=[0x9ca3af,0x6b7280,0x4b5563,0xd1d5db].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.9,metalness:gfx==="veryhigh"?.2:0}));
      const n=gfx==="low"?4:gfx==="medium"?7:gfx==="high"?11:15;
      for(let i=0;i<n;i++){
        const h=8+Math.random()*40;
        const b=new THREE.Mesh(new THREE.BoxGeometry(6+Math.random()*10,h,6+Math.random()*10),mats[i%mats.length]);
        b.position.set((Math.random()-.5)*(CHUNK-20),h/2,(Math.random()-.5)*(CHUNK-20));
        b.castShadow=gfx==="veryhigh";b.receiveShadow=gfx==="veryhigh";g.add(b);
      }
    }
    return g;
  }
  async function loadChunk(cx,cz){
    const key=`${cx}:${cz}`;
    if(groups.has(key))return;
    const [lat,lng]=toLatLng(cx*CHUNK,cz*CHUNK);
    const roads=await fetchRoads(lat,lng);
    if(groups.has(key))return;
    const g=buildChunkMesh(cx,cz,roads);
    scene.add(g);groups.set(key,g);
    cache.set(key,{cx,cz});
  }
  function evict(px,pz,camera){
    const frustum=new THREE.Frustum();
    const mat=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(mat);
    for(const [key,g] of groups){
      const [cx,cz]=key.split(":").map(Number);
      const wx=cx*CHUNK+CHUNK/2, wz=cz*CHUNK+CHUNK/2;
      const dist=Math.hypot(wx-px,wz-pz);
      const box=new THREE.Box3().setFromObject(g);
      const inFrustum=frustum.intersectsBox(box);
      if(dist>CHUNK*UNLOAD && !inFrustum){
        scene.remove(g);
        g.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material)o.material.dispose();});
        groups.delete(key);
      }
    }
  }
  let lastCx=null,lastCz=null;
  function update(px,pz,camera){
    const cx=Math.floor(px/CHUNK), cz=Math.floor(pz/CHUNK);
    if(cx!==lastCx||cz!==lastCz){
      lastCx=cx;lastCz=cz;
      for(let dx=-RADIUS;dx<=RADIUS;dx++)for(let dz=-RADIUS;dz<=RADIUS;dz++)loadChunk(cx+dx,cz+dz);
    }
    if(camera)evict(px,pz,camera);
  }
  return {toXZ,toLatLng,update};
}
