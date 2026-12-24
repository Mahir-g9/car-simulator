import * as THREE from "three";
export function createTraffic(scene, gfx){
  const cars=[];
  if(gfx==="low") return {update(){}};
  const count=gfx==="veryhigh"?18:gfx==="high"?10:5;
  const mat=new THREE.MeshStandardMaterial({color:0x38bdf8,metalness:.5,roughness:.4});
  for(let i=0;i<count;i++){
    const c=new THREE.Mesh(new THREE.BoxGeometry(2,1.2,4),mat);
    c.position.set((Math.random()-.5)*160, .6, (Math.random()-.5)*160);
    c.userData={speed:6+Math.random()*8,dir:Math.random()*Math.PI*2};
    scene.add(c);cars.push(c);
  }
  return {update(dt,px,pz){
    for(const c of cars){
      c.position.x+=Math.cos(c.userData.dir)*c.userData.speed*dt;
      c.position.z+=Math.sin(c.userData.dir)*c.userData.speed*dt;
      if(Math.hypot(c.position.x-px,c.position.z-pz)>250){c.position.set(px+(Math.random()-.5)*160,.6,pz+(Math.random()-.5)*160);}
      c.rotation.y=-c.userData.dir+Math.PI/2;
    }
  }};
}
