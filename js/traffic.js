import * as THREE from "three";
export function createTraffic(scene,gfx){
  const cars=[];
  if(gfx==="low")return {update(){}};
  const count=gfx==="veryhigh"?22:gfx==="high"?12:6;
  const cols=[0x38bdf8,0xef4444,0xf59e0b,0x22c55e,0xffffff];
  for(let i=0;i<count;i++){
    const mat=new THREE.MeshStandardMaterial({color:cols[i%cols.length],metalness:.6,roughness:.3});
    const c=new THREE.Mesh(new THREE.BoxGeometry(2,1.2,4),mat);
    c.position.set((Math.random()-.5)*200,.6,(Math.random()-.5)*200);
    c.castShadow=gfx==="veryhigh";
    const hl=new THREE.PointLight(0xfff2cc, 0.6, 10, 2);
    hl.position.set(0,0.6,2); c.add(hl);
    c.userData={speed:6+Math.random()*10,dir:Math.random()*Math.PI*2,hl};
    scene.add(c);cars.push(c);
  }
  return {update(dt,px,pz){
    for(const c of cars){
      const dx=c.position.x-px, dz=c.position.z-pz, dist=Math.hypot(dx,dz);
      const slow=dist<20?0.3:1;
      c.position.x+=Math.cos(c.userData.dir)*c.userData.speed*slow*dt;
      c.position.z+=Math.sin(c.userData.dir)*c.userData.speed*slow*dt;
      if(Math.hypot(c.position.x-px,c.position.z-pz)>280)c.position.set(px+(Math.random()-.5)*180,.6,pz+(Math.random()-.5)*180);
      c.rotation.y=-c.userData.dir+Math.PI/2;
    }
  }};
}
