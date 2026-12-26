import * as THREE from "three";

export function createTraffic(scene, gfx, envMode = "buildings") {
  const cars = [];
  if (gfx === "off" || envMode !== "buildings") return { update() {} };

  const count = gfx === "low" ? 4 : gfx === "medium" ? 7 : gfx === "high" ? 11 : 16;
  const cols = [0xb04747, 0x4a7c82, 0x7a6a9e, 0xc9a95c, 0xd1d5db, 0x3b6e4c];
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.9 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x8ba7b8, roughness: 0.15, metalness: 0.4 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2cc, emissiveIntensity: 2.2 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xff1a1a, emissiveIntensity: 2.0 });

  for (let i = 0; i < count; i++) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: cols[i % cols.length], metalness: 0.65, roughness: 0.3 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.62, 4.1), mat);
    body.position.y = 0.62; body.castShadow = (gfx === "veryhigh"); g.add(body);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.52, 1.95), mat);
    cabin.position.set(0, 1.18, 0.1); cabin.castShadow = (gfx === "veryhigh"); g.add(cabin);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.42, 0.06), glassMat);
    windshield.position.set(0, 1.2, -0.86); windshield.rotation.x = 0.35; g.add(windshield);
    const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.38, 0.06), glassMat);
    rearGlass.position.set(0, 1.2, 1.08); rearGlass.rotation.x = -0.4; g.add(rearGlass);

    for (const [wx, wz] of [[-0.92,-1.25],[0.92,-1.25],[-0.92,1.25],[0.92,1.25]]) {
      const wh = new THREE.Mesh(wheelGeo, wheelMat);
      wh.rotation.z = Math.PI / 2; wh.position.set(wx, 0.34, wz); g.add(wh);
    }

    for (const sx of [-0.6, 0.6]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.05), headMat);
      hl.position.set(sx, 0.68, -2.06); g.add(hl);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.05), tailMat);
      tl.position.set(sx, 0.68, 2.06); g.add(tl);
    }
    if (gfx === "high" || gfx === "veryhigh") {
      const hlLight = new THREE.PointLight(0xfff2cc, 0.6, 12, 2);
      hlLight.position.set(0, 0.65, -2.2); g.add(hlLight);
    }

    g.position.set((Math.random() - 0.5) * 260, 0.04, (Math.random() - 0.5) * 260);
    g.userData = { speed: 6 + Math.random() * 9, dir: Math.random() * Math.PI * 2 };
    scene.add(g); cars.push(g);
  }

  return {
    update(dt, px, pz) {
      for (const c of cars) {
        const dx = c.position.x - px, dz = c.position.z - pz;
        const dist = Math.hypot(dx, dz);
        const slow = dist < 22 ? 0.25 : 1;
        c.position.x += Math.cos(c.userData.dir) * c.userData.speed * slow * dt;
        c.position.z += Math.sin(c.userData.dir) * c.userData.speed * slow * dt;
        if (dist > 300) c.position.set(px + (Math.random() - 0.5) * 220, 0.04, pz + (Math.random() - 0.5) * 220);
        c.rotation.y = -c.userData.dir + Math.PI / 2;
        c.visible = dist < 260;
      }
    }
  };
}
