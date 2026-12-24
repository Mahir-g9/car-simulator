import * as THREE from "three";
import {RoomEnvironment} from "three/addons/environments/RoomEnvironment.js";
import {EffectComposer} from "three/addons/postprocessing/EffectComposer.js";
import {RenderPass} from "three/addons/postprocessing/RenderPass.js";
import {UnrealBloomPass} from "three/addons/postprocessing/UnrealBloomPass.js";
import {createTerrain} from "./terrain.js";
import {createTraffic} from "./traffic.js";
let renderer,scene,camera,carRig,terrain,traffic,sun,hemi,composer,pmrem,envTex,bloom;
let carState={x:0,y:1.35,z:0,heading:0,vx:0,vz:0,speed:0,lateral:0,vy:0,springY:0,springV:0};
let isDriving=false,paused=false,gasHeld=false,brakeHeld=false,steer=0;
let lastT=0,gfx="low",brightness=1,saveCb=null,saveTimer=0;
let carSpecs={topSpeed:42,accel:28,grip:7.5,driftGrip:2.4,turnRate:2.15,driftTurn:2.65,spring:1.0,suspension:1.0,nitro:1.0};
export function initEngine(canvas,opts){
  gfx=opts.gfx;brightness=opts.brightness||1;saveCb=opts.saveCb||null;
  if(opts.specs)carSpecs={...carSpecs,...opts.specs};
  renderer=new THREE.WebGLRenderer({canvas,antialias:gfx!=="low",powerPreference:"high-performance"});
  renderer.setSize(innerWidth,innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio,gfx==="low"?1:gfx==="medium"?1.5:2));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=gfx==="veryhigh"?THREE.ACESFilmicToneMapping:THREE.ReinhardToneMapping;
  renderer.toneMappingExposure=1.0*brightness;
  renderer.shadowMap.enabled=gfx==="veryhigh";
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  scene=new THREE.Scene();
  scene.fog=new THREE.FogExp2(0x0d121a,gfx==="low"?0.008:0.004);
  camera=new THREE.PerspectiveCamera(72,innerWidth/innerHeight,0.1,1000);
  carRig=new THREE.Group();carRig.add(camera);scene.add(carRig);
  const hood=new THREE.Mesh(new THREE.BoxGeometry(1.5,.25,1.4),new THREE.MeshStandardMaterial({color:0x1e293b,metalness:.6,roughness:.3}));
  hood.position.set(0,-.55,-1.35);carRig.add(hood);
  if(gfx==="veryhigh"||gfx==="high"){
    pmrem=new THREE.PMREMGenerator(renderer);
    envTex=pmrem.fromScene(new RoomEnvironment(),0.04).texture;
    scene.environment=envTex;
  }
  hemi=new THREE.HemisphereLight(0xdbeafe,0x1e293b,1.1*brightness);scene.add(hemi);
  sun=new THREE.DirectionalLight(0xffffff,gfx==="veryhigh"?2.5:1.5);
  sun.position.set(30,60,20);
  if(gfx==="veryhigh"){
    sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);
    sun.shadow.camera.near=1;sun.shadow.camera.far=300;sun.shadow.camera.left=-80;sun.shadow.camera.right=80;sun.shadow.camera.top=80;sun.shadow.camera.bottom=-80;
  }
  scene.add(sun);
  terrain=createTerrain(scene,opts.originLat,opts.originLng,opts.envMode,gfx);
  traffic=createTraffic(scene,gfx);
  if(opts.startX!==undefined){carState.x=opts.startX;carState.z=opts.startZ;carState.heading=opts.startHeading||0;}
  if(gfx==="veryhigh"){
    composer=new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene,camera));
    bloom=new UnrealBloomPass(new THREE.Vector2(innerWidth,innerHeight),0.6,0.4,0.85);
    composer.addPass(bloom);
  }
  return {renderer,scene,camera};
}
export function setDriving(v){isDriving=v;if(v){lastT=performance.now();requestAnimationFrame(loop);}}
export function setPaused(v){paused=v;if(!v)lastT=performance.now();}
export function setGas(v){gasHeld=v;} export function setBrake(v){brakeHeld=v;} export function setSteer(v){steer=v;}
export function setBrightness(v){brightness=v;hemi.intensity=1.1*v;sun.intensity=(gfx==="veryhigh"?2.5:1.5)*v;renderer.toneMappingExposure=1.0*v;}
export function getCarState(){return carState;}
function loop(now){
  if(!isDriving)return;
  const dt=Math.min(.05,(now-lastT)/1000);lastT=now;
  if(!paused){
    const throttle=gasHeld?1:0,braking=brakeHeld?1:0,steerNorm=steer/135;
    const fwdX=-Math.sin(carState.heading),fwdZ=-Math.cos(carState.heading);
    const rightX=Math.cos(carState.heading),rightZ=-Math.sin(carState.heading);
    let fwd=carState.vx*fwdX+carState.vz*fwdZ;
    let lat=carState.vx*rightX+carState.vz*rightZ;
    if(throttle>0)fwd+=carSpecs.accel*dt;
    if(braking>0)fwd-=(fwd>.5?38:14)*dt;
    if(!throttle&&!braking)fwd*=Math.pow(.45,dt);
    fwd=Math.max(-10,Math.min(carSpecs.topSpeed,fwd));
    const sf=Math.min(1,Math.abs(fwd)/7);
    const drift=Math.abs(lat)>3.2||(braking>0&&Math.abs(fwd)>9&&Math.abs(steerNorm)>.35);
    const turnRate=-(drift?carSpecs.driftTurn:carSpecs.turnRate)*steerNorm*sf*(fwd>=-.2?1:-1);
    carState.heading+=turnRate*dt;
    lat*=Math.exp(-(drift?carSpecs.driftGrip:carSpecs.grip)*dt);
    const nfx=-Math.sin(carState.heading),nfz=-Math.cos(carState.heading);
    const nrx=Math.cos(carState.heading),nrz=-Math.sin(carState.heading);
    carState.vx=nfx*fwd+nrx*lat;carState.vz=nfz*fwd+nrz*lat;
    carState.x+=carState.vx*dt;carState.z+=carState.vz*dt;
    carState.speed=Math.hypot(carState.vx,carState.vz);carState.lateral=lat;
    // Spring / suspension bounce on accel/brake/drift
    const targetSpring=(throttle?0.08:0)-(braking?0.12:0)+Math.abs(lat)*0.015;
    const k=22*carSpecs.spring, damp=6.5*carSpecs.suspension;
    carState.springV+=((targetSpring-carState.springY)*k-carState.springV*damp)*dt;
    carState.springY+=carState.springV*dt;
    carState.y=1.35+carState.springY;
    carRig.position.set(carState.x,carState.y,carState.z);
    carRig.rotation.y=carState.heading;
    carRig.rotation.z=carState.springY*0.45;
    camera.rotation.z=-lat*.012;
    camera.fov=72+Math.min(12,carState.speed*.25);camera.updateProjectionMatrix();
    terrain.update(carState.x,carState.z,camera);
    traffic.update(dt,carState.x,carState.z);
    const kmh=Math.round(carState.speed*3.6);
    const el=document.getElementById("speed-readout");if(el)el.textContent=`${kmh} km/h`;
    saveTimer+=dt;
    if(saveTimer>2&&saveCb){saveTimer=0;saveCb({x:carState.x,z:carState.z,heading:carState.heading});}
  }
  if(gfx==="veryhigh"&&composer)composer.render();else renderer.render(scene,camera);
  requestAnimationFrame(loop);
}
export function resize(){if(!renderer)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);if(composer)composer.setSize(innerWidth,innerHeight);}
