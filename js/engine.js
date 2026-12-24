import * as THREE from "three";
import {RoomEnvironment} from "three/addons/environments/RoomEnvironment.js";
import {EffectComposer} from "three/addons/postprocessing/EffectComposer.js";
import {RenderPass} from "three/addons/postprocessing/RenderPass.js";
import {UnrealBloomPass} from "three/addons/postprocessing/UnrealBloomPass.js";
import {createTerrain} from "./terrain.js";
import {CAR_CATALOG} from "./cars.js";
import {createTraffic} from "./traffic.js";

let renderer,scene,camera,carRig,terrain,traffic,sun,hemi,composer,pmrem,envTex,bloom;
let skyDome=null,sunMesh=null,moonMesh=null,stars=null,coinsGroup=null,coinPickups=[];
let carState={x:0,y:1.35,z:0,heading:0,vx:0,vz:0,speed:0,lateral:0,springY:0,springV:0};
const _skyColor=new THREE.Color(),_sunColor=new THREE.Color(),_domeColor=new THREE.Color();
let _todTimer=0;
let isDriving=false,paused=false,gasHeld=false,brakeHeld=false,steer=0,nitroOn=false;
let lastT=0,gfx="low",brightness=1,saveCb=null,saveTimer=0;
let carSpecs={topSpeed:42,accel:28,grip:7.5,driftGrip:2.4,turnRate:2.15,driftTurn:2.65,spring:1.0,suspension:1.0,nitro:1.0};
let nitro=1.0,viewMode=0,timeOfDay=0.5,envMode="jungle",onCoin=null,onNitro=null,coinCount=0;

export function initEngine(canvas,opts){
  gfx=opts.gfx;brightness=opts.brightness||1;saveCb=opts.saveCb||null;carId=opts.carId||"default";
  onCoin=opts.onCoin||null;onNitro=opts.onNitro||null;
  viewMode=opts.viewMode||0;
  timeOfDay=opts.timeOfDay!==undefined?opts.timeOfDay:0.5;
  envMode=opts.envMode||"jungle";
  if(opts.specs)carSpecs={...carSpecs,...opts.specs};
  nitro=1.0;nitroOn=false;coinCount=0;

  renderer=new THREE.WebGLRenderer({canvas,antialias:false,powerPreference:"default"});
  renderer.setSize(innerWidth,innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio,gfx==="low"?0.8:gfx==="medium"?1.0:gfx==="high"?1.25:1.5));
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=gfx==="veryhigh"?THREE.ACESFilmicToneMapping:THREE.ReinhardToneMapping;
  renderer.toneMappingExposure=1.0*brightness;
  renderer.shadowMap.enabled=(gfx==="veryhigh");
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;

  scene=new THREE.Scene();
  scene.fog=new THREE.FogExp2(0x0e1416,gfx==="low"?0.008:0.004);
  camera=new THREE.PerspectiveCamera(68,innerWidth/innerHeight,0.1,1200);
  carRig=new THREE.Group();carRig.add(camera);scene.add(carRig);

  // Subtle dashboard edge (much smaller and lower so it doesn't block view)
  // Dashboard/hood — colored with the car's garage color
  const carDef = CAR_CATALOG[carId] || CAR_CATALOG.default;
  const bodyColor = carDef.color || 0x22c55e;
  const hood=new THREE.Mesh(new THREE.BoxGeometry(1.5,0.08,0.7),new THREE.MeshStandardMaterial({color:bodyColor,metalness:.7,roughness:.25}));
  hood.position.set(0,-0.78,-1.7);carRig.add(hood);
  // Subtle dashboard strip below
  const dash=new THREE.Mesh(new THREE.BoxGeometry(1.3,0.15,0.05),new THREE.MeshStandardMaterial({color:0x0e1416,metalness:.4,roughness:.6}));
  dash.position.set(0,-0.68,-1.85);carRig.add(dash);

  if(gfx==="veryhigh"||gfx==="high"){
    pmrem=new THREE.PMREMGenerator(renderer);
    envTex=pmrem.fromScene(new RoomEnvironment(),0.04).texture;
    scene.environment=envTex;
  }
  hemi=new THREE.HemisphereLight(0xc7d6ea,0x1a1f28,0.9*brightness);scene.add(hemi);
  sun=new THREE.DirectionalLight(0xffffff,gfx==="veryhigh"?3.5:2.2);
  sun.position.set(30,60,20);
  if(gfx==="veryhigh"){sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.camera.near=1;sun.shadow.camera.far=400;sun.shadow.camera.left=-120;sun.shadow.camera.right=120;sun.shadow.camera.top=120;sun.shadow.camera.bottom=-120;}
  scene.add(sun);

  terrain=createTerrain(scene,opts.originLat,opts.originLng,envMode,gfx);
  traffic=createTraffic(scene, envMode==="buildings" ? gfx : "off");

  // Sky dome
  const skyCanvas=document.createElement("canvas");skyCanvas.width=512;skyCanvas.height=512;
  const sctx=skyCanvas.getContext("2d");
  const skyGrad=sctx.createLinearGradient(0,0,0,512);
  skyGrad.addColorStop(0,"#141b26");skyGrad.addColorStop(0.5,"#2b3a4a");skyGrad.addColorStop(0.82,"#6b4a3a");skyGrad.addColorStop(1,"#8a6748");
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
  if(gfx!=="low"){ stars=new THREE.Points(sgeo,new THREE.PointsMaterial({color:0xdadfe4,size:0.7,transparent:true,opacity:0.75})); scene.add(stars); }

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
    if(gfx!=="low"){
      const tuftMat=new THREE.MeshStandardMaterial({color:0x3a8f3a,roughness:1});
      for(let i=0;i<200;i++){
        const tuft=new THREE.Mesh(new THREE.ConeGeometry(.3,.8,4),tuftMat);
        const ang=Math.random()*Math.PI*2,rad=10+Math.random()*160;
        tuft.position.set(Math.cos(ang)*rad,.4,Math.sin(ang)*rad);scene.add(tuft);
      }
    }
  } else {
    // === BUILDINGS MODE: shops, towers, bridges, asphalt roads, grass ===
    const asphalt = (() => {
      const c = document.createElement("canvas"); c.width = 512; c.height = 512;
      const x = c.getContext("2d");
      // Base dark asphalt
      x.fillStyle = "#1b1e23"; x.fillRect(0,0,512,512);
      // Fine grain noise (many small dots — reads as real asphalt at distance)
      for (let i=0;i<12000;i++){
        const g = 25 + Math.random()*35;
        x.fillStyle = `rgba(${g},${g+2},${g+6},${0.25+Math.random()*0.35})`;
        x.fillRect(Math.random()*512, Math.random()*512, 1.5, 1.5);
      }
      // Tire wear — two darker bands along the road
      x.fillStyle = "rgba(0,0,0,0.18)";
      x.fillRect(140, 0, 50, 512);
      x.fillRect(322, 0, 50, 512);
      // Center yellow dashed line
      x.fillStyle = "rgba(220,180,60,0.85)";
      for (let y=0; y<512; y+=64) x.fillRect(250, y, 12, 40);
      // Edge white lines
      x.fillStyle = "rgba(210,210,210,0.55)";
      x.fillRect(8, 0, 4, 512);
      x.fillRect(500, 0, 4, 512);
      // Occasional cracks / patches
      for (let i=0;i<8;i++){
        x.strokeStyle = `rgba(0,0,0,${0.3+Math.random()*0.3})`;
        x.lineWidth = 1.5;
        x.beginPath();
        const cx = Math.random()*512, cy = Math.random()*512;
        x.moveTo(cx, cy);
        x.lineTo(cx + (Math.random()-0.5)*80, cy + (Math.random()-0.5)*80);
        x.stroke();
      }
      const t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(1, 12);  // 12 repeats along the road segment
      t.anisotropy = 8;
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphalt,
      roughness: gfx==="veryhigh" ? 0.32 : 0.85,   // wet sheen on veryhigh
      metalness: gfx==="veryhigh" ? 0.55 : 0.15,
      envMapIntensity: gfx==="veryhigh" ? 1.6 : 0.6
    });

    // 4 radial asphalt roads
    for (let i=0;i<4;i++){
      const ang = (i/4)*Math.PI*2;
      const road = new THREE.Mesh(new THREE.PlaneGeometry(13, 460), roadMat);
      road.rotation.x = -Math.PI/2;
      road.rotation.z = ang;
      road.position.set(Math.sin(ang)*240, 0.02, -Math.cos(ang)*240);
      road.receiveShadow = (gfx==="veryhigh");
      scene.add(road);
    }
    // roundabout island grass
    const island = new THREE.Mesh(new THREE.CircleGeometry(14, 32), new THREE.MeshStandardMaterial({color:0x2e7d32, roughness:1}));
    island.rotation.x = -Math.PI/2; island.position.y = 0.03; scene.add(island);

    // Shops + towers + bridges
    const towerMats = [0x9ca3af,0x6b7280,0x4b5563,0x374151,0x7d8590].map(c => new THREE.MeshStandardMaterial({color:c, roughness:.8, metalness:.25}));
    const shopMats  = [0xf97316,0x16a3a3,0x8b5cf6,0xfbbf24].map(c => new THREE.MeshStandardMaterial({color:c, roughness:.5, metalness:.2}));
    const glassMat  = new THREE.MeshStandardMaterial({color:0x93c5fd, transparent:true, opacity:.55, roughness:.1, metalness:.6});

    for (let i=0;i<50;i++){
      const ang = Math.random()*Math.PI*2;
      const rad = 40 + Math.random()*230;
      const px = Math.cos(ang)*rad, pz = Math.sin(ang)*rad;

      if (i % 5 === 0){
        // Shop with awning + glass front
        const w = 8 + Math.random()*6, d = 7 + Math.random()*4, h = 5 + Math.random()*3;
        const shop = new THREE.Group();
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), towerMats[i%towerMats.length]);
        body.position.y = h/2; shop.add(body);
        const awning = new THREE.Mesh(new THREE.BoxGeometry(w+0.6, 0.4, 1.6), shopMats[i%shopMats.length]);
        awning.position.set(0, h-0.4, d/2+0.6); shop.add(awning);
        const front = new THREE.Mesh(new THREE.BoxGeometry(w-1.4, h-1.6, 0.1), glassMat);
        front.position.set(0, h/2-0.3, d/2+0.05); shop.add(front);
        shop.position.set(px, 0, pz);
        shop.castShadow = (gfx==="veryhigh"); shop.receiveShadow = (gfx==="veryhigh");
        scene.add(shop);
      } else if (i % 11 === 0){
        // Bridge over road gap
        const bridge = new THREE.Group();
        const deck = new THREE.Mesh(new THREE.BoxGeometry(20, 0.6, 14), new THREE.MeshStandardMaterial({color:0x4b5563, roughness:.6, metalness:.4}));
        deck.position.y = 9; bridge.add(deck);
        for (const sx of [-8.5, 8.5]){
          const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.0, 9, 8), new THREE.MeshStandardMaterial({color:0x374151, roughness:.7}));
          pillar.position.set(sx, 4.5, 0); bridge.add(pillar);
        }
        const rail1 = new THREE.Mesh(new THREE.BoxGeometry(20, 1.0, 0.3), new THREE.MeshStandardMaterial({color:0xd1d5db, roughness:.4, metalness:.6}));
        rail1.position.set(0, 9.9, 6.8); bridge.add(rail1);
        const rail2 = rail1.clone(); rail2.position.z = -6.8; bridge.add(rail2);
        bridge.position.set(px, 0, pz);
        bridge.rotation.y = Math.random()*Math.PI;
        bridge.castShadow = (gfx==="veryhigh");
        scene.add(bridge);
      } else {
        // Tower with rooftop + window bands
        const w = 8 + Math.random()*10, d = 8 + Math.random()*10, h = 14 + Math.random()*46;
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), towerMats[i%towerMats.length]);
        b.position.set(px, h/2, pz);
        b.castShadow = (gfx==="veryhigh"); b.receiveShadow = (gfx==="veryhigh");
        scene.add(b);
        // rooftop cap
        const cap = new THREE.Mesh(new THREE.BoxGeometry(w+1.2, 0.6, d+1.2), new THREE.MeshStandardMaterial({color:0x1f2937, roughness:.7}));
        cap.position.set(px, h+0.3, pz); scene.add(cap);
        // Realistic window grid texture instead of neon ring (only medium+)
        if (gfx !== "low" && gfx !== "medium"){
          // subtle warm interior light — very muted, no emissive
          const band = new THREE.Mesh(new THREE.BoxGeometry(w+0.05, 0.8, d+0.05), new THREE.MeshStandardMaterial({color:0x9c8a6e, roughness:0.6, metalness:0.2}));
          band.position.set(px, h*0.5, pz); scene.add(band);
        }
      }
    }
    // Grass tufts along the grass patches (not the roads)
    // Street lamps along each road
    const lampMat = new THREE.MeshStandardMaterial({color:0x1f2937, roughness:.6, metalness:.6});
    const lampBulbMat = new THREE.MeshStandardMaterial({color:0xfff4cc, emissive:0xffe066, emissiveIntensity:2.0});
    for (let i=0;i<4;i++){
      const ang = (i/4)*Math.PI*2 + Math.PI/4;
      for (let r=30; r<300; r+=40){
        const lx = Math.sin(ang)*r, lz = -Math.cos(ang)*r;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.15,0.2,7,6), lampMat);
        pole.position.set(lx+Math.cos(ang)*8, 3.5, lz+Math.sin(ang)*8);
        scene.add(pole);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.4,8,8), lampBulbMat);
        bulb.position.set(lx+Math.cos(ang)*8, 7, lz+Math.sin(ang)*8);
        scene.add(bulb);
      }
    }
    const tuftMat = new THREE.MeshStandardMaterial({color:0x3a8f3a, roughness:1});
    for (let i=0;i<240;i++){
      const ang = Math.random()*Math.PI*2, rad = 18 + Math.random()*200;
      const tx = Math.cos(ang)*rad, tz = Math.sin(ang)*rad;
      // keep off the 4 roads (within 8m of any cardinal line)
      if (Math.abs(tx) < 8 || Math.abs(tz) < 8) continue;
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.9, 4), tuftMat);
      tuft.position.set(tx, 0.45, tz); scene.add(tuft);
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
  const coinGeo=new THREE.CylinderGeometry(0.42,0.42,0.10,24,1,false);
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
  const glowMat=new THREE.SpriteMaterial({map:glowTex,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,opacity:0.55});
  const _coinCount=(gfx==="low"?10:gfx==="medium"?20:40);
  for(let i=0;i<_coinCount;i++){
    const coin=new THREE.Group();
    const body=new THREE.Mesh(coinGeo,coinMats);
    body.rotation.x=Math.PI/2; // face camera
    body.castShadow=(gfx==="veryhigh");
    coin.add(body);
    const glow=new THREE.Sprite(glowMat);
    glow.scale.set(1.3,1.3,1);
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
    if(sunsetF>0.3)_sunColor.setHSL(0.06,0.85,0.55);
    else if(dayF>0.3)_sunColor.setHSL(0.14,0.3,0.95);
    else _sunColor.setHSL(0.6,0.4,0.3);
    sun.color.copy(_sunColor);
  }
  if(hemi){hemi.intensity=(0.3+dayF*0.8)*brightness;hemi.color.setHSL(0.6,0.5,0.1+dayF*0.55);}
  if(sunsetF>0.35)_skyColor.setHSL(0.05,0.7,0.25);
  else if(dayF>0.4)_skyColor.setHSL(0.58,0.75,0.55);
  else _skyColor.setHSL(0.62,0.6,0.05);
  if(scene.background&&scene.background.setHSL)scene.background.copy(_skyColor);else scene.background=_skyColor;
  if(scene.fog)scene.fog.color.copy(_skyColor);
  if(skyDome){
    skyDome.visible=true;
    if(sunsetF>0.35)_domeColor.setHSL(0.05,0.7,0.25);
    else if(dayF>0.4)_domeColor.setHSL(0.58,0.75,0.65);
    else _domeColor.setHSL(0.62,0.6,0.08);
    if(skyDome.material.color)skyDome.material.color.copy(_domeColor);
  }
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
export function getCoinPickups(){return coinPickups;}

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
    // Sharper throttle + brake with engine braking
    if(throttle>0)forwardSpeed+=carSpecs.accel*(nitroOn?1.8:1)*dt;
    if(braking>0)forwardSpeed-=(forwardSpeed>.5?44:16)*dt;
    if(!throttle&&!braking)forwardSpeed*=Math.pow(.52,dt);
    forwardSpeed=Math.max(-12,Math.min(carSpecs.topSpeed*(nitroOn?1.35:1),forwardSpeed));
    // Speed-sensitive steering: tight at low speed, stable at high
    const sf=Math.min(1,Math.abs(forwardSpeed)/4.5);
    const highSpeedDamp=1/(1+Math.abs(forwardSpeed)*0.025);
    const drift=Math.abs(lateralSpeed)>2.4||(braking>0&&Math.abs(forwardSpeed)>8&&Math.abs(steerNorm)>.3);
    const turnRate=-(drift?carSpecs.driftTurn:carSpecs.turnRate)*steerNorm*sf*highSpeedDamp*(forwardSpeed>=-.2?1:-1);
    carState.heading+=turnRate*dt;
    // Stronger lateral grip when not drifting so cornering is crisp
    lateralSpeed*=Math.exp(-(drift?carSpecs.driftGrip:carSpecs.grip*1.25)*dt);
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
    if(viewMode===0){camera.position.set(0,0.02,-0.1);camera.rotation.set(-0.01,0,0);}
    else if(viewMode===1){camera.position.set(0,2.4,6.5);camera.rotation.set(-0.18,0,0);}
    else{camera.position.set(0,14,0.01);camera.rotation.set(-Math.PI/2,0,0);}
    camera.rotation.z=-lateralSpeed*.012;
    camera.fov=68+Math.min(10,carState.speed*.22);camera.updateProjectionMatrix();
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
    _todTimer+=dt; if(_todTimer>0.25){ _todTimer=0; updateTimeOfDay(timeOfDay); }
    const kmh=Math.round(carState.speed*3.6);const el=document.getElementById("speed-readout");if(el)el.textContent=`${kmh} km/h`;
    if(window.__updateMinimap)window.__updateMinimap(carState.x,carState.z,carState.heading);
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
