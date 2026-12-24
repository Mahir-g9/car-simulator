import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

let renderer, scene, camera, carGroup, wheels = [], pmrem, envTex;
let carState = { yaw: 0.6, targetYaw: 0.6, x: 0, targetX: 0, z: 0, targetZ: 0, dragging: false, lastX: 0, lastY: 0 };
let raf = null, mounted = false;

export function mountGarage(canvas, carDef, options = {}) {
  const gfx = options.gfx || "medium";
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0e1416);

    camera = new THREE.PerspectiveCamera(45, 1, 0.1, 120);
    camera.position.set(0, 2.2, 7.5);
    camera.lookAt(0, 0.9, 0);

    pmrem = new THREE.PMREMGenerator(renderer);
    envTex = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
    scene.environment = envTex;
  }

  // Build room once
  if (!scene.userData.roomBuilt) {
    buildGarageRoom(scene);
    scene.userData.roomBuilt = true;
  }

  // Rebuild car
  if (carGroup) {
    scene.remove(carGroup);
    carGroup.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
  carGroup = buildCar(carDef);
  carGroup.position.set(0, 0.02, 0);
  scene.add(carGroup);
  // Reset drag state so a fresh car starts centered
  carState.x = 0; carState.targetX = 0;
  carState.z = 0; carState.targetZ = 0;
  carState.yaw = 0.6; carState.targetYaw = 0.6;
  carState.dragging = false;

  // Controls: drag rotates the CAR and slides it with the finger
  const onDown = (e) => {
    carState.dragging = true;
    carState.lastX = e.clientX;
    carState.lastY = e.clientY;
    canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    if (!carState.dragging) return;
    const dx = e.clientX - carState.lastX;
    const dy = e.clientY - carState.lastY;
    carState.lastX = e.clientX;
    carState.lastY = e.clientY;
    // Rotate the car (horizontal drag)
    carState.targetYaw += dx * 0.012;
    // Slide the car on the floor (vertical + horizontal drag)
    carState.targetX += dx * 0.005;
    carState.targetZ += dy * 0.005;
    // Clamp so it does not leave the garage floor
    carState.targetX = Math.max(-3.5, Math.min(3.5, carState.targetX));
    carState.targetZ = Math.max(-3.5, Math.min(3.5, carState.targetZ));
  };
  const onUp = () => { carState.dragging = false; };

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onUp);

  resizeGarage(canvas);
  mounted = true;
  setTimeout(()=>resizeGarage(canvas), 60);
  setTimeout(()=>resizeGarage(canvas), 250);
  window.addEventListener("resize", ()=>resizeGarage(canvas));
  if (!raf) {
    let last = performance.now();
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!mounted) return;

      // Smooth car transform (drag-driven) with gentle idle spin
      carState.yaw += (carState.targetYaw - carState.yaw) * Math.min(1, dt * 8);
      carState.x += (carState.targetX - carState.x) * Math.min(1, dt * 8);
      carState.z += (carState.targetZ - carState.z) * Math.min(1, dt * 8);
      if (!carState.dragging) carState.targetYaw += dt * 0.15;

      // Camera stays fixed; the CAR rotates + slides
      const t = now * 0.001;
      carGroup.position.set(carState.x, 0.02 + Math.sin(t * 1.5) * 0.008, carState.z);
      carGroup.rotation.y = carState.yaw;

      for (const w of wheels) w.rotation.x += dt * 0.4;

      // Update canvas size if changed
      const parent = canvas.parentElement;
      if (parent && (canvas.width !== parent.clientWidth * renderer.getPixelRatio() || canvas.height !== parent.clientHeight * renderer.getPixelRatio())) {
        resizeGarage(canvas);
      }
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);
  }
}

export function unmountGarage(canvas) {
  mounted = false;
  if (raf) { cancelAnimationFrame(raf); raf = null; }
}

function resizeGarage(canvas) {
  if (!renderer || !camera) return;
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  if (w < 10 || h < 10) return;
  renderer.setSize(w, h, false);
  canvas.width = Math.floor(w * renderer.getPixelRatio());
  canvas.height = Math.floor(h * renderer.getPixelRatio());
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function buildGarageRoom(scene) {
  // Floor - polished concrete with subtle checker
  const floorGeo = new THREE.PlaneGeometry(24, 24, 1, 1);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x1a1f2b, roughness: 0.28, metalness: 0.6 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // Checker tiles on floor
  const tileMatA = new THREE.MeshStandardMaterial({ color: 0x151a24, roughness: 0.35, metalness: 0.5 });
  const tileMatB = new THREE.MeshStandardMaterial({ color: 0x222938, roughness: 0.25, metalness: 0.6 });
  for (let x = -6; x < 6; x += 2) {
    for (let z = -6; z < 6; z += 2) {
      const tile = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), ((x + z) / 2) % 2 === 0 ? tileMatA : tileMatB);
      tile.rotation.x = -Math.PI / 2;
      tile.position.set(x, 0.001, z);
      tile.receiveShadow = true;
      scene.add(tile);
    }
  }

  // Back wall
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a3142, roughness: 0.85, metalness: 0.05 });
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(24, 8), wallMat);
  backWall.position.set(0, 4, -6);
  backWall.receiveShadow = true;
  scene.add(backWall);

  // Left / right walls
  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(24, 8), wallMat);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-6, 4, 0);
  leftWall.receiveShadow = true;
  scene.add(leftWall);

  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(24, 8), wallMat);
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.position.set(6, 4, 0);
  rightWall.receiveShadow = true;
  scene.add(rightWall);

  // Ceiling
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(24, 24), new THREE.MeshStandardMaterial({ color: 0x121722, roughness: 0.9 }));
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 6;
  scene.add(ceiling);

  // Window on back wall (with sky-view plane)
  const windowFrameMat = new THREE.MeshStandardMaterial({ color: 0x0f1115, roughness: 0.4, metalness: 0.7 });
  const frameW = 6, frameH = 2.6;
  const frameThickness = 0.12;
  const windowZ = -5.94, windowY = 3.4;

  const topFrame = new THREE.Mesh(new THREE.BoxGeometry(frameW, frameThickness, 0.1), windowFrameMat);
  topFrame.position.set(0, windowY + frameH / 2, windowZ);
  scene.add(topFrame);

  const botFrame = new THREE.Mesh(new THREE.BoxGeometry(frameW, frameThickness, 0.1), windowFrameMat);
  botFrame.position.set(0, windowY - frameH / 2, windowZ);
  scene.add(botFrame);

  const leftFrame = new THREE.Mesh(new THREE.BoxGeometry(frameThickness, frameH, 0.1), windowFrameMat);
  leftFrame.position.set(-frameW / 2, windowY, windowZ);
  scene.add(leftFrame);

  const rightFrame = new THREE.Mesh(new THREE.BoxGeometry(frameThickness, frameH, 0.1), windowFrameMat);
  rightFrame.position.set(frameW / 2, windowY, windowZ);
  scene.add(rightFrame);

  const midFrameV = new THREE.Mesh(new THREE.BoxGeometry(0.08, frameH, 0.08), windowFrameMat);
  midFrameV.position.set(0, windowY, windowZ);
  scene.add(midFrameV);
  const midFrameH = new THREE.Mesh(new THREE.BoxGeometry(frameW, 0.08, 0.08), windowFrameMat);
  midFrameH.position.set(0, windowY, windowZ);
  scene.add(midFrameH);

  // Window sky gradient plane (canvas texture)
  const skyCanvas = document.createElement("canvas");
  skyCanvas.width = 256; skyCanvas.height = 256;
  const sctx = skyCanvas.getContext("2d");
  const grad = sctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#0b1a3a");
  grad.addColorStop(0.55, "#1e3a6e");
  grad.addColorStop(0.8, "#d96d49");
  grad.addColorStop(1, "#f4b15a");
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 256, 256);
  // Stars
  sctx.fillStyle = "rgba(255,255,255,0.85)";
  for (let i = 0; i < 60; i++) {
    sctx.fillRect(Math.random() * 256, Math.random() * 150, 1.4, 1.4);
  }
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  const skyPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(frameW - 0.2, frameH - 0.2),
    new THREE.MeshBasicMaterial({ map: skyTex })
  );
  skyPlane.position.set(0, windowY, windowZ - 0.06);
  scene.add(skyPlane);

  // Window glow light
  const windowLight = new THREE.RectAreaLight ? new THREE.RectAreaLight(0x88aaff, 1.2, frameW, frameH) : null;
  if (windowLight) {
    windowLight.position.set(0, windowY, windowZ + 0.2);
    windowLight.lookAt(0, windowY, 0);
    scene.add(windowLight);
  } else {
    const glow = new THREE.PointLight(0x88aaff, 1.2, 14, 2);
    glow.position.set(0, windowY, windowZ + 0.5);
    scene.add(glow);
  }

  // Garage door on right wall
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x3a4256, roughness: 0.4, metalness: 0.5 });
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.15, 4.2, 6), doorMat);
  door.position.set(5.88, 2.1, -1);
  scene.add(door);

  // Door horizontal slats
  for (let i = 0; i < 5; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 5.9), new THREE.MeshStandardMaterial({ color: 0x0f1115, roughness: 0.5 }));
    slat.position.set(5.88, 0.5 + i * 0.85, -1);
    scene.add(slat);
  }

  // Tool shelf on left wall
  const shelfMat = new THREE.MeshStandardMaterial({ color: 0x5D3C25, roughness: 0.8 });
  for (let i = 0; i < 3; i++) {
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.08, 4), shelfMat);
    shelf.position.set(-5.75, 1.2 + i * 0.9, -1.5);
    shelf.castShadow = true;
    scene.add(shelf);
  }
  // Toolbox on shelf
  const toolbox = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.35, 0.9), new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.5, metalness: 0.4 }));
  toolbox.position.set(-5.7, 1.45, -1.8);
  scene.add(toolbox);
  const tireStack = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.14, 10, 20), new THREE.MeshStandardMaterial({ color: 0x090a0d, roughness: 0.85 }));
    tire.rotation.x = Math.PI / 2;
    tire.position.set(-5.3, 0.2 + i * 0.25, 2);
    tireStack.add(tire);
  }
  scene.add(tireStack);

  // Ceiling light strips
  for (let i = -1; i <= 1; i++) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.05, 5), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2 }));
    strip.position.set(i * 3, 5.9, 0);
    scene.add(strip);
  }

  // Lighting
  const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x0e1416, 0.55);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(4, 7, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 30;
  key.shadow.camera.left = -8;
  key.shadow.camera.right = 8;
  key.shadow.camera.top = 8;
  key.shadow.camera.bottom = -8;
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x38bdf8, 1.4);
  rim.position.set(-5, 4, -4);
  scene.add(rim);

  const warm = new THREE.PointLight(0xffb066, 0.9, 10, 2);
  warm.position.set(0, 4, 3);
  scene.add(warm);
}

function buildCar(carDef) {
  const g = new THREE.Group();

  const paletteMap = {
    default: 0x22c55e,
    hatch: 0x38bdf8,
    drift: 0xef4444
  };
  const bodyColor = paletteMap[carDef.id] || 0x22c55e;

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: bodyColor,
    metalness: 0.85,
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.4
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0b0d12, roughness: 0.5, metalness: 0.7 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x8ecae6, metalness: 0.2, roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.75, envMapIntensity: 1.5 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.15, metalness: 1.0 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.9 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4cc, emissiveIntensity: 2.5 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff1a1a, emissiveIntensity: 2.2 });

  // Main lower body
  const lower = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 4.3), bodyMat);
  lower.position.y = 0.72;
  lower.castShadow = true;
  lower.receiveShadow = true;
  g.add(lower);

  // Side skirts / rounded shoulders
  const skirtGeo = new THREE.CapsuleGeometry(0.32, 3.6, 8, 16);
  const skirtL = new THREE.Mesh(skirtGeo, bodyMat);
  skirtL.rotation.x = Math.PI / 2;
  skirtL.position.set(-0.82, 0.55, 0);
  skirtL.castShadow = true;
  g.add(skirtL);
  const skirtR = skirtL.clone();
  skirtR.position.x = 0.82;
  g.add(skirtR);

  // Hood taper
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.18, 1.5), bodyMat);
  hood.position.set(0, 1.02, 1.35);
  hood.castShadow = true;
  g.add(hood);

  // Trunk
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.22, 1.15), bodyMat);
  trunk.position.set(0, 1.02, -1.55);
  trunk.castShadow = true;
  g.add(trunk);

  // Cabin
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.62, 2.1), bodyMat);
  cabin.position.set(0, 1.35, -0.15);
  cabin.castShadow = true;
  g.add(cabin);

  // Windshield
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.55, 0.05), glassMat);
  windshield.position.set(0, 1.38, 0.92);
  windshield.rotation.x = -0.42;
  g.add(windshield);

  // Rear glass
  const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.48, 0.05), glassMat);
  rearGlass.position.set(0, 1.38, -1.18);
  rearGlass.rotation.x = 0.5;
  g.add(rearGlass);

  // Side windows
  for (const sx of [-0.86, 0.86]) {
    const sideWindow = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 1.5), glassMat);
    sideWindow.position.set(sx, 1.38, -0.15);
    g.add(sideWindow);
  }

  // Roof
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 1.85), bodyMat);
  roof.position.set(0, 1.68, -0.15);
  roof.castShadow = true;
  g.add(roof);

  // Front bumper + grille
  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.28, 0.25), darkMat);
  frontBumper.position.set(0, 0.55, 2.22);
  g.add(frontBumper);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.2, 0.06), darkMat);
  grille.position.set(0, 0.75, 2.26);
  g.add(grille);

  // Rear bumper
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.28, 0.22), darkMat);
  rearBumper.position.set(0, 0.55, -2.2);
  g.add(rearBumper);

  // Headlights
  for (const sx of [-0.72, 0.72]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.06), headMat);
    hl.position.set(sx, 0.88, 2.24);
    g.add(hl);

    const spot = new THREE.SpotLight(0xfff4cc, 0.8, 14, Math.PI / 5, 0.4, 1);
    spot.position.set(sx, 0.9, 2.3);
    spot.target.position.set(sx, 0.2, 10);
    g.add(spot);
    g.add(spot.target);
  }

  // Taillights
  for (const sx of [-0.72, 0.72]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.06), tailMat);
    tl.position.set(sx, 0.88, -2.22);
    g.add(tl);
  }

  // Side mirrors
  for (const sx of [-1.0, 1.0]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.06), darkMat);
    arm.position.set(sx, 1.28, 0.65);
    g.add(arm);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.22), bodyMat);
    mirror.position.set(sx + Math.sign(sx) * 0.1, 1.3, 0.65);
    mirror.castShadow = true;
    g.add(mirror);
  }

  // Spoiler (higher tier cars)
  if (carDef.id === "drift") {
    const spoilerBar = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 0.35), darkMat);
    spoilerBar.position.set(0, 1.25, -1.9);
    g.add(spoilerBar);
    for (const sx of [-0.7, 0.7]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.3, 0.08), darkMat);
      strut.position.set(sx, 1.08, -1.9);
      g.add(strut);
    }
  }

  // Exhausts
  for (const sx of [-0.55, 0.55]) {
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.2, 10), chromeMat);
    ex.rotation.x = Math.PI / 2;
    ex.position.set(sx, 0.38, -2.25);
    g.add(ex);
  }

  // Wheels
  wheels = [];
  const wheelPositions = [
    [-1.05, 0.45, 1.35], [1.05, 0.45, 1.35],
    [-1.05, 0.45, -1.35], [1.05, 0.45, -1.35]
  ];
  for (const [x, y, z] of wheelPositions) {
    const wg = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 24), rubberMat);
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    wg.add(tire);

    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.37, 20), chromeMat);
    rim.rotation.z = Math.PI / 2;
    wg.add(rim);

    // 5 spokes
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.06), chromeMat);
      spoke.rotation.x = (i / 5) * Math.PI * 2;
      wg.add(spoke);
    }

    wg.position.set(x, y, z);
    g.add(wg);
    wheels.push(wg);
  }

  // Ground contact shadow blob
  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 128; shadowCanvas.height = 128;
  const sc = shadowCanvas.getContext("2d");
  const gd = sc.createRadialGradient(64, 64, 8, 64, 64, 64);
  gd.addColorStop(0, "rgba(0,0,0,0.7)");
  gd.addColorStop(1, "rgba(0,0,0,0)");
  sc.fillStyle = gd;
  sc.fillRect(0, 0, 128, 128);
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 5.2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, opacity: 0.7 })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.01;
  g.add(blob);

  return g;
}

// React to system theme in 3D garage
try {
  const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
  const apply = (light) => {
    if (!scene) return;
    const bg = light ? 0xf4f6f7 : 0x0e1416;
    if (scene.background && scene.background.setHex) scene.background.setHex(bg);
    const floor = scene.getObjectByName("floor");
    if (floor && floor.material) {
      floor.material.color.setHex(light ? 0xd7dee1 : 0x1a1f2b);
      floor.material.roughness = light ? 0.5 : 0.28;
    }
  };
  if (mq) {
    apply(mq.matches);
    mq.addEventListener ? mq.addEventListener("change", e => apply(e.matches))
                        : mq.addListener && mq.addListener(e => apply(e.matches));
  }
} catch(_){}
