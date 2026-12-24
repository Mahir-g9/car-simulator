import * as THREE from "three";

// ===== 3D RULES Stage 1–4: Model + Base Colour + Texture + Shading =====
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
  const toLatLng = (x, z) => {
    const lat = originLat - (z / R) * 180 / Math.PI;
    const lng = originLng + (x / (R * Math.cos(originLat * Math.PI / 180))) * 180 / Math.PI;
    return [lat, lng];
  };

  const groups = new Map();
  const loaded = new Set();
  const pending = new Map();
  const areaCache = new Map(); // key -> { data, ts }

  // ===== Stage 2 & 3: Desaturated base colours + procedural canvas textures =====
  function makeAsphaltTexture(isWet) {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 512;
    const x = c.getContext("2d");
    x.fillStyle = isWet ? "#16191d" : "#1e2126";
    x.fillRect(0, 0, 512, 512);
    // High-frequency grain
    for (let i = 0; i < 10000; i++) {
      const g = 24 + Math.random() * 30;
      x.fillStyle = `rgba(${g},${g + 2},${g + 5},${0.2 + Math.random() * 0.35})`;
      x.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
    }
    // Low-frequency patches
    for (let i = 0; i < 18; i++) {
      x.fillStyle = `rgba(${Math.random() < 0.5 ? 10 : 46},${Math.random() < 0.5 ? 12 : 48},${Math.random() < 0.5 ? 14 : 52},0.12)`;
      x.beginPath();
      x.arc(Math.random() * 512, Math.random() * 512, 30 + Math.random() * 70, 0, Math.PI * 2);
      x.fill();
    }
    // Tire wear tracks
    x.fillStyle = "rgba(0,0,0,0.22)";
    x.fillRect(130, 0, 54, 512);
    x.fillRect(328, 0, 54, 512);
    // Center dashed line (muted amber/off-white, not neon)
    x.fillStyle = "rgba(195,168,98,0.72)";
    for (let y = 0; y < 512; y += 64) x.fillRect(250, y, 12, 38);
    // Edge lines
    x.fillStyle = "rgba(175,178,182,0.45)";
    x.fillRect(6, 0, 3, 512);
    x.fillRect(503, 0, 3, 512);
    // Cracks
    for (let i = 0; i < 10; i++) {
      x.strokeStyle = "rgba(0,0,0,0.35)";
      x.lineWidth = 1.2;
      x.beginPath();
      let cx = Math.random() * 512, cy = Math.random() * 512;
      x.moveTo(cx, cy);
      for (let k = 0; k < 3; k++) {
        cx += (Math.random() - 0.5) * 50;
        cy += (Math.random() - 0.5) * 50;
        x.lineTo(cx, cy);
      }
      x.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1, 10);
    t.anisotropy = 4;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  function makeGrassTexture() {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const x = c.getContext("2d");
    x.fillStyle = "#243326";
    x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5000; i++) {
      const g = 35 + Math.random() * 35;
      x.fillStyle = `rgba(${g - 10},${g + 10},${g - 12},${0.25 + Math.random() * 0.3})`;
      x.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(6, 6);
    return t;
  }

  function makeWindowTexture(cols, rows, lit) {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const x = c.getContext("2d");
    x.fillStyle = "#4a4d52";
    x.fillRect(0, 0, 256, 256);
    const cw = 256 / cols, ch = 256 / rows;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const isLit = lit && Math.random() < 0.35;
        x.fillStyle = isLit ? "#8f7f5e" : "#252a30";
        x.fillRect(col * cw + 3, r * ch + 4, cw - 6, ch - 8);
        x.fillStyle = "rgba(255,255,255,0.06)";
        x.fillRect(col * cw + 3, r * ch + 4, cw - 6, 3);
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }

  const isWet = gfx === "veryhigh";
  const texAsphalt = makeAsphaltTexture(isWet);
  const texGrass = makeGrassTexture();
  const texWin = makeWindowTexture(6, 8, gfx !== "low");

  // ===== Stage 4: Shading — PBR materials (no plastic) =====
  const mats = {
    asphaltWide: new THREE.MeshStandardMaterial({
      map: texAsphalt,
      roughness: isWet ? 0.34 : 0.86,
      metalness: isWet ? 0.45 : 0.08
    }),
    asphaltMed: new THREE.MeshStandardMaterial({
      map: texAsphalt,
      color: 0xd0d4d8,
      roughness: isWet ? 0.38 : 0.88,
      metalness: isWet ? 0.38 : 0.06
    }),
    bridgeDeck: new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.6, metalness: 0.3 }),
    bridgeRail: new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.45, metalness: 0.65 }),
    water: new THREE.MeshPhysicalMaterial({
      color: 0x1d3b4a, roughness: 0.12, metalness: 0.35,
      transmission: 0.35, transparent: true, opacity: 0.82
    }),
    grass: new THREE.MeshStandardMaterial({ map: texGrass, roughness: 0.95, metalness: 0 }),
    grassDark: new THREE.MeshStandardMaterial({ color: 0x1c291e, roughness: 0.95 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.92 }),
    rockSnow: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.78 }),
    trunk: new THREE.MeshStandardMaterial({ color: 0x4e3a2c, roughness: 0.9 }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x263d28, roughness: 0.85 }),
    bldg: [
      new THREE.MeshStandardMaterial({ map: texWin, roughness: 0.78, metalness: 0.12 }),
      new THREE.MeshStandardMaterial({ color: 0x6d7076, roughness: 0.82, metalness: 0.1 }),
      new THREE.MeshStandardMaterial({ color: 0x555a62, roughness: 0.8, metalness: 0.12 }),
      new THREE.MeshStandardMaterial({ color: 0x454a52, roughness: 0.84, metalness: 0.08 }),
      new THREE.MeshStandardMaterial({ color: 0x7a766e, roughness: 0.8, metalness: 0.1 })
    ],
    roof: new THREE.MeshStandardMaterial({ color: 0x262a2f, roughness: 0.75 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x70757c, roughness: 0.42, metalness: 0.7 })
  };

  function roadWidthFor(tags) {
    const hw = (tags && tags.highway) || "residential";
    if (hw === "motorway") return 15;
    if (hw === "trunk") return 13;
    if (hw === "primary") return 11;
    if (hw === "secondary") return 9;
    if (hw === "tertiary") return 7.5;
    if (hw === "service") return 4.5;
    return 6.5;
  }

  // ===== Stage 1: Model builders =====
  function addRoadSegment(parent, a, b, width, mat, isBridge, hasSidewalk) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return;
    const ang = -Math.atan2(dx, dz);
    const road = new THREE.Mesh(new THREE.PlaneGeometry(width, len), mat);
    road.rotation.x = -Math.PI / 2;
    road.rotation.z = ang;
    road.position.set((a.x + b.x) / 2, isBridge ? 5.5 : 0.04, (a.z + b.z) / 2);
    road.receiveShadow = (gfx === "veryhigh");
    parent.add(road);

    if (hasSidewalk && width >= 8 && !isBridge) {
      const swMat = new THREE.MeshStandardMaterial({ color: 0x63676e, roughness: 0.9 });
      const nx = -dz / len, nz = dx / len;
      for (const side of [-1, 1]) {
        const sw = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, len), swMat);
        sw.rotation.y = ang;
        sw.position.set((a.x + b.x) / 2 + nx * side * (width / 2 + 0.75), 0.08, (a.z + b.z) / 2 + nz * side * (width / 2 + 0.75));
        parent.add(sw);
      }
    }

    if (isBridge) {
      for (const side of [-1, 1]) {
        const rl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.15, len), mats.bridgeRail);
        const nx = -dz / len, nz = dx / len;
        rl.rotation.y = ang;
        rl.position.set((a.x + b.x) / 2 + nx * side * (width / 2 + 0.25), 6.1, (a.z + b.z) / 2 + nz * side * (width / 2 + 0.25));
        parent.add(rl);
      }
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 5.5, 8), mats.rock);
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
    const height = way.tags?.height ? parseFloat(way.tags.height) : levels ? levels * 3 : (7 + Math.random() * 14);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const w = Math.max(4, maxX - minX), d = Math.max(4, maxZ - minZ);
    const bmat = mats.bldg[Math.floor(Math.random() * mats.bldg.length)];

    const box = new THREE.Mesh(new THREE.BoxGeometry(w, height, d), bmat);
    box.position.set(avgX, height / 2, avgZ);
    box.castShadow = (gfx === "veryhigh");
    box.receiveShadow = (gfx === "veryhigh");
    parent.add(box);

    // Rooftop detail (Stage 1: tertiary detail)
    if (height > 10 && gfx !== "low") {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.35, d + 0.3), mats.roof);
      roof.position.set(avgX, height + 0.17, avgZ);
      parent.add(roof);
      if (gfx === "veryhigh" && Math.random() < 0.5) {
        const ac = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.2), mats.metal);
        ac.position.set(avgX + (Math.random() - 0.5) * w * 0.4, height + 0.8, avgZ + (Math.random() - 0.5) * d * 0.4);
        parent.add(ac);
      }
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
    water.position.set(mx, -1.2, mz);
    parent.add(water);
  }

  function addMountain(parent, node, cx, cz, half) {
    const p = toXZ(node.lat, node.lon);
    if (Math.abs(p.x - cx) > half || Math.abs(p.z - cz) > half) return;
    const elev = parseFloat(node.tags?.ele || "200");
    const h = Math.max(45, Math.min(220, elev * 0.4 + 45));
    const m = new THREE.Mesh(new THREE.ConeGeometry(h * 0.68, h, 9), mats.rock);
    m.position.set(p.x, h / 2 - 5, p.z);
    parent.add(m);
    if (h > 85) {
      const cap = new THREE.Mesh(new THREE.ConeGeometry(h * 0.27, h * 0.24, 9), mats.rockSnow);
      cap.position.set(p.x, h - h * 0.12 - 5, p.z);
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
    if (w < 6 || d < 6) return;
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.grassDark);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(mx, 0.025, mz);
    parent.add(patch);

    const numTrees = gfx === "low" ? 0 : gfx === "medium" ? 4 : 9;
    for (let i = 0; i < numTrees; i++) {
      const tx = minX + Math.random() * w;
      const tz = minZ + Math.random() * d;
      const scale = 0.8 + Math.random() * 0.6;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.32 * scale, 0.45 * scale, 3.2 * scale, 6), mats.trunk);
      trunk.position.set(tx, 1.6 * scale, tz);
      trunk.castShadow = (gfx === "veryhigh");
      parent.add(trunk);
      const leaf1 = new THREE.Mesh(new THREE.ConeGeometry(1.9 * scale, 2.8 * scale, 7), mats.leaf);
      leaf1.position.set(tx, 3.8 * scale, tz);
      leaf1.castShadow = (gfx === "veryhigh");
      parent.add(leaf1);
      const leaf2 = new THREE.Mesh(new THREE.ConeGeometry(1.4 * scale, 2.1 * scale, 7), mats.leaf);
      leaf2.position.set(tx, 5.3 * scale, tz);
      parent.add(leaf2);
    }
  }

  // ===== Fetch Overpass around any lat/lng (throttled + cached) =====
  let lastOverpassAt = 0;
  const OVERPASS_GAP = 600;
  async function fetchArea(lat, lng) {
    const key = `${Math.round(lat * 400)}:${Math.round(lng * 400)}`;
    const cached = areaCache.get(key);
    if (cached && Date.now() - cached.ts < 1000 * 60 * 60 * 12) return cached.data;

    const wait = OVERPASS_GAP - (Date.now() - lastOverpassAt);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastOverpassAt = Date.now();

    const d = 0.009;
    const q = `[out:json][timeout:15];
(
  way["highway"](${lat-d},${lng-d},${lat+d},${lng+d});
  way["building"](${lat-d},${lng-d},${lat+d},${lng+d});
  way["waterway"](${lat-d},${lng-d},${lat+d},${lng+d});
  way["natural"="water"](${lat-d},${lng-d},${lat+d},${lng+d});
  node["natural"="peak"](${lat-d},${lng-d},${lat+d},${lng+d});
  way["natural"="wood"](${lat-d},${lng-d},${lat+d},${lng+d});
  way["landuse"="forest"](${lat-d},${lng-d},${lat+d},${lng+d});
);
out geom;`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    try {
      const r = await fetch(OVERPASS_URL, { method: "POST", body: q, signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const data = await r.json();
      areaCache.set(key, { data, ts: Date.now() });
      if (areaCache.size > 24) {
        const oldest = [...areaCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
        if (oldest) areaCache.delete(oldest[0]);
      }
      return data;
    } catch (err) {
      clearTimeout(timer);
      console.warn("[terrain] Overpass:", err.message);
      return null;
    }
  }

  function buildChunkFromArea(cx, cz, areaData) {
    const centerX = cx * CHUNK, centerZ = cz * CHUNK;
    const half = CHUNK * 0.58;
    const g = new THREE.Group();
    let roadCount = 0;

    if (areaData && areaData.elements) {
      for (const el of areaData.elements) {
        if (el.type === "node" && el.tags?.natural === "peak") {
          addMountain(g, el, centerX, centerZ, half);
        } else if (el.type === "way" && el.geometry && el.geometry.length >= 2) {
          const tags = el.tags || {};
          const pts = el.geometry.map(p => toXZ(p.lat, p.lon));

          let inChunk = false;
          for (let i = 0; i < pts.length - 1; i++) {
            const mx = (pts[i].x + pts[i + 1].x) / 2;
            const mz = (pts[i].z + pts[i + 1].z) / 2;
            if (Math.abs(mx - centerX) <= half && Math.abs(mz - centerZ) <= half) { inChunk = true; break; }
          }
          if (!inChunk) continue;

          if (tags.highway) {
            const w = roadWidthFor(tags);
            const isBridge = tags.bridge === "yes";
            const mat = w >= 11 ? mats.asphaltWide : mats.asphaltMed;
            for (let i = 0; i < pts.length - 1; i++) {
              const a = pts[i], b = pts[i + 1];
              const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
              if (Math.abs(mx - centerX) > half || Math.abs(mz - centerZ) > half) continue;
              addRoadSegment(g, a, b, w, mat, isBridge, gfx === "veryhigh" || gfx === "high");
              roadCount++;
            }
          }
          if (tags.building) addBuilding(g, el, centerX, centerZ, half);
          if (tags.waterway || tags.natural === "water" || tags.water) addWater(g, el, centerX, centerZ, half);
          if (tags.natural === "wood" || tags.landuse === "forest") addForest(g, el, centerX, centerZ, half);
        }
      }
    }

    // Fallback procedural road if no OSM roads around this chunk (so it's never an empty void)
    if (roadCount === 0) {
      const fallbackMat = mats.asphaltMed;
      if (envMode === "buildings") {
        addRoadSegment(g, { x: centerX - CHUNK / 2, z: centerZ }, { x: centerX + CHUNK / 2, z: centerZ }, 8, fallbackMat, false, false);
        const seed = Math.abs(Math.sin(cx * 12.9898 + cz * 78.233));
        if (seed > 0.4) {
          const bh = 8 + seed * 18;
          const b = new THREE.Mesh(new THREE.BoxGeometry(8, bh, 8), mats.bldg[Math.floor(seed * 4) % 5]);
          b.position.set(centerX + 18, bh / 2, centerZ + 18);
          g.add(b);
        }
      }
    }

    // Base grass ground (Stage 2 + 3)
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(CHUNK, CHUNK), mats.grass);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(centerX, 0.01, centerZ);
    ground.receiveShadow = (gfx === "veryhigh");
    g.add(ground);

    scene.add(g);
    groups.set(`${cx}:${cz}`, g);
  }

  async function loadChunk(cx, cz) {
    const key = `${cx}:${cz}`;
    if (loaded.has(key) || pending.has(key)) return;
    pending.set(key, true);
    const [lat, lng] = toLatLng(cx * CHUNK, cz * CHUNK);
    const data = await fetchArea(lat, lng);
    pending.delete(key);
    loaded.add(key);
    if (groups.has(key)) return;
    buildChunkFromArea(cx, cz, data);
  }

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
