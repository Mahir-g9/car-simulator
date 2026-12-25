import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildCarModel } from "./car3d.js";

let renderer, scene, camera, carGroup, pmrem, envTex;
let carState = { yaw: 0.6, targetYaw: 0.6, x: 0, targetX: 0, z: 0, targetZ: 0, dragging: false, lastX: 0, lastY: 0 };
let raf = null, mounted = false;

export function mountGarage(canvas, carDef, options = {}) {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f16);

    camera = new THREE.PerspectiveCamera(45, 1, 0.1, 120);
    camera.position.set(0, 2.2, 7.5);
    camera.lookAt(0, 0.9, 0);

    pmrem = new THREE.PMREMGenerator(renderer);
    envTex = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
    scene.environment = envTex;
  }

  if (!scene.userData.roomBuilt) {
    buildGarageRoom(scene);
    scene.userData.roomBuilt = true;
  }

  if (carGroup) {
    scene.remove(carGroup);
    carGroup.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
        else o.material.dispose();
      }
    });
  }

  carGroup = buildCarModel(carDef, options.upgrades || {});
  carGroup.position.set(0, 0.02, 0);
  scene.add(carGroup);

  carState.x = 0; carState.targetX = 0;
  carState.z = 0; carState.targetZ = 0;
  carState.yaw = 0.6; carState.targetYaw = 0.6;
  carState.dragging = false;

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
    carState.targetYaw += dx * 0.012;
    carState.targetX += dx * 0.005;
    carState.targetZ += dy * 0.005;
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
  setTimeout(() => resizeGarage(canvas), 60);
  setTimeout(() => resizeGarage(canvas), 250);
  window.addEventListener("resize", () => resizeGarage(canvas));

  if (!raf) {
    let last = performance.now();
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!mounted) return;

      carState.yaw += (carState.targetYaw - carState.yaw) * Math.min(1, dt * 8);
      carState.x += (carState.targetX - carState.x) * Math.min(1, dt * 8);
      carState.z += (carState.targetZ - carState.z) * Math.min(1, dt * 8);
      if (!carState.dragging) carState.targetYaw += dt * 0.15;

      const t = now * 0.001;
      if (carGroup) {
        carGroup.position.set(carState.x, 0.02 + Math.sin(t * 1.5) * 0.008, carState.z);
        carGroup.rotation.y = carState.yaw;
        const wheels = (carGroup.userData && carGroup.userData.wheels) || [];
        for (const w of wheels) {
          if (w.userData && w.userData.spin) w.userData.spin.rotation.x += dt * 0.4;
        }
      }
      const parent = canvas.parentElement;
      if (parent && (canvas.width !== parent.clientWidth * renderer.getPixelRatio() || canvas.height !== parent.clientHeight * renderer.getPixelRatio())) {
        resizeGarage(canvas);
      }
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);
  }
}

export function unmountGarage() {
  mounted = false;
  if (raf) {
    cancelAnimationFrame(raf);
    raf = null;
  }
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
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshStandardMaterial({ color: 0x1a1f2b, roughness: 0.28, metalness: 0.6 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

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

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a3142, roughness: 0.85, metalness: 0.05 });
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(24, 8), wallMat);
  backWall.position.set(0, 4, -6);
  scene.add(backWall);
  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(24, 8), wallMat);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-6, 4, 0);
  scene.add(leftWall);
  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(24, 8), wallMat);
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.position.set(6, 4, 0);
  scene.add(rightWall);

  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 24),
    new THREE.MeshStandardMaterial({ color: 0x121722, roughness: 0.9 })
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = 6;
  scene.add(ceiling);

  const windowFrameMat = new THREE.MeshStandardMaterial({ color: 0x0f1115, roughness: 0.4, metalness: 0.7 });
  const frameW = 6, frameH = 2.6, ft = 0.12, wz = -5.94, wy = 3.4;
  const topFrame = new THREE.Mesh(new THREE.BoxGeometry(frameW, ft, 0.1), windowFrameMat);
  topFrame.position.set(0, wy + frameH / 2, wz); scene.add(topFrame);
  const botFrame = new THREE.Mesh(new THREE.BoxGeometry(frameW, ft, 0.1), windowFrameMat);
  botFrame.position.set(0, wy - frameH / 2, wz); scene.add(botFrame);
  const leftFrame = new THREE.Mesh(new THREE.BoxGeometry(ft, frameH, 0.1), windowFrameMat);
  leftFrame.position.set(-frameW / 2, wy, wz); scene.add(leftFrame);
  const rightFrame = new THREE.Mesh(new THREE.BoxGeometry(ft, frameH, 0.1), windowFrameMat);
  rightFrame.position.set(frameW / 2, wy, wz); scene.add(rightFrame);
  const midV = new THREE.Mesh(new THREE.BoxGeometry(0.08, frameH, 0.08), windowFrameMat);
  midV.position.set(0, wy, wz); scene.add(midV);
  const midH = new THREE.Mesh(new THREE.BoxGeometry(frameW, 0.08, 0.08), windowFrameMat);
  midH.position.set(0, wy, wz); scene.add(midH);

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
  sctx.fillStyle = "rgba(255,255,255,0.85)";
  for (let i = 0; i < 60; i++) sctx.fillRect(Math.random() * 256, Math.random() * 150, 1.4, 1.4);
  const skyPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(frameW - 0.2, frameH - 0.2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(skyCanvas) })
  );
  skyPlane.position.set(0, wy, wz - 0.06);
  scene.add(skyPlane);

  const glow = new THREE.PointLight(0x88aaff, 1.2, 14, 2);
  glow.position.set(0, wy, wz + 0.5);
  scene.add(glow);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.15, 4.2, 6),
    new THREE.MeshStandardMaterial({ color: 0x3a4256, roughness: 0.4, metalness: 0.5 })
  );
  door.position.set(5.88, 2.1, -1);
  scene.add(door);
  for (let i = 0; i < 5; i++) {
    const slat = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.1, 5.9),
      new THREE.MeshStandardMaterial({ color: 0x0f1115, roughness: 0.5 })
    );
    slat.position.set(5.88, 0.5 + i * 0.85, -1);
    scene.add(slat);
  }

  const shelfMat = new THREE.MeshStandardMaterial({ color: 0x5D3C25, roughness: 0.8 });
  for (let i = 0; i < 3; i++) {
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.08, 4), shelfMat);
    shelf.position.set(-5.75, 1.2 + i * 0.9, -1.5);
    shelf.castShadow = true;
    scene.add(shelf);
  }
  const toolbox = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 0.35, 0.9),
    new THREE.MeshStandardMaterial({ color: 0xb04747, roughness: 0.5, metalness: 0.4 })
  );
  toolbox.position.set(-5.7, 1.45, -1.8);
  scene.add(toolbox);

  const tireStack = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const tire = new THREE.Mesh(
      new THREE.TorusGeometry(0.35, 0.14, 10, 20),
      new THREE.MeshStandardMaterial({ color: 0x090a0d, roughness: 0.85 })
    );
    tire.rotation.x = Math.PI / 2;
    tire.position.set(-5.3, 0.2 + i * 0.25, 2);
    tireStack.add(tire);
  }
  scene.add(tireStack);

  for (let i = -1; i <= 1; i++) {
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.15, 0.05, 5),
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2 })
    );
    strip.position.set(i * 3, 5.9, 0);
    scene.add(strip);
  }

  scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x0b0f16, 0.55));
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
