import * as THREE from "three";

export function buildCarModel(carDef, upgrades = {}) {
  const g = new THREE.Group();
  const paletteMap = { default: 0x22c55e, hatch: 0x38bdf8, drift: 0xef4444 };
  const bodyColor = (carDef && carDef.color) || paletteMap[carDef && carDef.id] || 0x22c55e;
  const up = upgrades || {};
  const hasSpoiler = (carDef && carDef.id === "drift") || ((up.topSpeed || 0) >= 2);
  const hasNitro = (up.nitro || 0) > 0 || (carDef && carDef.id === "drift");
  const hasGripUp = (up.grip || 0) > 0;
  const lift = Math.min(0.08, ((up.spring || 0) * 0.015 + (up.suspension || 0) * 0.015));

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: bodyColor, metalness: 0.82, roughness: 0.22,
    clearcoat: 1.0, clearcoatRoughness: 0.08, envMapIntensity: 1.5
  });
  const scratchCv = document.createElement("canvas");
  scratchCv.width = scratchCv.height = 256;
  const scratchCtx = scratchCv.getContext("2d");
  scratchCtx.fillStyle = "#737373"; scratchCtx.fillRect(0, 0, 256, 256);
  scratchCtx.strokeStyle = "rgba(255,255,255,0.7)"; scratchCtx.lineWidth = 0.6;
  for (let i = 0; i < 90; i++) {
    const px = Math.random() * 256, py = Math.random() * 256;
    scratchCtx.beginPath(); scratchCtx.moveTo(px, py); scratchCtx.lineTo(px + 6 + Math.random() * 22, py + Math.random() * 4 - 2); scratchCtx.stroke();
  }
  bodyMat.roughnessMap = new THREE.CanvasTexture(scratchCv);
  bodyMat.roughness = 0.5;
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0c0e12, roughness: 0.5, metalness: 0.7 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x8ecae6, metalness: 0.2, roughness: 0.06,
    transmission: 0.65, transparent: true, opacity: 0.55, envMapIntensity: 1.4
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: hasGripUp ? 0xd9b45a : 0xd1d5db, roughness: hasGripUp ? 0.2 : 0.16, metalness: 1.0
  });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.9 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4cc, emissiveIntensity: 2.2 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff1a1a, emissiveIntensity: 2.0 });

  const hideInFP = [];
  function addUpper(mesh) {
    mesh.userData.hideInFP = true;
    hideInFP.push(mesh);
    g.add(mesh);
    return mesh;
  }

  const chassis = new THREE.Group();
  chassis.position.y = lift;
  g.add(chassis);

  const lower = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 4.3), bodyMat);
  lower.position.y = 0.72; lower.castShadow = true; lower.receiveShadow = true; chassis.add(lower);

  const skirtGeo = new THREE.CapsuleGeometry(0.32, 3.6, 8, 16);
  const skirtL = new THREE.Mesh(skirtGeo, bodyMat);
  skirtL.rotation.x = Math.PI / 2; skirtL.position.set(-0.82, 0.55, 0); skirtL.castShadow = true; chassis.add(skirtL);
  const skirtR = skirtL.clone(); skirtR.position.x = 0.82; chassis.add(skirtR);

  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.18, 1.5), bodyMat);
  hood.position.set(0, 1.02, -1.35); hood.castShadow = true; chassis.add(hood);

  const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.22, 1.15), bodyMat);
  trunk.position.set(0, 1.02, 1.55); trunk.castShadow = true; chassis.add(trunk);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.62, 2.1), bodyMat);
  cabin.position.set(0, 1.35, 0.15); cabin.castShadow = true; addUpper(cabin);

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.55, 0.05), glassMat);
  windshield.position.set(0, 1.38, -0.92); windshield.rotation.x = 0.42; addUpper(windshield);

  const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.48, 0.05), glassMat);
  rearGlass.position.set(0, 1.38, 1.18); rearGlass.rotation.x = -0.5; addUpper(rearGlass);

  for (const sx of [-0.86, 0.86]) {
    const sw = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 1.5), glassMat);
    sw.position.set(sx, 1.38, 0.15); addUpper(sw);
  }

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 1.85), bodyMat);
  roof.position.set(0, 1.68, 0.15); roof.castShadow = true; addUpper(roof);

  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.28, 0.25), darkMat);
  frontBumper.position.set(0, 0.55, -2.22); chassis.add(frontBumper);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.2, 0.06), darkMat);
  grille.position.set(0, 0.75, -2.26); chassis.add(grille);

  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.28, 0.22), darkMat);
  rearBumper.position.set(0, 0.55, 2.2); chassis.add(rearBumper);

  const headlights = [];
  for (const sx of [-0.72, 0.72]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.06), headMat);
    hl.position.set(sx, 0.88, -2.24); chassis.add(hl);
    const spot = new THREE.SpotLight(0xfff4cc, 0.0, 26, Math.PI / 5, 0.4, 1.2);
    spot.position.set(sx, 0.9, -2.3); spot.target.position.set(sx, 0.2, -20);
    chassis.add(spot); chassis.add(spot.target); headlights.push(spot);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.06), tailMat);
    tl.position.set(sx, 0.88, 2.22); chassis.add(tl);
  }

  for (const sx of [-1.0, 1.0]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.06, 0.06), darkMat);
    arm.position.set(sx, 1.28, -0.55); chassis.add(arm);
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.22), bodyMat);
    mirror.position.set(sx + Math.sign(sx) * 0.1, 1.3, -0.55); mirror.castShadow = true; chassis.add(mirror);
  }

  if (hasSpoiler) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.06, 0.35), darkMat);
    bar.position.set(0, 1.25, 1.9); chassis.add(bar);
    for (const sx of [-0.7, 0.7]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.3, 0.08), darkMat);
      strut.position.set(sx, 1.08, 1.9); chassis.add(strut);
    }
  }

  for (const sx of [-0.55, 0.55]) {
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.2, 10), chromeMat);
    ex.rotation.x = Math.PI / 2; ex.position.set(sx, 0.38, 2.25); chassis.add(ex);
  }

  const nitroFlames = [];
  if (hasNitro) {
    const tankMat = new THREE.MeshStandardMaterial({ color: 0x2b4c7e, metalness: 0.8, roughness: 0.3 });
    for (const sx of [-0.45, 0.45]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.75, 10), tankMat);
      tank.rotation.x = Math.PI / 2; tank.position.set(sx, 0.68, 1.85); chassis.add(tank);
    }
  }
  for (const sx of [-0.55, 0.55]) {
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.11, 0.65, 8),
      new THREE.MeshBasicMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    flame.rotation.x = Math.PI / 2; flame.position.set(sx, 0.38, 2.55); flame.visible = false;
    g.add(flame); nitroFlames.push(flame);
  }

  const wheels = [];
  const wheelPositions = [[-1.05,0.45,-1.35],[1.05,0.45,-1.35],[-1.05,0.45,1.35],[1.05,0.45,1.35]];
  const tireW = hasGripUp ? 0.40 : 0.35;
  for (const [x, y, z] of wheelPositions) {
    const wg = new THREE.Group();
    const spin = new THREE.Group(); wg.add(spin);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, tireW, 24), rubberMat);
    tire.rotation.z = Math.PI / 2; tire.castShadow = true; spin.add(tire);
    const rimR = hasGripUp ? 0.32 : 0.28;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, tireW + 0.02, 20), chromeMat);
    rim.rotation.z = Math.PI / 2; spin.add(rim);
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.06), chromeMat);
      spoke.rotation.x = (i / 5) * Math.PI * 2; spin.add(spoke);
    }
    wg.position.set(x, y, z);
    wg.userData.isFront = z < 0;
    wg.userData.spin = spin;
    g.add(wg); wheels.push(wg);
  }

  const interior = new THREE.Group();
  interior.userData.isInterior = true;
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.7, metalness: 0.25 });
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.18, 0.38), dashMat);
  dash.position.set(0, 1.05, -0.68); interior.add(dash);
  const cluster = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.04), new THREE.MeshStandardMaterial({ color: 0x0c141c, emissive: 0x2c6b4f, emissiveIntensity: 0.5 }));
  cluster.position.set(0.42, 1.11, -0.86); interior.add(cluster);
  const swGroup = new THREE.Group();
  swGroup.position.set(0.42, 1.04, -0.42); swGroup.rotation.x = -0.32;
  const rimSw = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.024, 8, 20), new THREE.MeshStandardMaterial({ color: 0x181b20, roughness: 0.75 }));
  swGroup.add(rimSw);
  const hubSw = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 12), new THREE.MeshStandardMaterial({ color: 0x242930, roughness: 0.6 }));
  hubSw.rotation.x = Math.PI / 2; swGroup.add(hubSw);
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.16, 0.02), new THREE.MeshStandardMaterial({ color: 0x1d2127, roughness: 0.6 }));
    sp.position.y = -0.08;
    const pivot = new THREE.Group(); pivot.rotation.z = (i / 3) * Math.PI * 2; pivot.add(sp); swGroup.add(pivot);
  }
  swGroup.visible = false; interior.add(swGroup);
  for (const sx of [-0.42, 0.42]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.55, 0.55), new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.85 }));
    seat.position.set(sx, 0.85, 0.05); interior.add(seat);
  }
  g.add(interior);

  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 128; shadowCanvas.height = 128;
  const sc = shadowCanvas.getContext("2d");
  const gd = sc.createRadialGradient(64, 64, 8, 64, 64, 64);
  gd.addColorStop(0, "rgba(0,0,0,0.65)"); gd.addColorStop(1, "rgba(0,0,0,0)");
  sc.fillStyle = gd; sc.fillRect(0, 0, 128, 128);
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 5.2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shadowCanvas), transparent: true, opacity: 0.65, depthWrite: false })
  );
  blob.rotation.x = -Math.PI / 2; blob.position.y = 0.015; blob.userData.isShadowBlob = true; g.add(blob);

  g.userData = { wheels, steeringWheel: swGroup, nitroFlames, headlights, interior, shadowBlob: blob, hideInFP };
  return g;
}
