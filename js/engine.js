import * as THREE from "three";
import {createTerrain} from "./terrain.js";
import {createTraffic} from "./traffic.js";
let renderer,scene,camera,carRig,terrain,traffic,sun,hemi;
let carState={x:0,y:1.35,z:0,heading:0,vx:0,vz:0,speed:0,lateral:0};
let isDriving=false,paused=false,gasHeld=false,brakeHeld=false,steer=0;
let lastT=0, gfx="low", brightness=1, timeOfDay=0.3;
export function initEngine(canvas, options){
  gfx=options.gfx; brightness=options.brightness||1;
  renderer=new THREE.WebGLRenderer({canvas,antialias:gfx!=="low"});
  renderer.setSize(innerWidth,innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, gfx==="low"?1:2));
  renderer.toneMapping=gfx==="veryhigh"?THREE.ACESFilmicToneMapping:THREE.NoToneMapping;
  scene=new THREE.Scene();
  scene.fog=new THREE.FogExp2(0x0d121a, gfx==="low"?0.008:0.004);
  camera=new THREE.PerspectiveCamera(72,innerWidth/innerHeight,0.1,800);
  carRig=new THREE.Group();carRig.add(camera);scene.add(carRig);
  const hood=new THREE.Mesh(new THREE.BoxGeometry(1.5,.25,1.4),new THREE.MeshStandardMaterial({color:0x1e293b,metalness:.4,roughness:.3}));
  hood.position.set(0,-.55,-1.35);carRig.add(hood);
  hemi=new THREE.HemisphereLight(0xdbeafe,0x1e293b,1.1*brightness);scene.add(hemi);
  sun=new THREE.DirectionalLight(0xffffff,.9*brightness);sun.position.set(30,60,20);scene.add(sun);
  terrain=createTerrain(scene, options.originLat, options.originLng, options.envMode, gfx);
  traffic=createTraffic(scene, gfx);
  if(options.startX!==undefined){carState.x=options.startX;carState.z=options.startZ;carState.heading=options.startHeading||0;}
  return {renderer,scene,camera};
}
export function setDriving(v){isDriving=v;if(v){lastT=performance.now();requestAnimationFrame(loop);}}
export function setPaused(v){paused=v;if(!v)lastT=performance.now();}
export function setGas(v){gasHeld=v;} export function setBrake(v){brakeHeld=v;} export function setSteer(v){steer=v;}
export function setBrightness(v){brightness=v;hemi.intensity=1.1*v;sun.intensity=.9*v;}
function loop(now){
  if(!isDriving)return;
  const dt=Math.min(.05,(now-lastT)/1000);lastT=now;
  if(!paused){
    const throttle=gasHeld?1:0, braking=brakeHeld?1:0, steerNorm=steer/135;
    const fwdX=-Math.sin(carState.heading), fwdZ=-Math.cos(carState.heading);
    const rightX=Math.cos(carState.heading), rightZ=-Math.sin(carState.heading);
    let fwd=carState.vx*fwdX+carState.vz*fwdZ;
    let lat=carState.vx*rightX+carState.vz*rightZ;
    if(throttle>0)fwd+=28*dt;
    if(braking>0)fwd-= (fwd>.5?38:14)*dt;
    if(!throttle&&!braking)fwd*=Math.pow(.45,dt);
    fwd=Math.max(-10,Math.min(42,fwd));
    const sf=Math.min(1,Math.abs(fwd)/7);
    const drift=Math.abs(lat)>3.2 || (braking>0&&Math.abs(fwd)>9&&Math.abs(steerNorm)>.35);
    const turnRate=-(drift?2.65:2.15)*steerNorm*sf*(fwd>=-.2?1:-1);
    carState.heading+=turnRate*dt;
    lat*=Math.exp(-(drift?2.4:7.5)*dt);
    const nfx=-Math.sin(carState.heading), nfz=-Math.cos(carState.heading);
    const nrx=Math.cos(carState.heading), nrz=-Math.sin(carState.heading);
    carState.vx=nfx*fwd+nrx*lat;carState.vz=nfz*fwd+nrz*lat;
    carState.x+=carState.vx*dt;carState.z+=carState.vz*dt;
    carState.speed=Math.hypot(carState.vx,carState.vz);carState.lateral=lat;
    carRig.position.set(carState.x,carState.y,carState.z);carRig.rotation.y=carState.heading;
    camera.rotation.z=-lat*.012;
    camera.fov=72+Math.min(12,carState.speed*.25);camera.updateProjectionMatrix();
    terrain.update(carState.x,carState.z);
    traffic.update(dt,carState.x,carState.z);
    const kmh=Math.round(carState.speed*3.6);
    const el=document.getElementById("speed-readout"); if(el)el.textContent=`${kmh} km/h`;
  }
  renderer.render(scene,camera);
  requestAnimationFrame(loop);
}
export function resize(){if(!renderer)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}
export function getCarState(){return carState;}
