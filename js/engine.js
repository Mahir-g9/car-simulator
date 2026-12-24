import * as THREE from "three";
import {RoomEnvironment} from "three/addons/environments/RoomEnvironment.js";
import {EffectComposer} from "three/addons/postprocessing/EffectComposer.js";
import {RenderPass} from "three/addons/postprocessing/RenderPass.js";
import {UnrealBloomPass} from "three/addons/postprocessing/UnrealBloomPass.js";
import {createTerrain} from "./terrain.js";
import {createTraffic} from "./traffic.js";
let renderer,scene,camera,carRig,terrain,traffic,sun,hemi,composer,pmrem,envTex,bloom;
let skyDome=null, sunMesh=null, moonMesh=null, stars=null, timeOfDay=0.5, envMode="jungle";
let carState={x:0,y:1.35,z:0,heading:0,vx:0,vz:0,speed:0,lateral:0,vy:0,springY:0,springV:0};
let isDriving=false,paused=false,gasHeld=false,brakeHeld=false,steer=0;
let lastT=0,gfx="low",brightness=1,saveCb=null,saveTimer=0;
let carSpecs={topSpeed:42,accel:28,grip:7.5,driftGrip:2.4,turnRate:2.15,driftTurn:2.65,spring:1.0,suspension:1.0,nitro:1.0};
export function initEngine(canvas,opts){
  gfx=opts.gfx;brightness=opts.brightness||1;saveCb=opts.saveCb||null;
  timeOfDay=opts.timeOfDay!==undefined?opts.timeOfDay:0.5;
  envMode=opts.envMode||'jungle';
  onCoinCb=opts.onCoin||null; onNitroCb=opts.onNitro||null;
  viewMode=opts.viewMode||0; if(opts.timeOfDay!==undefined)timeOfDay=opts.timeOfDay;
  nitro=1.0; nitroOn=false; coinCount=0;
  if(opts.specs)carSpecs={...carSpecs,...opts.specs};
  renderer=new THREE.WebGLRenderer({canvas,antialias:false,powerPreference:"default"});
  renderer.setSize(innerWidth,innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio,gfx==="low"?1:gfx==="medium"?1.25:1.5));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=gfx==="veryhigh"?THREE.ACESFilmicToneMapping:THREE.ReinhardToneMapping;
  renderer.toneMappingExposure=1.0*brightness;
  renderer.shadowMap.enabled=gfx==="veryhigh";
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  scene=new THREE.Scene();
  scene.fog=new THREE.FogExp2(0x0e1416,gfx==="low"?0.008:0.004);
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
    sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);
    sun.shadow.camera.near=1;sun.shadow.camera.far=300;sun.shadow.camera.left=-80;sun.shadow.camera.right=80;sun.shadow.camera.top=80;sun.shadow.camera.bottom=-80;
  }
  scene.add(sun);
  terrain=createTerrain(scene,opts.originLat,opts.originLng,opts.envMode,gfx);
  traffic=createTraffic(scene,gfx);

  // ===== SKY DOME =====
  const skyCanvas=document.createElement("canvas");
  skyCanvas.width=512; skyCanvas.height=512;
  const sctx=skyCanvas.getContext("2d");
  const skyGrad=sctx.createLinearGradient(0,0,0,512);
  skyGrad.addColorStop(0,"#0b1a3a");
  skyGrad.addColorStop(0.55,"#1e3a6e");
  skyGrad.addColorStop(0.8,"#d96d49");
  skyGrad.addColorStop(1,"#f4b15a");
  sctx.fillStyle=skyGrad; sctx.fillRect(0,0,512,512);
  const skyTex=new THREE.CanvasTexture(skyCanvas);
  const skyGeo=new THREE.SphereGeometry(400,32,16);
  const skyMat=new THREE.MeshBasicMaterial({map:skyTex, side:THREE.BackSide, depthWrite:false});
  skyDome=new THREE.Mesh(skyGeo,skyMat);
  scene.add(skyDome);

  // ===== SUN (textured, glowing) =====
  const sunCanvas=document.createElement("canvas");
  sunCanvas.width=256; sunCanvas.height=256;
  const sunCtx=sunCanvas.getContext("2d");
  const sunGrad=sunCtx.createRadialGradient(128,128,10,128,128,128);
  sunGrad.addColorStop(0,"#fffbe6");
  sunGrad.addColorStop(0.4,"#ffe066");
  sunGrad.addColorStop(0.8,"#ff9d33");
  sunGrad.addColorStop(1,"rgba(255,120,40,0)");
  sunCtx.fillStyle=sunGrad; sunCtx.fillRect(0,0,256,256);
  const sunTex=new THREE.CanvasTexture(sunCanvas);
  sunMesh=new THREE.Mesh(new THREE.SphereGeometry(14,24,24), new THREE.MeshBasicMaterial({map:sunTex, transparent:true, blending:THREE.AdditiveBlending}));
  sunMesh.position.set(200,150,-200);
  scene.add(sunMesh);

  // ===== MOON (cratered) =====
  const moonCanvas=document.createElement("canvas");
  moonCanvas.width=256; moonCanvas.height=256;
  const moonCtx=moonCanvas.getContext("2d");
  moonCtx.fillStyle="#d9dfe8"; moonCtx.fillRect(0,0,256,256);
  for(let i=0;i<30;i++){
    const x=Math.random()*256, y=Math.random()*256, r=6+Math.random()*14;
    moonCtx.beginPath(); moonCtx.arc(x,y,r,0,Math.PI*2);
    moonCtx.fillStyle=`rgba(120,130,145,${0.3+Math.random()*0.4})`; moonCtx.fill();
  }
  const moonTex=new THREE.CanvasTexture(moonCanvas);
  moonMesh=new THREE.Mesh(new THREE.SphereGeometry(9,24,24), new THREE.MeshBasicMaterial({map:moonTex}));
  moonMesh.position.set(-200,150,200);
  scene.add(moonMesh);

  // ===== STARS =====
  const sgeo=new THREE.BufferGeometry(); const sv=[];
  for(let i=0;i<800;i++){
    const r=320, th=Math.random()*Math.PI*2, ph=Math.random()*Math.PI*0.45;
    sv.push(Math.cos(th)*Math.sin(ph)*r, Math.cos(ph)*r, Math.sin(th)*Math.sin(ph)*r);
  }
  sgeo.setAttribute("position", new THREE.Float32BufferAttribute(sv,3));
  stars=new THREE.Points(sgeo, new THREE.PointsMaterial({color:0xffffff,size:1.2,transparent:true,opacity:0.95}));
  scene.add(stars);

  // ===== TERRAIN BASE (green grass / city ground) =====
  const groundGeo=new THREE.PlaneGeometry(1000,1000);
  const groundMat=new THREE.MeshStandardMaterial({
    color:envMode==="jungle"?0x2e7d32:0x2a3142,
    roughness:1.0
  });
  const ground=new THREE.Mesh(groundGeo,groundMat);
  ground.rotation.x=-Math.PI/2;
  ground.position.y=-0.05;
  ground.receiveShadow=true;
  scene.add(ground);

  // ===== JUNGLE/MOUNTAIN SCENERY =====
  if(envMode==="jungle"){
    // Distant mountain range
    for(let i=0;i<14;i++){
      const mHeight=40+Math.random()*60;
      const m=new THREE.Mesh(
        new THREE.ConeGeometry(60+Math.random()*40, mHeight, 6),
        new THREE.MeshStandardMaterial({color:i%2===0?0x4b5563:0x5d6b6e, roughness:0.95})
      );
      const ang=(i/14)*Math.PI*2;
      m.position.set(Math.cos(ang)*380, mHeight/2-4, Math.sin(ang)*380);
      scene.add(m);
    }
    // Trees scattered around
    for(let i=0;i<80;i++){
      const tree=new THREE.Group();
      const trunk=new THREE.Mesh(new THREE.CylinderGeometry(0.4,0.5,3,6), new THREE.MeshStandardMaterial({color:0x5D3C25, roughness:0.9}));
      trunk.position.y=1.5; tree.add(trunk);
      const leaf=new THREE.Mesh(new THREE.SphereGeometry(2.2,8,6), new THREE.MeshStandardMaterial({color:0x1f6e2f, roughness:0.8}));
      leaf.position.y=4.2; tree.add(leaf);
      const ang=Math.random()*Math.PI*2;
      const rad=30+Math.random()*220;
      tree.position.set(Math.cos(ang)*rad, 0, Math.sin(ang)*rad);
      tree.castShadow=(gfx==="veryhigh");
      scene.add(tree);
    }
    // Grass tufts (small green cones)
    const tuftMat=new THREE.MeshStandardMaterial({color:0x3a8f3a, roughness:1});
    for(let i=0;i<200;i++){
      const tuft=new THREE.Mesh(new THREE.ConeGeometry(0.3,0.8,4), tuftMat);
      const ang=Math.random()*Math.PI*2;
      const rad=10+Math.random()*160;
      tuft.position.set(Math.cos(ang)*rad, 0.4, Math.sin(ang)*rad);
      scene.add(tuft);
    }
  } else {
    // BUILDINGS mode: city blocks
    for(let i=0;i<60;i++){
      const h=10+Math.random()*45;
      const b=new THREE.Mesh(
        new THREE.BoxGeometry(8+Math.random()*10, h, 8+Math.random()*10),
        new THREE.MeshStandardMaterial({color:[0x9ca3af,0x6b7280,0x4b5563][i%3], roughness:0.9})
      );
      const ang=Math.random()*Math.PI*2;
      const rad=40+Math.random()*220;
      b.position.set(Math.cos(ang)*rad, h/2, Math.sin(ang)*rad);
      b.castShadow=(gfx==="veryhigh");
      b.receiveShadow=(gfx==="veryhigh");
      scene.add(b);
    }
  }

  // Procedural sun texture
  const sc=document.createElement("canvas"); sc.width=256; sc.height=256;
  const sx=sc.getContext("2d");
  const sg=sx.createRadialGradient(128,128,10,128,128,128);
  sg.addColorStop(0,"#fffbe6"); sg.addColorStop(0.5,"#ffe066"); sg.addColorStop(1,"rgba(255,180,40,0)");
  sx.fillStyle=sg; sx.fillRect(0,0,256,256);
  const sunTex=new THREE.CanvasTexture(sc);
  sunMesh=new THREE.Mesh(new THREE.SphereGeometry(6,24,24), new THREE.MeshBasicMaterial({map:sunTex,transparent:true}));
  scene.add(sunMesh);
  // Moon texture with craters
  const mc=document.createElement("canvas"); mc.width=256; mc.height=256;
  const mx=mc.getContext("2d");
  mx.fillStyle="#d9dfe8"; mx.fillRect(0,0,256,256);
  for(let i=0;i<40;i++){
    mx.beginPath();
    mx.arc(Math.random()*256,Math.random()*256,4+Math.random()*10,0,Math.PI*2);
    mx.fillStyle=`rgba(140,150,165,${0.25+Math.random()*0.35})`; mx.fill();
  }
  const moonTex=new THREE.CanvasTexture(mc);
  moonMesh=new THREE.Mesh(new THREE.SphereGeometry(4.5,24,24), new THREE.MeshBasicMaterial({map:moonTex}));
  scene.add(moonMesh);
  // Stars
  const sgeo=new THREE.BufferGeometry(); const sv=[];
  for(let i=0;i<700;i++){
    const r=260, th=Math.random()*Math.PI*2, ph=Math.random()*Math.PI*0.45;
    sv.push(Math.cos(th)*Math.sin(ph)*r, Math.cos(ph)*r, Math.sin(th)*Math.sin(ph)*r);
  }
  sgeo.setAttribute("position", new THREE.Float32BufferAttribute(sv,3));
  stars=new THREE.Points(sgeo, new THREE.PointsMaterial({color:0xffffff,size:0.8,transparent:true,opacity:0.9}));
  scene.add(stars);
  // Coins
  coinsGroup=new THREE.Group(); scene.add(coinsGroup);
  const cgeo=new THREE.TorusGeometry(0.55,0.18,8,18);
  const cmat=new THREE.MeshStandardMaterial({color:0xfacc15,metalness:0.9,roughness:0.2,emissive:0x665500,emissiveIntensity:1.2});
  for(let i=0;i<40;i++){
    const c=new THREE.Mesh(cgeo,cmat);
    c.position.set((Math.random()-0.5)*260,1.1,(Math.random()-0.5)*260);
    c.userData={collected:false};
    coinsGroup.add(c); coinPickups.push(c);
  }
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
export function toggleView(){ viewMode=(viewMode+1)%3; return viewMode; }
export function setNitro(v){ nitroOn=!!v; }
export function setTimeOfDay(t){ timeOfDay=t; }
export function getCoinCount(){return coinCount;}
function updateTimeOfDay(t){
  // t: 0..1 — 0=midnight, 0.25=morning, 0.5=noon, 0.75=sunset, 1=midnight
  const angle = (t - 0.25) * Math.PI * 2; // sun travels around
  const sunHeight = Math.sin(angle);
  const dayF = Math.max(0, sunHeight);
  const sunsetF = Math.max(0, 1 - Math.abs(sunHeight)) * (t > 0.6 || t < 0.35 ? 1 : 0);

  // Sun/moon positions
  if(sunMesh){
    sunMesh.position.set(Math.cos(angle)*280, Math.sin(angle)*200, 100);
    sunMesh.visible = sunHeight > -0.1;
  }
  if(moonMesh){
    moonMesh.position.set(-Math.cos(angle)*280, -Math.sin(angle)*200, 100);
    moonMesh.visible = sunHeight < 0.15;
  }
  if(stars) stars.material.opacity = Math.max(0, 1 - dayF * 3);

  // Sun light intensity & color
  if(sun){
    sun.position.set(Math.cos(angle)*200, Math.sin(angle)*200 + 20, 50);
    sun.intensity = (gfx==="veryhigh"?3.5:2.2) * (0.15 + dayF * 1.1) * brightness;
    const c = new THREE.Color();
    if(sunsetF > 0.3) c.setHSL(0.06, 0.85, 0.55);
    else if(dayF > 0.3) c.setHSL(0.14, 0.3, 0.95);
    else c.setHSL(0.6, 0.4, 0.3);
    sun.color.copy(c);
  }
  if(hemi){
    hemi.intensity = (0.3 + dayF * 0.8) * brightness;
    hemi.color.setHSL(0.6, 0.5, 0.1 + dayF * 0.55);
  }

  // Sky color shift
  const skyColor = new THREE.Color();
  if(sunsetF > 0.35) skyColor.setHSL(0.05, 0.7, 0.25);       // orange/red sunset
  else if(dayF > 0.4) skyColor.setHSL(0.58, 0.75, 0.55);     // bright blue day
  else skyColor.setHSL(0.62, 0.6, 0.05);                     // dark night blue
  if(scene.background && scene.background.setHSL) {
    scene.background.copy(skyColor);
  } else {
    scene.background = skyColor;
  }
  if(scene.fog) scene.fog.color.copy(skyColor);
  if(renderer) renderer.toneMappingExposure = (0.9 + dayF * 0.4) * brightness;
}

function loop(now){
  if(!isDriving)return;
  const dt=Math.min(.05,(now-lastT)/1000);lastT=now;
  if(!paused){
    const throttle=gasHeld?1:0,braking=brakeHeld?1:0,steerNorm=steer/135;
    nitroOn = nitroOn && nitro>0.01;
    if(nitroOn && throttle>0){ nitro=Math.max(0,nitro-0.4*dt); }
    else { nitro=Math.min(1,nitro+0.08*dt); }
    if(onNitroCb)onNitroCb(nitro);
    const fwdX=-Math.sin(carState.heading),fwdZ=-Math.cos(carState.heading);
    const rightX=Math.cos(carState.heading),rightZ=-Math.sin(carState.heading);
    let fwd=carState.vx*fwdX+carState.vz*fwdZ;
    let lat=carState.vx*rightX+carState.vz*rightZ;
    if(throttle>0)fwd+=(carSpecs.accel*(nitroOn?1.8:1))*dt;
    if(braking>0)fwd-=(fwd>.5?38:14)*dt;
    if(!throttle&&!braking)fwd*=Math.pow(.45,dt);
    fwd=Math.max(-10,Math.min(carSpecs.topSpeed*(nitroOn?1.35:1),fwd));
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
    // Time of day
    const tod=timeOfDay;
    const sunAngle=tod*Math.PI*2;
    const sx=Math.cos(sunAngle)*120, sy=Math.sin(sunAngle)*120, sz=40;
    sun.position.set(sx,sy,sz); sun.target.position.set(0,0,0);
    const dayF=Math.max(0,Math.sin(sunAngle));
    sun.intensity=(gfx==="veryhigh"?3.2:2.0)*dayF*brightness+0.15;
    hemi.intensity=(0.25+0.75*dayF)*brightness;
    if(stars)stars.material.opacity=Math.max(0,1-dayF*2.2);
    if(sunMesh){ sunMesh.position.set(sx*0.6,sy*0.6,sz*0.6); sunMesh.visible=dayF>0.02; }
    if(moonMesh){ moonMesh.position.set(-sx*0.6,-sy*0.6,sz*0.6); moonMesh.visible=dayF<0.6; }
    scene.background = new THREE.Color().setHSL(0.58, 0.6, 0.04+dayF*0.45);
    scene.fog.color.copy(scene.background);
    // Coin pickup
    for(const c of coinPickups){
      if(c.userData.collected)continue;
      c.rotation.y += dt*3;
      if(Math.hypot(c.position.x-carState.x, c.position.z-carState.z)<2.6){
        c.userData.collected=true; c.visible=false; coinCount++;
        if(onCoinCb)onCoinCb(coinCount);
      }
      // Respawn far ones
      if(Math.hypot(c.position.x-carState.x, c.position.z-carState.z)>300){
        c.userData.collected=false; c.visible=true;
        c.position.set(carState.x+(Math.random()-0.5)*240, 1.1, carState.z+(Math.random()-0.5)*240);
      }
    }
    const kmh=Math.round(carState.speed*3.6);
    const el=document.getElementById("speed-readout");if(el)el.textContent=`${kmh} km/h`;
    saveTimer+=dt;
    if(saveTimer>2&&saveCb){saveTimer=0;saveCb({x:carState.x,z:carState.z,heading:carState.heading});}
  }
  if(gfx==="veryhigh"&&composer)composer.render();else renderer.render(scene,camera);
  requestAnimationFrame(loop);
}
export function resize(){if(!renderer)return;camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);if(composer)composer.setSize(innerWidth,innerHeight);}

// Re-render on fullscreen / tab visibility changes (fixes blank canvas on resume)
if (typeof document !== "undefined") {
  document.addEventListener("fullscreenchange", () => {
    if (!renderer || !scene || !camera) return;
    try {
      renderer.setSize(window.innerWidth, window.innerHeight);
      if (composer) composer.setSize(window.innerWidth, window.innerHeight);
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      updateTimeOfDay(timeOfDay);
      renderer.render(scene, camera);
    } catch(e) {}
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && isDriving) {
      lastT = performance.now();
      if (!paused) requestAnimationFrame(loop);
    }
  });
}
