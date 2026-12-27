import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
let lookYaw = 0, lookPitch = 0, lookId = null, lookX = 0, lookY = 0, lastTap = 0;
addEventListener("pointerdown", (e) => {
  if (e.target.id !== "game-canvas" || lookId !== null) return;
  lookId = e.pointerId; lookX = e.clientX; lookY = e.clientY;
  const now = Date.now();
  if (now - lastTap < 300) { lookYaw = 0; lookPitch = 0; }
  lastTap = now;
});
addEventListener("pointermove", (e) => {
  if (e.pointerId !== lookId) return;
  lookYaw -= (e.clientX - lookX) * 0.005;
  lookPitch = Math.max(-0.5, Math.min(0.3, lookPitch - (e.clientY - lookY) * 0.003));
  lookX = e.clientX; lookY = e.clientY;
});
const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
addEventListener("pointerup", endLook);
addEventListener("pointercancel", endLook);
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { createTerrain } from "./terrain.js";
import { createTraffic } from "./traffic.js";
import { CAR_CATALOG } from "./cars.js";
import { buildCarModel } from "./car3d.js";

let renderer, scene, camera, carRig, carModel, terrain, traffic, sun, hemi;
let moon, skyDome = null, sunMesh = null, moonMesh = null, stars = null;
let composer = null, pmrem = null, envTex = null, bloomPass = null;
let coinsGroup = null, coinPickups = [];
let carId = "default";
let upgrades = {};
let carState = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: 0, speed: 0, lateral: 0, springY: 0, springV: 0 };
let isDriving = false, paused = false, gasHeld = false, brakeHeld = false, steer = 0, nitroOn = false;
let lastT = 0, gfx = "low", brightness = 1, saveCb = null, saveTimer = 0;
let carSpecs = { topSpeed: 42, accel: 28, grip: 7.5, driftGrip: 2.4, turnRate: 2.15, driftTurn: 2.65, spring: 1.0, suspension: 1.0, nitro: 1.0 };
let nitro = 1.0, viewMode = 0, timeOfDay = 0.5, envMode = "jungle";
let onCoin = null, onNitro = null, coinCount = 0;

const _skyColor = new THREE.Color();
const _sunColor = new THREE.Color();
const _domeColor = new THREE.Color();
let _todTimer = 0;
let _nightFactor = 0;

export function initEngine(canvas, opts) {
  gfx = opts.gfx || "low";
  brightness = opts.brightness || 1;
  saveCb = opts.saveCb || null;
  onCoin = opts.onCoin || null;
  onNitro = opts.onNitro || null;
  viewMode = opts.viewMode || 0;
  timeOfDay = opts.timeOfDay !== undefined ? opts.timeOfDay : 0.5;
  envMode = opts.envMode || "jungle";
  carId = opts.carId || "default";
  upgrades = opts.upgrades || {};
  if (opts.specs) carSpecs = { ...carSpecs, ...opts.specs };
  nitro = 1.0; nitroOn = false; coinCount = 0; paused = false; isDriving = false;

  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "default" });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, gfx === "low" ? 0.75 : gfx === "medium" ? 1.0 : gfx === "high" ? 1.25 : 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05 * brightness;
  renderer.shadowMap.enabled = (gfx === "veryhigh");
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x161b22, gfx === "low" ? 0.006 : 0.0032);
  camera = new THREE.PerspectiveCamera(68, innerWidth / innerHeight, 0.1, 1400);
  carRig = new THREE.Group();
  carRig.add(camera);
  scene.add(carRig);

  const carDef = CAR_CATALOG[carId] || CAR_CATALOG.default;
  carModel = buildCarModel(carDef, upgrades);
  carRig.add(carModel);

  if (gfx === "veryhigh" || gfx === "high") {
    pmrem = new THREE.PMREMGenerator(renderer);
    envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
  }

  hemi = new THREE.HemisphereLight(0xc7d6ea, 0x1a1d18, 0.85 * brightness);
  scene.add(hemi);

  sun = new THREE.DirectionalLight(0xfff1dc, gfx === "veryhigh" ? 3.2 : 2.0);
  sun.position.set(60, 90, 40);
  if (gfx === "veryhigh") {
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 320;
    sun.shadow.camera.left = -85;
    sun.shadow.camera.right = 85;
    sun.shadow.camera.top = 85;
    sun.shadow.camera.bottom = -85;
    sun.shadow.bias = -0.0005;
  }
  scene.add(sun);
  scene.add(sun.target);

  // Sky dome
  const skyCanvas = document.createElement("canvas");
  skyCanvas.width = 512; skyCanvas.height = 512;
  const sctx = skyCanvas.getContext("2d");
  const skyGrad = sctx.createLinearGradient(0, 0, 0, 512);
  skyGrad.addColorStop(0, "#141b26");
  skyGrad.addColorStop(0.5, "#2b3a4a");
  skyGrad.addColorStop(0.82, "#6b4a3a");
  skyGrad.addColorStop(1, "#8a6748");
  sctx.fillStyle = skyGrad;
  sctx.fillRect(0, 0, 512, 512);
  skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(600, 32, 16),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(skyCanvas), side: THREE.BackSide, depthWrite: false, fog: false })
  );
  scene.add(skyDome);

  sunMesh = new THREE.Mesh(new THREE.SphereGeometry(12, 20, 20), new THREE.MeshBasicMaterial({ color: 0xf5e6c8, fog: false }));
  scene.add(sunMesh);
  moonMesh = new THREE.Mesh(new THREE.SphereGeometry(9, 20, 20), new THREE.MeshBasicMaterial({ color: 0xc8d0dc, fog: false }));
  scene.add(moonMesh);

  if (gfx !== "low") {
    const sgeo = new THREE.BufferGeometry();
    const sv = [];
    for (let i = 0; i < 600; i++) {
      const r = 520, th = Math.random() * Math.PI * 2, ph = Math.random() * Math.PI * 0.45;
      sv.push(Math.cos(th) * Math.sin(ph) * r, Math.cos(ph) * r, Math.sin(th) * Math.sin(ph) * r);
    }
    sgeo.setAttribute("position", new THREE.Float32BufferAttribute(sv, 3));
    stars = new THREE.Points(sgeo, new THREE.PointsMaterial({ color: 0xd8dde4, size: 0.75, transparent: true, opacity: 0.75, fog: false }));
    scene.add(stars);
  }

  if (envMode === "jungle") {
    const ringMat = new THREE.MeshStandardMaterial({ color: 0x323840, roughness: 0.95 });
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const h = 70 + (i % 3) * 30;
      const m = new THREE.Mesh(new THREE.ConeGeometry(80, h, 6), ringMat);
      m.position.set(Math.cos(ang) * 480, h / 2 - 10, Math.sin(ang) * 480);
      scene.add(m);
    }
  }

  terrain = createTerrain(scene, opts.originLat, opts.originLng, envMode, gfx);
  traffic = createTraffic(scene, envMode === "buildings" ? gfx : "off", envMode);

  // Coins
  coinsGroup = new THREE.Group();
  scene.add(coinsGroup);
  coinPickups = [];
  const coinGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.1, 24, 1, false);
  const coinMat = new THREE.MeshStandardMaterial({
    color: 0xc9a95c, metalness: 0.9, roughness: 0.25, emissive: 0x2a1f08, emissiveIntensity: 0.4
  });
  const coinCountPerPreset = gfx === "low" ? 10 : gfx === "medium" ? 20 : 40;
  for (let i = 0; i < coinCountPerPreset; i++) {
    const coin = new THREE.Group();
    const body = new THREE.Mesh(coinGeo, coinMat);
    body.rotation.x = Math.PI / 2;
    body.castShadow = (gfx === "veryhigh");
    coin.add(body);
    coin.position.set((Math.random() - 0.5) * 260, 1.2, (Math.random() - 0.5) * 260);
    coin.userData = { collected: false, sparkle: Math.random() * Math.PI * 2 };
    coinsGroup.add(coin);
    coinPickups.push(coin);
  }

  if (gfx === "veryhigh") {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.4, 0.85);
    composer.addPass(bloomPass);
    composer.addPass(new OutputPass());
    composer.addPass(new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: `varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform sampler2D tDiffuse; varying vec2 v;
        void main(){
          vec3 c=texture2D(tDiffuse,v).rgb;
          float l=dot(c,vec3(.299,.587,.114));
          c=mix(vec3(l),c,.92);
          c+=vec3(-.012,.008,.022)*(1.0-smoothstep(0.0,.5,l));
          c+=vec3(.025,.010,-.018)*smoothstep(.5,1.0,l);
          c=mix(c,c*c*(3.0-2.0*c),.18);
          c*=1.0-.35*smoothstep(.35,.85,distance(v,vec2(.5)));
          gl_FragColor=vec4(c,1.0);
        }`
    }));
    document.body.classList.add("gfx-veryhigh");
  } else {
    document.body.classList.remove("gfx-veryhigh");
  }

  if (opts.startX !== undefined) {
    carState.x = opts.startX;
    carState.z = opts.startZ;
    carState.heading = opts.startHeading || 0;
  }
  carState.y = 0;
  carRig.position.set(carState.x, 0.05, carState.z);
  carRig.rotation.y = carState.heading;
  updateTimeOfDay(timeOfDay);
  updateCameraForView();
  return { renderer, scene, camera };
}

export async function preloadStart(onProgress) {
  if (terrain && terrain.preload) {
    await terrain.preload(carState.x, carState.z, carState.heading, (pct, msg) => {
      if (onProgress) onProgress(pct, msg);
    });
    // Auto-snap to nearest real OSM road if no saved position was provided
    if (terrain.snapToRoad && carState._snapOnStart) {
      const snapped = terrain.snapToRoad(carState.x, carState.z, 120);
      if (snapped) {
        carState.x = snapped.x;
        carState.z = snapped.z;
        carState.heading = snapped.heading;
        carRig.position.set(carState.x, 0.05, carState.z);
        carRig.rotation.y = carState.heading;
      }
    }
  }
  if (onProgress) onProgress(97, "Preparing car & traffic...");
  updateCameraForView();
  if (renderer && scene && camera) renderer.render(scene, camera);
  return true;
}

export function setCar(newCarId, newSpecs, newUpgrades) {
  carId = newCarId || "default";
  if (newSpecs) carSpecs = { ...carSpecs, ...newSpecs };
  upgrades = newUpgrades || {};
  if (carRig && carModel) {
    carRig.remove(carModel);
    carModel.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
        else o.material.dispose();
      }
    });
    const carDef = CAR_CATALOG[carId] || CAR_CATALOG.default;
    carModel = buildCarModel(carDef, upgrades);
    carRig.add(carModel);
    updateCameraForView();
  }
  return carModel;
}

function updateCameraForView() {
  if (!camera || !carModel) return;
  const ud = carModel.userData || {};
  const hideList = ud.hideInFP || [];
  const isFP = viewMode === 0;
  for (const m of hideList) m.visible = !isFP;
  if (ud.interior) ud.interior.visible = isFP;
  if (ud.shadowBlob) ud.shadowBlob.visible = (viewMode !== 0 && gfx !== "veryhigh");

  if (viewMode === 0) {
    camera.position.set(0.56, 1.24, -0.02);
    camera.rotation.set(-0.03, 0, 0);
  } else if (viewMode === 1) {
    camera.position.set(0, 2.75, 7.2);
    camera.rotation.set(-0.2, 0, 0);
  } else {
    camera.position.set(0, 17, 0.01);
    camera.rotation.set(-Math.PI / 2, 0, 0);
  }
  camera.updateProjectionMatrix();
}

function updateTimeOfDay(t) {
  const angle = (t - 0.25) * Math.PI * 2;
  const sunHeight = Math.sin(angle);
  const dayF = Math.max(0, sunHeight);
  const sunsetF = Math.max(0, 1 - Math.abs(sunHeight)) * (t > 0.6 || t < 0.35 ? 1 : 0);
  _nightFactor = Math.max(0, 1 - dayF * 2.5);

  if (sunMesh) { sunMesh.position.set(Math.cos(angle) * 480, Math.sin(angle) * 360, -200); sunMesh.visible = sunHeight > -0.1; }
  if (moonMesh) { moonMesh.position.set(-Math.cos(angle) * 480, -Math.sin(angle) * 360, 200); moonMesh.visible = sunHeight < 0.15; }
  if (stars) stars.material.opacity = Math.max(0, 1 - dayF * 3);

  if (sun) {
    sun.position.set(Math.cos(angle) * 200, Math.sin(angle) * 220 + 25, 60);
    sun.intensity = (gfx === "veryhigh" ? 3.2 : 2.0) * (0.15 + dayF * 1.15) * brightness;
    if (sunsetF > 0.3) _sunColor.setHSL(0.06, 0.65, 0.55);
    else if (dayF > 0.3) _sunColor.setHSL(0.12, 0.25, 0.94);
    else _sunColor.setHSL(0.6, 0.3, 0.32);
    sun.color.copy(_sunColor);
  }
  if (hemi) {
    hemi.intensity = (0.28 + dayF * 0.75) * brightness;
    hemi.color.setHSL(0.58, 0.35, 0.12 + dayF * 0.55);
  }

  if (sunsetF > 0.35) _skyColor.setHSL(0.05, 0.55, 0.22);
  else if (dayF > 0.4) _skyColor.setHSL(0.58, 0.45, 0.55);
  else _skyColor.setHSL(0.62, 0.45, 0.06);

  if (scene.background && scene.background.setHSL) scene.background.copy(_skyColor);
  else scene.background = _skyColor;
  if (scene.fog) scene.fog.color.copy(_skyColor);

  if (skyDome) {
    skyDome.visible = true;
    if (sunsetF > 0.35) _domeColor.setHSL(0.05, 0.55, 0.25);
    else if (dayF > 0.4) _domeColor.setHSL(0.58, 0.45, 0.62);
    else _domeColor.setHSL(0.62, 0.45, 0.08);
    if (skyDome.material.color) skyDome.material.color.copy(_domeColor);
  }
}

export function setDriving(v) { isDriving = v; if (v) { lastT = performance.now(); requestAnimationFrame(loop); } }
export function setPaused(v) { paused = v; if (!v) lastT = performance.now(); }
export function setGas(v) { gasHeld = v; }
export function setBrake(v) { brakeHeld = v; }
export function setSteer(v) { steer = v; }
export function setNitro(v) { nitroOn = !!v; }
export function toggleView() { lookYaw = 0; lookPitch = 0; viewMode = (viewMode + 1) % 3; updateCameraForView(); return viewMode; }
export function setTimeOfDay(t) { timeOfDay = t; updateTimeOfDay(t); }
export function setBrightness(v) {
  brightness = v;
  if (hemi) hemi.intensity = 1.1 * v;
  if (sun) sun.intensity = (gfx === "veryhigh" ? 3.2 : 2.0) * v;
  if (renderer) renderer.toneMappingExposure = 1.05 * v;
}
export function getCarState() { return carState; }
export function getCoinPickups() { return coinPickups; }
export function getMinimapCanvas() { return terrain ? terrain.getMinimapCanvas() : null; }
export function getMinimapBounds() { return terrain ? terrain.getMinimapBounds() : null; }
export function setSnapOnStart(v) { carState._snapOnStart = !!v; }

function loop(now) {
  if (!isDriving) return;
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;

  if (!paused) {
    const throttle = gasHeld ? 1 : 0, braking = brakeHeld ? 1 : 0, steerNorm = steer / 135;
    nitroOn = nitroOn && nitro > 0.01;
    if (nitroOn && throttle > 0) nitro = Math.max(0, nitro - 0.4 * dt);
    else nitro = Math.min(1, nitro + 0.08 * dt);
    if (onNitro) onNitro(nitro);

    const fwdX = -Math.sin(carState.heading), fwdZ = -Math.cos(carState.heading);
    const rightX = Math.cos(carState.heading), rightZ = -Math.sin(carState.heading);
    let forwardSpeed = carState.vx * fwdX + carState.vz * fwdZ;
    let lateralSpeed = carState.vx * rightX + carState.vz * rightZ;

    if (throttle > 0) forwardSpeed += carSpecs.accel * (nitroOn ? 1.8 * carSpecs.nitro : 1) * Math.max(0.3, 1 - Math.pow(Math.max(0, forwardSpeed) / (carSpecs.topSpeed * 1.35), 2)) * dt;
    if (braking > 0) forwardSpeed -= (forwardSpeed > 0.5 ? 44 : 16) * dt;
    if (!throttle && !braking) forwardSpeed -= Math.sign(forwardSpeed) * Math.min(Math.abs(forwardSpeed), (2 + 0.0035 * forwardSpeed * forwardSpeed) * dt);
    forwardSpeed = Math.max(-12, Math.min(carSpecs.topSpeed * (nitroOn ? 1.35 : 1), forwardSpeed));

    const sf = Math.min(1, Math.abs(forwardSpeed) / 4.5);
    const highSpeedDamp = 1 / (1 + Math.abs(forwardSpeed) * 0.025);
    const drift = Math.abs(lateralSpeed) > 2.4 || (braking > 0 && Math.abs(forwardSpeed) > 8 && Math.abs(steerNorm) > 0.3);
    const turnRate = -(drift ? carSpecs.driftTurn : carSpecs.turnRate) * steerNorm * sf * highSpeedDamp * (forwardSpeed >= -0.2 ? 1 : -1);
    const gripLimit = (drift ? 45 : 28) / Math.max(1, Math.abs(forwardSpeed));
    const yaw = Math.max(-gripLimit, Math.min(gripLimit, turnRate));
    carState.heading += yaw * dt;
    lateralSpeed *= Math.exp(-(drift ? carSpecs.driftGrip : carSpecs.grip * 1.25) * dt);

    const nfx = -Math.sin(carState.heading), nfz = -Math.cos(carState.heading);
    const nrx = Math.cos(carState.heading), nrz = -Math.sin(carState.heading);
    carState.vx = nfx * forwardSpeed + nrx * lateralSpeed;
    carState.vz = nfz * forwardSpeed + nrz * lateralSpeed;
    carState.x += carState.vx * dt;
    carState.z += carState.vz * dt;
    carState.speed = Math.hypot(carState.vx, carState.vz);
    carState.lateral = lateralSpeed;

    const targetSpring = (throttle ? 0.07 : 0) - (braking ? 0.11 : 0) + Math.abs(lateralSpeed) * 0.014;
    const k = 22 * carSpecs.spring, damp = 6.5 * carSpecs.suspension;
    carState.springV += ((targetSpring - carState.springY) * k - carState.springV * damp) * dt;
    carState.springY += carState.springV * dt;
    carState.y = carState.springY;

    carRig.position.set(carState.x, 0.05 + carState.springY, carState.z);
    carRig.rotation.y = carState.heading;
    const gForce = (forwardSpeed - (carState.prevSpeed || 0)) / Math.max(dt, 0.001);
    carState.prevSpeed = forwardSpeed;
    const pitchT = Math.max(-0.04, Math.min(0.03, gForce * 0.0016));
    const rollT = Math.max(-0.06, Math.min(0.06, -yaw * forwardSpeed * 0.0028));
    carState.pitchV = (carState.pitchV || 0) + ((pitchT - (carState.pitch || 0)) * 60 - (carState.pitchV || 0) * 9) * dt;
    carState.pitch = (carState.pitch || 0) + carState.pitchV * dt;
    carState.rollV = (carState.rollV || 0) + ((rollT - (carState.roll || 0)) * 55 - (carState.rollV || 0) * 8) * dt;
    carState.roll = (carState.roll || 0) + carState.rollV * dt;
    if (carModel) { carModel.rotation.x = carState.pitch; carModel.rotation.z = carState.roll; }

    if (carModel && carModel.userData) {
      const ud = carModel.userData;
      if (ud.wheels) {
        const roll = (forwardSpeed / 0.45) * dt;
        for (const w of ud.wheels) {
          if (w.userData.isFront) w.rotation.y = steerNorm * 0.45;
          if (w.userData.spin) w.userData.spin.rotation.x += roll;
        }
      }
      if (ud.steeringWheel) ud.steeringWheel.rotation.z = -steer * (Math.PI / 180) * 1.2;
      if (ud.nitroFlames) {
        const show = nitroOn && throttle > 0;
        for (const f of ud.nitroFlames) {
          f.visible = show;
          if (show) f.scale.set(1 + Math.sin(now * 0.04) * 0.15, 1 + Math.sin(now * 0.05) * 0.2, 1);
        }
      }
      if (ud.headlights) {
        const hlIntensity = _nightFactor > 0.35 ? 2.4 : 0.8;
        for (const hl of ud.headlights) hl.intensity = hlIntensity;
      }
    }

    if (viewMode === 0) {
      camera.position.set(0.56, 1.24, -0.02);
      camera.rotation.set(-0.03 + lookPitch, lookYaw, -lateralSpeed * 0.01, "YXZ");
    } else if (viewMode === 1) {
      camera.position.set(0, 2.75, 7.2);
      camera.position.set(Math.sin(lookYaw) * 7.2, 2.75 - lookPitch * 6, Math.cos(lookYaw) * 7.2);
      camera.rotation.set(-0.2 + lookPitch * 0.7, lookYaw, -lateralSpeed * 0.01, "YXZ");
    } else {
      camera.position.set(0, 17, 0.01);
      camera.rotation.set(-Math.PI / 2, 0, 0);
    }
    camera.fov = 68 + Math.min(10, carState.speed * 0.22);
    camera.updateProjectionMatrix();

    terrain.update(carState.x, carState.z, carState.heading, camera, dt);
    traffic.update(dt, carState.x, carState.z);

    for (const c of coinPickups) {
      const distC = Math.hypot(c.position.x - carState.x, c.position.z - carState.z);
      if (c.userData.collected) {
        if (distC > 300) {
          c.userData.collected = false; c.visible = true;
          c.position.set(carState.x + (Math.random() - 0.5) * 260, 1.2, carState.z + (Math.random() - 0.5) * 260);
        }
        continue;
      }
      c.rotation.y += dt * 4.5;
      c.position.y = 1.2 + Math.sin(now * 0.004 + c.userData.sparkle) * 0.16;
      if (distC < 2.6) {
        c.userData.collected = true; c.visible = false; coinCount++;
        if (onCoin) onCoin(coinCount);
      }
    }

    _todTimer += dt;
    if (_todTimer > 0.25) { _todTimer = 0; updateTimeOfDay(timeOfDay); }

    const kmh = Math.round(carState.speed * 3.6);
    const el = document.getElementById("speed-readout");
    if (el) el.textContent = `${kmh} km/h`;
    if (window.__updateMinimap) window.__updateMinimap(carState.x, carState.z, carState.heading);

    saveTimer += dt;
    if (saveTimer > 2 && saveCb) {
      saveTimer = 0;
      saveCb({ x: carState.x, z: carState.z, heading: carState.heading });
    }
  }

  if (gfx === "veryhigh" && composer) composer.render();
  else renderer.render(scene, camera);

  requestAnimationFrame(loop);
}

export function resize() {
  if (!renderer) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  if (composer) composer.setSize(innerWidth, innerHeight);
}

document.addEventListener("fullscreenchange", () => {
  try { resize(); renderer.render(scene, camera); } catch (_) {}
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && isDriving) {
    lastT = performance.now();
    if (!paused) requestAnimationFrame(loop);
  }
});
