import * as THREE from "three";

export function createTraffic(scene, gfx, envMode = "buildings") {
  const cars = [];
  if (gfx === "off" || gfx === "low" || envMode !== "buildings") {
    return { update() {} };
  }
  const count = gfx === "veryhigh" ? 18 : gfx === "high" ? 10 : 6;
  const cols = [0xb04747, 0x4a7c82, 0x7a6a9e, 0xc9a95c, 0xd1d5db];
  for (let i = 0; i < count; i++) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: cols[i % cols.length], metalness: 0.55, roughness: 0.35 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.7, 4.1), mat);
    body.position.y = 0.65;
    body.castShadow = gfx === "veryhigh";
    g.add(body);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.55, 1.9), mat);
    cabin.position.set(0, 1.2, 0.1);
    g.add(cabin);

    const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4cc, emissiveIntensity: 2.0 });
    for (const sx of [-0.6, 0.6]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.05), headMat);
      hl.position.set(sx, 0.65, -2.06);
      g.add(hl);
    }
    const hlLight = new THREE.PointLight(0xfff2cc, 0.55, 12, 2);
    hlLight.position.set(0, 0.6, -2.2);
    g.add(hlLight);

    g.position.set((Math.random() - 0.5) * 220, 0.05, (Math.random() - 0.5) * 220);
    g.userData = { speed: 6 + Math.random() * 9, dir: Math.random() * Math.PI * 2 };
    scene.add(g);
    cars.push(g);
  }

  return {
    update(dt, px, pz) {
      for (const c of cars) {
        const dx = c.position.x - px;
        const dz = c.position.z - pz;
        const dist = Math.hypot(dx, dz);
        const slow = dist < 22 ? 0.25 : 1;
        c.position.x += Math.cos(c.userData.dir) * c.userData.speed * slow * dt;
        c.position.z += Math.sin(c.userData.dir) * c.userData.speed * slow * dt;
        if (dist > 280) {
          c.position.set(px + (Math.random() - 0.5) * 200, 0.05, pz + (Math.random() - 0.5) * 200);
        }
        c.rotation.y = -c.userData.dir + Math.PI / 2;
      }
    }
  };
}
