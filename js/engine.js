import * as THREE from "three";
import {RoomEnvironment} from "three/addons/environments/RoomEnvironment.js";
import {EffectComposer} from "three/addons/postprocessing/EffectComposer.js";
import {RenderPass} from "three/addons/postprocessing/RenderPass.js";
import {UnrealBloomPass} from "three/addons/postprocessing/UnrealBloomPass.js";
import {createTerrain} from "./terrain.js";
import {createTraffic} from "./traffic.js";

let renderer,scene,camera,carRig,terrain,traffic,sun,hemi,composer,pmrem,envTex,bloom;
let skyDome=null,sunMesh=null,moonMesh=null,stars=null,coinsGroup=null,coinPickups=[];
let carState={x:0,y:1.35,z:0,heading:0,vx:0,vz:0,speed:0,lateral:0,springY:0,springV:0};
let isDriving=false,paused=false,gasHeld=false,brakeHeld=false,steer=0,nitroOn=false;
let lastT=0,gfx="low",brightness=1,saveCb=null,saveTimer=0;
let carSpecs={topSpeed:42,accel:28,grip:7.5,driftGrip:2.4,turnRate:2.15,driftTurn:2.65,spring:1.0,suspension:1.0,nitro:1.0};
let nitro=1.0,viewMode=0,timeOfDay=0.5,envMode="jungle",onCoin=null,onNitro=null,coinCount=0;

export function initEngine(canvas,opts){
  gfx=opts.gfx;brightness=opts.brightness||1;saveCb=opts.saveCb||null;
  onCoin=opts.onCoin||null;onNitro=opts.onNitro||null;
  viewMode=opts.viewMode||0;
  timeOfDay=opts.timeOfDay!==undefined?opts.timeOfDay:0.5;
  envMode=opts.envMode||"jungle";
  if(opts.specs)carSpecs={...carSpecs,...opts.specs};
  nitro=1.0;nitroOn=false;coinCount=0;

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
  camera=new THREE.PerspectiveCamera(72,innerWidth/innerHeight,0.1,1200);
  carRig=new THREE.Group();carRig.add(camera);scene.add(carRig);

  const hood=new THREE.Mesh(new THREE.BoxGeometry(1.5,.25,1.4),new THREE.MeshStandardMaterial({color:0x1e293b,metalness:.6,roughness:.3}));
  hood.position.set(0,-.55,-1.35);carRig.add(hood);

  if(gfx==="veryhigh"||gfx==="high"){
    pmrem=new THREE.PMREMGenerator(renderer);
    envTex=pmrem.fromScene(new RoomEnvironment(),0.04).texture;
    scene.environment=envTex;
  }
  hemi=new THREE.HemisphereLight(0xdbeafe,0x1e293b,1.1*brightness);scene.add(hemi);
  sun=new THREE.DirectionalLight(0xffffff,gfx==="veryhigh"?3.5:2.2);
  sun.position.set(30,60,20);
  if(gfx==="veryhigh"){sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.near=1;sun.shadow.camera.far=400;sun.shadow.camera.left=-120;sun.shadow.camera.right=120;sun.shadow.camera.top=120;sun.shadow.camera.bottom=-120;}
  scene.add(sun);

  terrain=createTerrain(scene,opts.originLat,opts.originLng,envMode,gfx);
  traffic=createTraffic(scene,gfx);

  // Sky dome
  const skyCanvas=document.createElement("canvas");skyCanvas.width=512;skyCanvas.height=512;
  const sctx=skyCanvas.getContext("2d");
  const skyGrad=sctx.createLinearGradient(0,0,0,512);
  skyGrad.addColorStop(0,"#0b1a3a");skyGrad.addColorStop(0.55,"#1e3a6e");skyGrad.addColorStop(0.8,"#d96d49");skyGrad.addColorStop(1,"#f4b15a");
  sctx.fillStyle=skyGrad;sctx.fillRect(0,0,512,512);
  const skyTex=new THREE.CanvasTexture(skyCanvas);
  skyDome=new THREE.Mesh(new THREE.SphereGeometry(500,32,16),new THREE.MeshBasicMaterial({map:skyTex,side:THREE.BackSide,depthWrite:false}));
  scene.add(skyDome);

  // Sun
  const sunCanvas=document.createElement("canvas");sunCanvas.width=256;sunCanvas.height=256;
  const sunCtx=sunCanvas.getContext("2d");
  const sunGrad=sunCtx.createRadialGradient(128,128,10,128,128,128);
  sunGrad.addColorStop(0,"#fffbe6");sunGrad.addColorStop(0.4,"#ffe066");sunGrad.addColorStop(0.8,"#ff9d33");sunGrad.addColorStop(1,"rgba(255,120,40,0)");
  sunCtx.fillStyle=sunGrad;sunCtx.fillRect(0,0,256,256);
  const sunTex=new THREE.CanvasTexture(sunCanvas);
  sunMesh=new THREE.Mesh(new THREE.SphereGeometry(14,24,24),new THREE.MeshBasicMaterial({map:sunTex,transparent:true,blending:THREE.AdditiveBlending}));
  sunMesh.position.set(200,150,-200);scene.add(sunMesh);

  // Moon
  const moonCanvas=document.createElement("canvas");moonCanvas.width=256;moonCanvas.height=256;
  const moonCtx=moonCanvas.getContext("2d");
  moonCtx.fillStyle="#d9dfe8";moonCtx.fillRect(0,0,256,256);
  for(let i=0;i<30;i++){moonCtx.beginPath();moonCtx.arc(Math.random()*256,Math.random()*256,6+Math.random()*14,0,Math.PI*2);moonCtx.fillStyle=`rgba(120,130,145,${0.3+Math.random()*0.4})`;moonCtx.fill();}
  const moonTex=new THREE.CanvasTexture(moonCanvas);
  moonMesh=new THREE.Mesh(new THREE.SphereGeometry(9,24,24),new THREE.MeshBasicMaterial({map:moonTex}));
  moonMesh.position.set(-200,150,200);scene.add(moonMesh);

  // Stars
  const sgeo=new THREE.BufferGeometry();const sv=[];
  for(let i=0;i<800;i++){const r=420,th=Math.random()*Math.PI*2,ph=Math.random()*Math.PI*0.45;sv.push(Math.cos(th)*Math.sin(ph)*r,Math.cos(ph)*r,Math.sin(th)*Math.sin(ph)*r);}
  sgeo.setAttribute("position",new THREE.Float32BufferAttribute(sv,3));
  stars=new THREE.Points(sgeo,new THREE.PointsMaterial({color:0xffffff,size:1.2,transparent:true,opacity:0.95}));
  scene.add(stars);

  // Ground
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(1200,1200),new THREE.MeshStandardMaterial({color:envMode==="jungle"?0x2e7d32:0x2a3142,roughness:1}));
  ground.rotation.x=-Math.PI/2;ground.position.y=-0.05;ground.receiveShadow=true;scene.add(ground);

  if(envMode==="jungle"){
    for(let i=0;i<14;i++){
      const mh=40+Math.random()*60;
      const m=new THREE.Mesh(new THREE.ConeGeometry(60+Math.random()*40,mh,6),new THREE.MeshStandardMaterial({color:i%2===0?0x4b5563:0x5d6b6e,roughness:.95}));
      const ang=(i/14)*Math.PI*2;m.position.set(Math.cos(ang)*420,mh/2-4,Math.sin(ang)*420);scene.add(m);
    }
    for(let i=0;i<80;i++){
      const tree=new THREE.Group();
      const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.4,.5,3,6),new THREE.MeshStandardMaterial({color:0x5D3C25,roughness:.9}));trunk.position.y=1.5;tree.add(trunk);
      const leaf=new THREE.Mesh(new THREE.SphereGeometry(2.2,8,6),new THREE.MeshStandardMaterial({color:0x1f6e2f,roughness:.8}));leaf.position.y=4.2;tree.add(leaf);
      const ang=Math.random()*Math.PI*2,rad=30+Math.random()*240;
      tree.position.set(Math.cos(ang)*rad,0,Math.sin(ang)*rad);tree.castShadow=(gfx==="veryhigh");scene.add(tree);
    }
    const tuftMat=new THREE.MeshStandardMaterial({color:0x3a8f3a,roughness:1});
    for(let i=0;i<200;i++){
      const tuft=new THREE.Mesh(new THREE.ConeGeometry(.3,.8,4),tuftMat);
      const ang=Math.random()*Math.PI*2,rad=10+Math.random()*160;
      tuft.position.set(Math.cos(ang)*rad,.4,Math.sin(ang)*rad);scene.add(tuft);
    }
  } else {
    for(let i=0;i<60;i++){
      const h=10+Math.random()*45;
      const b=new THREE.Mesh(new THREE.BoxGeometry(8+Math.random()*10,h,8+Math.random()*10),new THREE.MeshStandardMaterial({color:[0x9ca3af,0x6b7280,0x4b5563][i%3],roughness:.9}));
      const ang=Math.random()*Math.PI*2,rad=40+Math.random()*240;
      b.position.set(Math.cos(ang)*rad,h/2,Math.sin(ang)*rad);b.castShadow=(gfx==="veryhigh");b.receiveShadow=(gfx==="veryhigh");scene.add(b);
    }
  }

  // Shiny spinning coins
  coinsGroup=new THREE.Group();scene.add(coinsGroup);coinPickups=[];
  function makeCoinTexture(){
    const c=document.createElement("canvas");c.width=128;c.height=128;
    const ctx=c.getContext("2d");
    const g=ctx.createRadialGradient(64,64,8,64,64,64);
    g.addColorStop(0,"#fff9d6");
    g.addColorStop(0.45,"#ffd84a");
    g.addColorStop(0.85,"#d99a00");
    g.addColorStop(1,"#7a5200");
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(64,64,60,0,Math.PI*2);ctx.fill();
    // Inner embossed ring
    ctx.strokeStyle="rgba(255,245,180,.9)";ctx.lineWidth=5;
    ctx.beginPath();ctx.arc(64,64,44,0,Math.PI*2);ctx.stroke();
    ctx.strokeStyle="rgba(120,80,0,.55)";ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(64,64,41,0,Math.PI*2);ctx.stroke();
    // Embossed C
    ctx.font="bold 58px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
    ctx.fillStyle="rgba(110,72,0,.85)";ctx.fillText("C",67,68);
    ctx.fillStyle="rgba(255,250,210,.95)";ctx.fillText("C",64,64);
    // Sparkle highlights
    ctx.fillStyle="rgba(255,255,255,.9)";
    ctx.beginPath();ctx.arc(40,38,5,0,Math.PI*2);ctx.fill();
    ctx.beginPath();ctx.arc(46,32,2.5,0,Math.PI*2);ctx.fill();
    const tex=new THREE.CanvasTexture(c);
    tex.colorSpace=THREE.SRGBColorSpace;
    return tex;
  }
  const coinFaceTex=makeCoinTexture();
  const coinEdgeMat=new THREE.MeshStandardMaterial({
    color:0xf5b800, metalness:1.0, roughness:0.18, emissive:0x6b4600, emissiveIntensity:0.45
  });
  const coinFaceMat=new THREE.MeshStandardMaterial({
    map:coinFaceTex, metalness:0.95, roughness:0.15,
    emissive:0xffc400, emissiveIntensity:0.35, envMapIntensity:1.8
  });
  // Cylinder rotated so the textured face points toward camera; gold rim on the side
  const coinGeo=new THREE.CylinderGeometry(0.62,0.62,0.14,28,1,false);
  const coinMats=[coinEdgeMat,coinFaceMat,coinFaceMat];
  // Soft glow sprite behind each coin
  function makeGlowTex(){
    const c=document.createElement("canvas");c.width=128;c.height=128;
    const ctx=c.getContext("2d");
    const g=ctx.createRadialGradient(64,64,4,64,64,64);
    g.addColorStop(0,"rgba(255,225,100,.85)");
    g.addColorStop(0.4,"rgba(255,190,40,.35)");
    g.addColorStop(1,"rgba(255,170,0,0)");
    ctx.fillStyle=g;ctx.fillRect(0,0,128,128);
    return new THREE.CanvasTexture(c);
  }
  const glowTex=makeGlowTex();
  const glowMat=new THREE.SpriteMaterial({map:glowTex,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,opacity:0.85});
  for(let i=0;i<40;i++){
    const coin=new THREE.Group();
    const body=new THREE.Mesh(coinGeo,coinMats);
    body.rotation.x=Math.PI/2; // face camera
    body.castShadow=(gfx==="veryhigh");
    coin.add(body);
    const glow=new THREE.Sprite(glowMat);
    glow.scale.set(2.2,2.2,1);
    coin.add(glow);
    coin.position.set((Math.random()-.5)*280,1.25,(Math.random()-.5)*280);
    coin.userData={collected:false,sparkle:Math.random()*Math.PI*2};
    coinsGroup.add(coin);coinPickups.push(coin);
  }

  if(gfx==="veryhigh"){
    composer=new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene,camera));
    bloom=new UnrealBloomPass(new THREE.Vector2(innerWidth,innerHeight),0.6,0.4,0.85);
    composer.addPass(bloom);
  }
  if(opts.startX!==undefined){carState.x=opts.startX;carState.z=opts.startZ;carState.heading=opts.startHeading||0;}
  updateTimeOfDay(timeOfDay);
  return {renderer,scene,camera};
}

function updateTimeOfDay(t){
  const angle=(t-0.25)*Math.PI*2;
  const sunHeight=Math.sin(angle);
  const dayF=Math.max(0,sunHeight);
  const sunsetF=Math.max(0,1-Math.abs(sunHeight))*(t>0.6||t<0.35?1:0);
  if(sunMesh){sunMesh.position.set(Math.cos(angle)*380,Math.sin(angle)*280,100);sunMesh.visible=sunHeight>-0.1;}
  if(moonMesh){moonMesh.position.set(-Math.cos(angle)*380,-Math.sin(angle)*280,100);moonMesh.visible=sunHeight<0.15;}
  if(stars)stars.material.opacity=Math.max(0,1-dayF*3);
  if(sun){
    sun.position.set(Math.cos(angle)*200,Math.sin(angle)*200+20,50);
    sun.intensity=(gfx==="veryhigh"?3.5:2.2)*(0.15+dayF*1.1)*brightness;
    const c=new THREE.Color();
    if(sunsetF>0.3)c.setHSL(0.06,0.85,0.55);
    else if(dayF>0.3)c.setHSL(0.14,0.3,0.95);
    else c.setHSL(0.6,0.4,0.3);
    sun.color.copy(c);
  }
  if(hemi){hemi.intensity=(0.3+dayF*0.8)*brightness;hemi.color.setHSL(0.6,0.5,0.1+dayF*0.55);}
  const skyColor=new THREE.Color();
  if(sunsetF>0.35)skyColor.setHSL(0.05,0.7,0.25);
  else if(dayF>0.4)skyColor.setHSL(0.58,0.75,0.55);
  else skyColor.setHSL(0.62,0.6,0.05);
  if(scene.background&&scene.background.setHSL)scene.background.copy(skyColor);else scene.background=skyColor;
  if(scene.fog)scene.fog.color.copy(skyColor);
  if(skyDome)skyDome.visible=false;
}

export function setDriving(v){isDriving=v;if(v){lastT=performance.now();requestAnimationFrame(loop);}}
export function setPaused(v){paused=v;if(!v)lastT=performance.now();}
export function setGas(v){gasHeld=v;}
export function setBrake(v){brakeHeld=v;}
export function setSteer(v){steer=v;}
export function setNitro(v){nitroOn=!!v;}
export function toggleView(){viewMode=(viewMode+1)%3;return viewMode;}
export function setTimeOfDay(t){timeOfDay=t;updateTimeOfDay(t);}
export function setBrightness(v){brightness=v;hemi.intensity=1.1*v;sun.intensity=(gfx==="veryhigh"?3.5:2.2)*v;renderer.toneMappingExposure=1.0*v;}
export function getCarState(){return carState;}

function loop(now){
  if(!isDriving)return;
  const dt=Math.min(.05,(now-lastT)/1000);lastT=now;
  if(!paused){
    const throttle=gasHeld?1:0,braking=brakeHeld?1:0,steerNorm=steer/135;
    nitroOn=nitroOn&&nitro>0.01;
    if(nitroOn&&throttle>0)nitro=Math.max(0,nitro-0.4*dt);else nitro=Math.min(1,nitro+0.08*dt);
    if(onNitro)onNitro(nitro);
    const fwdX=-Math.sin(carState.heading),fwdZ=-Math.cos(carState.heading);
    const rightX=Math.cos(carState.heading),rightZ=-Math.sin(carState.heading);
    let forwardSpeed=carState.vx*fwdX+carState.vz*fwdZ;
    let lateralSpeed=carState.vx*rightX+carState.vz*rightZ;
    if(throttle>0)forwardSpeed+=carSpecs.accel*(nitroOn?1.8:1)*dt;
    if(braking>0)forwardSpeed-=(forwardSpeed>.5?38:14)*dt;
    if(!throttle&&!braking)forwardSpeed*=Math.pow(.45,dt);
    forwardSpeed=Math.max(-10,Math.min(carSpecs.topSpeed*(nitroOn?1.35:1),forwardSpeed));
    const sf=Math.min(1,Math.abs(forwardSpeed)/7);
    const drift=Math.abs(lateralSpeed)>3.2||(braking>0&&Math.abs(forwardSpeed)>9&&Math.abs(steerNorm)>.35);
    const turnRate=-(drift?carSpecs.driftTurn:carSpecs.turnRate)*steerNorm*sf*(forwardSpeed>=-.2?1:-1);
    carState.heading+=turnRate*dt;
    lateralSpeed*=Math.exp(-(drift?carSpecs.driftGrip:carSpecs.grip)*dt);
    const nfx=-Math.sin(carState.heading),nfz=-Math.cos(carState.heading);
    const nrx=Math.cos(carState.heading),nrz=-Math.sin(carState.heading);
    carState.vx=nfx*forwardSpeed+nrx*lateralSpeed;
    carState.vz=nfz*forwardSpeed+nrz*lateralSpeed;
    carState.x+=carState.vx*dt;carState.z+=carState.vz*dt;
    carState.speed=Math.hypot(carState.vx,carState.vz);carState.lateral=lateralSpeed;
    const targetSpring=(throttle?.08:0)-(braking?.12:0)+Math.abs(lateralSpeed)*.015;
    const k=22*carSpecs.spring,damp=6.5*carSpecs.suspension;
    carState.springV+=((targetSpring-carState.springY)*k-carState.springV*damp)*dt;
    carState.springY+=carState.springV*dt;carState.y=1.35+carState.springY;
    carRig.position.set(carState.x,carState.y,carState.z);carRig.rotation.y=carState.heading;carRig.rotation.z=carState.springY*.45;
    if(viewMode===0){camera.position.set(0,0,0);camera.rotation.set(0,0,0);}
    else if(viewMode===1){camera.position.set(0,2.4,6.5);camera.rotation.set(-0.18,0,0);}
    else{camera.position.set(0,14,0.01);camera.rotation.set(-Math.PI/2,0,0);}
    camera.rotation.z=-lateralSpeed*.012;
    camera.fov=72+Math.min(12,carState.speed*.25);camera.updateProjectionMatrix();
    terrain.update(carState.x,carState.z,camera);
    traffic.update(dt,carState.x,carState.z);
    for(const c of coinPickups){
      const distC=Math.hypot(c.position.x-carState.x,c.position.z-carState.z);
      if(c.userData.collected){
        if(distC>300){
          c.userData.collected=false;c.visible=true;
          c.position.set(carState.x+(Math.random()-.5)*260,1.25,carState.z+(Math.random()-.5)*260);
        }
        continue;
      }
      c.rotation.y+=dt*4.5;                       // bright spin
      c.position.y=1.25+Math.sin(now*0.004+c.userData.sparkle)*0.18; // gentle bob
      const pulse=0.85+Math.sin(now*0.008+c.userData.sparkle)*0.15;
      c.children.forEach(ch=>{ if(ch.isSprite) ch.material.opacity = 0.75*pulse; });
      if(distC<2.6){
        c.userData.collected=true;c.visible=false;coinCount++;
        if(onCoin)onCoin(coinCount);
      }
    }
    updateTimeOfDay(timeOfDay);
    const kmh=Math.round(carState.speed*3.6);const el=document.getElementById("speed-readout");if(el)el.textContent=`${kmh} km/h`;
    saveTimer+=dt;if(saveTimer>2&&saveCb){saveTimer=0;saveCb({x:carState.x,z:carState.z,heading:carState.heading});}
  }
  if(gfx==="veryhigh"&&composer)composer.render();else renderer.render(scene,camera);
  requestAnimationFrame(loop);
}

export function resize(){
  if(!renderer)return;
  camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);
  if(composer)composer.setSize(innerWidth,innerHeight);
}
document.addEventListener("fullscreenchange",()=>{try{resize();renderer.render(scene,camera);}catch(_){}});
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&isDriving){lastT=performance.now();if(!paused)requestAnimationFrame(loop);}});
