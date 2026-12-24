import * as THREE from "three";

const CHUNK = 120;
const RADIUS = 3;
const UNLOAD = 6;
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";

const _frustum = new THREE.Frustum();
const _mat4 = new THREE.Matrix4();
const _box = new THREE.Box3();
let _evictTimer = 0;

export function createTerrain(scene, originLat, originLng, envMode, gfx) {
  const R = 6378137;
  const toXZ = (lat, lng) => {
    const dLat = (lat - originLat) * Math.PI / 180;
    const dLng = (lng - originLng) * Math.PI / 180;
    return { x: dLng * R * Math.cos(originLat * Math.PI / 180), z: -dLat * R };
  };

  const groups = new Map();
  const loaded = new Set();
  const pending = new Map();

  const mats = {
    asphaltWide: new THREE.MeshStandardMaterial({ color: 0x1a1d24, roughness: 0.85, metalness: 0.1 }),
    asphaltMed:  new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.88, metalness: 0.05 }),
    asphaltSmall: new THREE.MeshStandardMaterial({ color: 0x353b47, roughness: 0.9, metalness: 0.05 }),
    bridgeDeck:  new THREE.MeshStandardMaterial({ color: 0x3a4250, roughness: 0.6, metalness: 0.35 }),
    bridgeRail:  new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.4, metalness: 0.7 }),
    water:       new THREE.MeshStandardMaterial({ color: 0x1e88e5, transparent: true, opacity: 0.75, roughness: 0.15, metalness: 0.4 }),
    grass:       new THREE.MeshStandardMaterial({ color: 0x2e7d32, roughness: 1 }),
    grassDark:   new THREE.MeshStandardMaterial({ color: 0x1f5e23, roughness: 1 }),
    rock:        new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.95 }),
    rockSnow:    new THREE.MeshStandardMaterial({ color: 0xdcdfe3, roughness: 0.8 }),
    trunk:       new THREE.MeshStandardMaterial({ color: 0x5D3C25, roughness: 0.9 }),
    leaf:        new THREE.MeshStandardMaterial({ color: 0x1f6e2f, roughness: 0.8 }),
    bldg: [
      new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.85, metalness: 0.15 }),
      new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.85, metalness: 0.15 }),
      new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.85, metalness: 0.15 }),
      new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.85, metalness: 0.15 }),
      new THREE.MeshStandardMaterial({ color: 0x7d8590, roughness: 0.85, metalness: 0.15 })
    ],
    bldgGlow: new THREE.MeshStandardMaterial({ color: 0xfff4cc, emissive: 0xffe066, emissiveIntensity: 0.6, transparent: true, opacity: 0.85 })
  };

  function roadWidthFor(tags) {
    const hw = (tags && tags.highway) || "residential";
    if (hw === "motorway") return 16;
    if (hw === "trunk") return 14;
    if (hw === "primary") return 12;
    if (hw === "secondary") return 10;
    if (hw === "tertiary") return 8;
    if (hw === "residential" || hw === "unclassified") return 6;
    if (hw === "service") return 4;
    return 6;
  }

  // ===== Fetch entire area around origin once =====
  async function fetchArea(){
    const d = 0.012; // ~1.3km
    const q = `[out:json][timeout:25];
(
  way["highway"](${originLat-d},${originLng-d},${originLat+d},${originLng+d});
  way["building"](${originLat-d},${originLng-d},${originLat+d},${originLng+d});
  way["waterway"](${originLat-d},${originLng-d},${originLat+d},${originLng+d});
  way["natural"="water"](${originLat-d},${originLng-d},${originLat+d},${originLng+d});
  node["natural"="peak"](${originLat-d},${originLng-d},${originLat+d},${originLng+d});
  way["natural"="wood"](${originLat-d},${originLng-d},${originLat+d},${originLng+d});
  way["landuse"="forest"](${originLat-d},${originLng-d},${originLat+d},${originLng+d});
);
out geom;`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const r = await fetch(OVERPASS_URL, { method: "POST", body: q, signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (err) {
      clearTimeout(timer);
      console.warn("[terrain] Overpass failed:", err.message);
      return null;
    }
  }

  // Build one chunk from shared area data
  function buildChunkFromArea(cx, cz, areaData) {
    const centerX = cx * CHUNK;
    const centerZ = cz * CHUNK;
    const half = CHUNK * 0.55;
    const g = new THREE.Group();
    let count = 0;

    if (areaData && areaData.elements) {
      for (const el of areaData.elements) {
        if (el.type === "node" && el.tags?.natural === "peak") {
          const p = toXZ(el.lat, el.lon);
          if (Math.abs(p.x - centerX) <= half && Math.abs(p.z - centerZ) <= half) {
            addMountain(g, el); count++;
          }
        } else if (el.type === "way" && el.geometry && el.geometry.length >= 2) {
          const tags = el.tags || {};
          const pts = el.geometry.map(p => toXZ(p.lat, p.lon));

          // Check if any segment midpoint falls in this chunk
          let hasInChunk = false;
          for (let i = 0; i < pts.length - 1; i++) {
            const mx = (pts[i].x + pts[i+1].x) / 2;
            const mz = (pts[i].z + pts[i+1].z) / 2;
            if (Math.abs(mx - centerX) <= half && Math.abs(mz - centerZ) <= half) { hasInChunk = true; break; }
          }
          if (!hasInChunk) continue;

          if (tags.highway) {
            const w = roadWidthFor(tags);
            const isBridge = tags.bridge === "yes";
            const mat = w >= 12 ? mats.asphaltWide : w >= 8 ? mats.asphaltMed : mats.asphaltSmall;
            // Draw ALL segments whose midpoint is in this chunk
            for (let i = 0; i < pts.length - 1; i++) {
              const a = pts[i], b = pts[i+1];
              const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
              if (Math.abs(mx - centerX) > half || Math.abs(mz - centerZ) > half) continue;
              addRoadSegment(g, a, b, w, mat, isBridge);
              count++;
            }
          }
          if (tags.building) { addBuilding(g, el, centerX, centerZ, half); count++; }
          if (tags.waterway || tags.natural === "water" || tags.water) { addWater(g, el, centerX, centerZ, half); count++; }
          if (tags.natural === "wood" || tags.landuse === "forest") { addForest(g, el, centerX, centerZ, half); count++; }
        }
      }
    }

    // Always add a grass ground for this chunk so nothing is empty
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(CHUNK, CHUNK), mats.grass);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(centerX, 0.0, centerZ);
    g.add(ground);

    scene.add(g);
    groups.set(`${cx}:${cz}`, g);
  }

  function addRoadSegment(parent, a, b, width, mat, isBridge) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return;
    const road = new THREE.Mesh(new THREE.PlaneGeometry(width, len), mat);
    road.rotation.x = -Math.PI / 2;
    road.rotation.z = -Math.atan2(dx, dz);
    road.position.set((a.x + b.x) / 2, isBridge ? 5.5 : 0.05, (a.z + b.z) / 2);
    road.receiveShadow = (gfx === "veryhigh");
    parent.add(road);
    if (isBridge) {
      const rl = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.2, len), mats.bridgeRail);
      rl.position.set((a.x + b.x) / 2 + Math.cos(Math.atan2(dx, dz)) * (width / 2 + 0.3), 6.1, (a.z + b.z) / 2);
      rl.rotation.y = -Math.atan2(dx, dz);
      parent.add(rl);
      const rr = rl.clone();
      rr.position.x -= Math.cos(Math.atan2(dx, dz)) * (width + 0.6);
      parent.add(rr);
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.8, 5.5, 8), mats.rock);
      pil.position.set((a.x + b.x) / 2, 2.75, (a.z + b.z) / 2);
      parent.add(pil);
    }
  }

  function addBuilding(parent, way, cx, cz, half) {
    if (!way.geometry || way.geometry.length < 4) return;
    const pts = way.geometry.map(p => toXZ(p.lat, p.lon));
    const avgX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const avgZ = pts.reduce((s, p) => s + p.z, 0) / pts.length;
    if (Math.abs(avgX - cx) > half || Math.abs(avgZ - cz) > half) return;
    const levels = way.tags?.building_levels ? parseFloat(way.tags.building_levels) : null;
    const height = way.tags?.height ? parseFloat(way.tags.height) : levels ? levels * 3 : (6 + Math.random() * 12);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const w = Math.max(3, maxX - minX), d = Math.max(3, maxZ - minZ);
    const bmat = mats.bldg[Math.floor(Math.random() * mats.bldg.length)];
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, height, d), bmat);
    box.position.set(avgX, height / 2, avgZ);
    box.castShadow = (gfx === "veryhigh");
    box.receiveShadow = (gfx === "veryhigh");
    parent.add(box);
    if (height > 12 && gfx !== "low") {
      const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 1.0, d + 0.2), mats.bldgGlow);
      band.position.set(avgX, height * 0.65, avgZ);
      parent.add(band);
    }
  }

  function addWater(parent, way, cx, cz, half) {
    if (!way.geometry || way.geometry.length < 3) return;
    const pts = way.geometry.map(p => toXZ(p.lat, p.lon));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const mx = (minX + maxX) / 2, mz = (minZ + maxZ) / 2;
    if (Math.abs(mx - cx) > half || Math.abs(mz - cz) > half) return;
    const w = maxX - minX, d = maxZ - minZ;
    if (w < 5 || d < 5) return;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.water);
    water.rotation.x = -Math.PI / 2;
    water.position.set(mx, -1.5, mz);
    parent.add(water);
  }

  function addMountain(parent, node) {
    const p = toXZ(node.lat, node.lon);
    const elev = parseFloat(node.tags?.ele || "200");
    const h = Math.max(40, Math.min(200, elev * 0.4 + 40));
    const m = new THREE.Mesh(new THREE.ConeGeometry(h * 0.7, h, 8), mats.rock);
    m.position.set(p.x, h / 2 - 5, p.z);
    parent.add(m);
    if (h > 80) {
      const cap = new THREE.Mesh(new THREE.ConeGeometry(h * 0.28, h * 0.25, 8), mats.rockSnow);
      cap.position.set(p.x, h - h * 0.13 - 5, p.z);
      parent.add(cap);
    }
  }

  function addForest(parent, way, cx, cz, half) {
    if (!way.geometry || way.geometry.length < 3) return;
    const pts = way.geometry.map(p => toXZ(p.lat, p.lon));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const mx = (minX + maxX) / 2, mz = (minZ + maxZ) / 2;
    if (Math.abs(mx - cx) > half || Math.abs(mz - cz) > half) return;
    const w = maxX - minX, d = maxZ - minZ;
    if (w < 5 || d < 5) return;
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.grassDark);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(mx, 0.02, mz);
    parent.add(patch);
    const numTrees = gfx === "low" ? 0 : (gfx === "medium" ? 4 : 8);
    for (let i = 0; i < numTrees; i++) {
      const tx = minX + Math.random() * w;
      const tz = minZ + Math.random() * d;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 3.5, 6), mats.trunk);
      trunk.position.set(tx, 1.75, tz); parent.add(trunk);
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(2.2, 8, 6), mats.leaf);
      leaf.position.set(tx, 4.5, tz); parent.add(leaf);
    }
  }

  // ===== Async chunk loader =====
  let areaPromise = null;
  async function loadChunk(cx, cz) {
    const key = `${cx}:${cz}`;
    if (loaded.has(key) || pending.has(key)) return;
    pending.set(key, true);
    if (!areaPromise) areaPromise = fetchArea();
    const areaData = await areaPromise;
    pending.delete(key);
    loaded.add(key);
    if (groups.has(key)) return;
    buildChunkFromArea(cx, cz, areaData);
  }

  // ===== Eviction =====
  function evict(px, pz, camera) {
    if (!camera) return;
    _mat4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_mat4);
    const far = CHUNK * UNLOAD;
    for (const [key, g] of groups) {
      const [cx, cz] = key.split(":").map(Number);
      const wx = cx * CHUNK + CHUNK / 2, wz = cz * CHUNK + CHUNK / 2;
      if (Math.hypot(wx - px, wz - pz) <= far) continue;
      _box.setFromObject(g);
      if (_frustum.intersectsBox(_box)) continue;
      scene.remove(g);
      g.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material && !Array.isArray(o.material) && !Object.values(mats).includes(o.material)) o.material.dispose();
      });
      groups.delete(key);
      loaded.delete(key);
    }
  }

  let lastCx = null, lastCz = null;
  function update(px, pz, camera) {
    const cx = Math.floor(px / CHUNK), cz = Math.floor(pz / CHUNK);
    if (cx !== lastCx || cz !== lastCz) {
      lastCx = cx; lastCz = cz;
      for (let dx = -RADIUS; dx <= RADIUS; dx++)
        for (let dz = -RADIUS; dz <= RADIUS; dz++)
          loadChunk(cx + dx, cz + dz);
    }
    if (camera) {
      _evictTimer += 0.016;
      if (_evictTimer > 0.5) { _evictTimer = 0; evict(px, pz, camera); }
    }
  }

  return { toXZ, update };
}
