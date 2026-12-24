import * as THREE from "three";
const CHUNK_SIZE=120;
const chunkCache=new Map();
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
  const generated=new Set();
  const builders={
    jungle(group,seed){
      const trunkMat=new THREE.MeshStandardMaterial({color:0x5D3C25,roughness:.9});
      const leafMat=new THREE.MeshStandardMaterial({color:0x2e7d32,roughness:.8});
      const mtnMat=new THREE.MeshStandardMaterial({color:0x4b5563,roughness:1});
      for(let i=0;i<8;i++){
        const t=new THREE.Mesh(new THREE.CylinderGeometry(.3,.4,3,6),trunkMat);
        t.position.set((Math.random()-.5)*80,1.5,(Math.random()-.5)*80);group.add(t);
        const l=new THREE.Mesh(new THREE.SphereGeometry(2,8,6),leafMat);
        l.position.copy(t.position);l.position.y=4.5;group.add(l);
      }
      if(gfx!=="low"){
        const m=new THREE.Mesh(new THREE.ConeGeometry(60,25,12),mtnMat);
        m.position.set((Math.random()-.5)*200,-12,(Math.random()-.5)*200);group.add(m);
      }
    },
    buildings(group,seed){
      const mats=[0x9ca3af,0x6b7280,0x4b5563,0xd1d5db].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:.9}));
      for(let i=0;i<10;i++){
        const h=8+Math.random()*30;
        const b=new THREE.Mesh(new THREE.BoxGeometry(6+Math.random()*8,h,6+Math.random()*8),mats[i%mats.length]);
        b.position.set((Math.random()-.5)*80,h/2,(Math.random()-.5)*80);group.add(b);
      }
    }
  };
  function buildChunk(cx,cz){
    const key=`${cx}:${cz}`;
    if(generated.has(key))return;
    generated.add(key);
    const g=new THREE.Group();
    g.position.set(cx*CHUNK_SIZE,0,cz*CHUNK_SIZE);
    builders[envMode](g, cx*31+cz*17);
    // road strip
    const road=new THREE.Mesh(new THREE.PlaneGeometry(10,CHUNK_SIZE),new THREE.MeshStandardMaterial({color:0x262b36,roughness:.9}));
    road.rotation.x=-Math.PI/2;road.position.y=.01;g.add(road);
    scene.add(g);
  }
  function update(px,pz){
    const cx=Math.floor(px/CHUNK_SIZE), cz=Math.floor(pz/CHUNK_SIZE);
    for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)buildChunk(cx+dx,cz+dz);
  }
  return {toXZ,toLatLng,update};
}
