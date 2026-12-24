import * as THREE from "three";

const CHUNK = 120;
const RADIUS = 3;
const UNLOAD = 6;
const CACHE_TTL_MS = 1000 * 60 * 60 * 24;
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
  const roadCache = new Map();
  const loaded = new Set();
  const pending = new Map();

  const mats = {
    asphaltWide: new THREE.MeshStandardMaterial({ color: 0x1a1d24, roughness: 0.85, metalness: 0.1 }),
    asphaltMed:  new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.88, metalness: 0.05 }),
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

  let lastOverpassAt = 0;
  const OVERPASS_MIN_GAP = 500;

  async function fetchOverpass(lat, lng, radiusM = 280) {
    const key = Math.round(lat * 500) + ":" + Math.round(lng * 500);
    const cached = roadCache.get(key);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;

    const wait = OVERPASS_MIN_GAP - (Date.now() - lastOverpassAt);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastOverpassAt = Date.now();

    const d = radiusM / 111000;
    const q = `[out:json][timeout:12];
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

    try {
      const r = await fetch(OVERPASS_URL, { method: "POST", body: q });
      if (!r.ok) throw new Error("Overpass HTTP " + r.status);
      const data = await r.json();
      roadCache.set(key, { data, ts: Date.now() });
      if (roadCache.size > 40) {
        const oldest = [...roadCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
        if (oldest) roadCache.delete(oldest[0]);
      }
      return data;
    } catch (err) {
      console.warn("[terrain] Overpass failed, fallback:", err.message);
      return null;
    }
  }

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

  function addRoadSegment(parent, a, b, width, mat, isBridge) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return;
    const road = new THREE.Mesh(new THREE.PlaneGeometry(width, len), mat);
    road.rotation.x = -Math.PI / 2;
    road.rotation.z = -Math.atan2(dx, dz);
    road.position.set((a.x + b.x) / 2, isBridge ? 5.5 : 0.03, (a.z + b.z) / 2);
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

  function addBuilding(parent, way, baseY = 0) {
    if (!way.geometry || way.geometry.length < 4) return;
    const pts = way.geometry.map(p => toXZ(p.lat, p.lon));
    const avgX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
    const avgZ = pts.reduce((s, p) => s + p.z, 0) / pts.length;
    const levels = way.tags?.building_levels ? parseFloat(way.tags.building_levels) : null;
    const height = way.tags?.height ? parseFloat(way.tags.height) : levels ? levels * 3 : (6 + Math.random() * 12);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const w = Math.max(3, maxX - minX), d = Math.max(3, maxZ - minZ);
    const bmat = mats.bldg[Math.floor(Math.random() * mats.bldg.length)];
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, height, d), bmat);
    box.position.set(avgX, baseY + height / 2, avgZ);
    box.castShadow = (gfx === "veryhigh");
    box.receiveShadow = (gfx === "veryhigh");
    parent.add(box);
    if (height > 12 && gfx !== "low") {
      const band = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 1.0, d + 0.2), mats.bldgGlow);
      band.position.set(avgX, baseY + height * 0.65, avgZ);
      parent.add(band);
    }
  }

  function addWater(parent, way) {
    if (!way.geometry || way.geometry.length < 3) return;
    const pts = way.geometry.map(p => toXZ(p.lat, p.lon));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const w = maxX - minX, d = maxZ - minZ;
    if (w < 5 || d < 5) return;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.water);
    water.rotation.x = -Math.PI / 2;
    water.position.set((minX + maxX) / 2, -1.5, (minZ + maxZ) / 2);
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

  function addForest(parent, way) {
    if (!way.geometry || way.geometry.length < 3) return;
    const pts = way.geometry.map(p => toXZ(p.lat, p.lon));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const w = maxX - minX, d = maxZ - minZ;
    if (w < 5 || d < 5) return;
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.grassDark);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set((minX + maxX) / 2, 0.02, (minZ + maxZ) / 2);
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

  function buildChunkFromOSM(cx, cz, data) {
    const g = new THREE.Group();
    const centerX = cx * CHUNK, centerZ = cz * CHUNK;

    if (data && data.elements) {
      for (const el of data.elements) {
        if (el.type === "node" && el.tags?.natural === "peak") {
          const p = toXZ(el.lat, el.lon);
          if (Math.hypot(p.x - centerX, p.z - centerZ) > 400) continue;
          addMountain(g, el);
        } else if (el.type === "way") {
          const tags = el.tags || {};
          if (tags.highway) {
            if (!el.geometry || el.geometry.length < 2) continue;
            const pts = el.geometry.map(p => toXZ(p.lat, p.lon));
            const w = roadWidthFor(tags);
            const isBridge = tags.bridge === "yes";
            const mat = w >= 12 ? mats.asphaltWide : mats.asphaltMed;
            for (let i = 0; i < pts.length - 1; i++) {
              const a = pts[i], b = pts[i + 1];
              const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
              if (Math.abs(mx - centerX) > CHUNK * 0.9 || Math.abs(mz - centerZ) > CHUNK * 0.9) continue;
              addRoadSegment(g, a, b, w, mat, isBridge);
            }
          }
          if (tags.building) addBuilding(g, el);
          if (tags.waterway || tags.natural === "water" || tags.water) addWater(g, el);
          if (tags.natural === "wood" || tags.landuse === "forest") addForest(g, el);
        }
      }
    }

    scene.add(g);
    groups.set(`${cx}:${cz}`, g);
  }

  async function loadChunk(cx, cz) {
    const key = `${cx}:${cz}`;
    if (loaded.has(key) || pending.has(key)) return;
    pending.set(key, true);
    const areaData = await fetchWholeArea();
    if (pending.get(key) !== true) return;
    pending.delete(key);
    loaded.add(key);
    if (groups.has(key)) return;
    buildChunkFromArea(cx, cz, areaData);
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


  // ===== WHOLE AREA FETCH — grab all data around origin once, then split per-chunk =====
  let _areaData = null;
  let _areaPromise = null;
  async function fetchWholeArea(){
    if(_areaData) return _areaData;
    if(_areaPromise) return _areaPromise;
    _areaPromise = (async () => {
      try {
        const [lat, lng] = [originLat, originLng];
        const d = 0.008; // ~900m radius
        const q = `[out:json][timeout:20];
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
        const r = await fetch(OVERPASS_URL, { method: "POST", body: q });
        if (!r.ok) throw new Error("Overpass HTTP " + r.status);
        const data = await r.json();
        console.log("[terrain] Area fetch: " + (data.elements?.length||0) + " elements");
        _areaData = data;
        if(window.__updateMapStatus) window.__updateMapStatus(data.elements?.length || 0);
        return data;
      } catch (err) {
        console.warn("[terrain] Area fetch failed:", err.message);
        if(window.__updateMapStatus) window.__updateMapStatus(-1);
        return null;
      }
    })();
    const result = await _areaPromise;
    _areaPromise = null;
    return result;
  }

  // Build a chunk from the shared area data (filter by proximity to this chunk)
  function buildChunkFromArea(cx, cz, areaData){
    if(!areaData) return;
    const centerX = cx * CHUNK, centerZ = cz * CHUNK;
    const halfExtent = CHUNK * 0.6; // chunk half + small overlap
    const g = new THREE.Group();
    let count = 0;

    if(areaData.elements){
      for(const el of areaData.elements){
        if(el.type === "node" && el.tags?.natural === "peak"){
          const p = toXZ(el.lat, el.lon);
          if(Math.abs(p.x - centerX) > halfExtent || Math.abs(p.z - centerZ) > halfExtent) continue;
          addMountain(g, el); count++;
        } else if(el.type === "way"){
          const tags = el.tags || {};
          if(!el.geometry || el.geometry.length < 2) continue;
          // Quick check — does any vertex fall within this chunk?
          const pts = el.geometry.map(p => toXZ(p.lat, p.lon));
          const inChunk = pts.some(p => Math.abs(p.x - centerX) <= halfExtent && Math.abs(p.z - centerZ) <= halfExtent);
          if(!inChunk) continue;

          if(tags.highway){
            const w = roadWidthFor(tags);
            const isBridge = tags.bridge === "yes";
            const mat = w >= 12 ? mats.asphaltWide : mats.asphaltMed;
            for(let i=0;i<pts.length-1;i++){
              const a = pts[i], b = pts[i+1];
              const mx = (a.x+b.x)/2, mz = (a.z+b.z)/2;
              if(Math.abs(mx - centerX) > halfExtent || Math.abs(mz - centerZ) > halfExtent) continue;
              addRoadSegment(g, a, b, w, mat, isBridge); count++;
            }
          }
          if(tags.building){ addBuilding(g, el); count++; }
          if(tags.waterway || tags.natural === "water" || tags.water){ addWater(g, el); count++; }
          if(tags.natural === "wood" || tags.landuse === "forest"){ addForest(g, el); count++; }
        }
      }
    }

    if(count === 0){
      // Fallback: grass ground plane so chunk isn't empty
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(CHUNK, CHUNK), mats.grass);
      ground.rotation.x = -Math.PI/2;
      ground.position.set(centerX, 0.01, centerZ);
      g.add(ground);
    }
    scene.add(g);
    groups.set(`${cx}:${cz}`, g);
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

  // Kick off whole-area fetch immediately
  setTimeout(() => fetchWholeArea(), 50);
  return { toXZ, toLatLng, update };
}
