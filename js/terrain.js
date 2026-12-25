import * as THREE from "three";

const CHUNK = 120;
const RADIUS = 3;
const UNLOAD = 6;
const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];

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
  const areaCache = new Map();

  let areaData = null;
  let areaCenterX = 0;
  let areaCenterZ = 0;
  let areaFetchPromise = null;

  function makeAsphaltTexture(isWet) {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 512;
    const x = c.getContext("2d");
    x.fillStyle = isWet ? "#16191d" : "#1e2126";
    x.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) {
      const g = 24 + Math.random() * 30;
      x.fillStyle = `rgba(${g},${g + 2},${g + 5},${0.2 + Math.random() * 0.35})`;
      x.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
    }
    for (let i = 0; i < 16; i++) {
      x.fillStyle = `rgba(${Math.random() < 0.5 ? 10 : 46},${Math.random() < 0.5 ? 12 : 48},${Math.random() < 0.5 ? 14 : 52},0.12)`;
      x.beginPath();
      x.arc(Math.random() * 512, Math.random() * 512, 30 + Math.random() * 70, 0, Math.PI * 2);
      x.fill();
    }
    x.fillStyle = "rgba(0,0,0,0.22)";
    x.fillRect(130, 0, 54, 512);
    x.fillRect(328, 0, 54, 512);
    x.fillStyle = "rgba(195,168,98,0.72)";
    for (let y = 0; y < 512; y += 64) x.fillRect(250, y, 12, 38);
    x.fillStyle = "rgba(175,178,182,0.45)";
    x.fillRect(6, 0, 3, 512);
    x.fillRect(503, 0, 3, 512);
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
    for (let i = 0; i < 4500; i++) {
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
        const isLit = lit && Math.random() < 0.3;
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

  const mats = {
    asphaltWide: new THREE.MeshStandardMaterial({
      map: texAsphalt,
      roughness: isWet ? 0.34 : 0.86,
      metalness: isWet ? 0.45 : 0.08
    }),
    asphaltMed: new THREE.MeshStandardMaterial({
      map: texAsphalt,
      color: 0xcfd3d8,
      roughness: isWet ? 0.38 : 0.88,
      metalness: isWet ? 0.38 : 0.06
    }),
    sidewalk: new THREE.MeshStandardMaterial({ color: 0x63676e, roughness: 0.9 }),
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
    metal: new THREE.MeshStandardMaterial({ color: 0x70757c, roughness: 0.42, metalness: 0.7 }),
    awning: [
      new THREE.MeshStandardMaterial({ color: 0x8f5a3a, roughness: 0.7 }),
      new THREE.MeshStandardMaterial({ color: 0x3a6f74, roughness: 0.7 }),
      new THREE.MeshStandardMaterial({ color: 0x6b5c8a, roughness: 0.7 }),
      new THREE.MeshStandardMaterial({ color: 0x9a8440, roughness: 0.7 })
    ],
    glass: new THREE.MeshStandardMaterial({ color: 0x9bb8c9, transparent: true, opacity: 0.45, roughness: 0.1, metalness: 0.4 })
  };
  const sharedMats = new Set();
  Object.values(mats).forEach(v => {
    if (Array.isArray(v)) v.forEach(m => sharedMats.add(m));
    else sharedMats.add(v);
  });

  function hash(cx, cz) {
    const s = Math.sin(cx * 127.1 + cz * 311.7) * 43758.5453;
    return s - Math.floor(s);
  }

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

  function addRoadSegment(parent, a, b, width, mat, isBridge, hasSidewalk, yOff = 0) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.5) return;
    const ang = -Math.atan2(dx, dz);
    const road = new THREE.Mesh(new THREE.PlaneGeometry(width, len), mat);
    road.rotation.x = -Math.PI / 2;
    road.rotation.z = ang;
    road.position.set((a.x + b.x) / 2, (isBridge ? 5.5 : 0.04) + yOff, (a.z + b.z) / 2);
    road.receiveShadow = (gfx === "veryhigh");
    parent.add(road);

    if (hasSidewalk && width >= 8 && !isBridge && gfx !== "low") {
      const nx = -dz / len, nz = dx / len;
      for (const side of [-1, 1]) {
        const sw = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, len), mats.sidewalk);
        sw.rotation.y = ang;
        sw.position.set(
          (a.x + b.x) / 2 + nx * side * (width / 2 + 0.75),
          0.08 + yOff,
          (a.z + b.z) / 2 + nz * side * (width / 2 + 0.75)
        );
        parent.add(sw);
      }
    }

    if (isBridge) {
      const nx = -dz / len, nz = dx / len;
      for (const side of [-1, 1]) {
        const rl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.15, len), mats.bridgeRail);
        rl.rotation.y = ang;
        rl.position.set(
          (a.x + b.x) / 2 + nx * side * (width / 2 + 0.25),
          6.1,
          (a.z + b.z) / 2 + nz * side * (width / 2 + 0.25)
        );
        parent.add(rl);
      }
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.85, 5.5, 8), mats.rock);
      pil.position.set((a.x + b.x) / 2, 2.75, (a.z + b.z) / 2);
      parent.add(pil);
    }
  }

  function addBuildingMesh(parent, w, d, height, avgX, avgZ, matIdx, baseY = 0) {
    const ww = Math.max(3, w), dd = Math.max(3, d);
    const bmat = mats.bldg[matIdx % mats.bldg.length];
    const box = new THREE.Mesh(new THREE.BoxGeometry(ww, height, dd), bmat);
    box.position.set(avgX, baseY + height / 2, avgZ);
    box.castShadow = (gfx === "veryhigh");
    box.receiveShadow = (gfx === "veryhigh");
    parent.add(box);

    if (height > 10 && gfx !== "low") {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.3, 0.35, dd + 0.3), mats.roof);
      roof.position.set(avgX, baseY + height + 0.17, avgZ);
      parent.add(roof);
      if (gfx === "veryhigh" && (Math.abs(avgX * 0.1 + avgZ * 0.1) % 1) > 0.5) {
        const ac = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.2), mats.metal);
        ac.position.set(avgX + 1.2, baseY + height + 0.8, avgZ - 1.0);
        parent.add(ac);
      }
    }
  }

  function addShop(parent, avgX, avgZ, seed) {
    const w = 10 + seed * 4;
    const d = 8 + seed * 3;
    const h = 4.5 + seed * 2;
    const shopBody = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      mats.bldg[Math.floor(seed * 4) % mats.bldg.length]
    );
    shopBody.position.set(avgX, h / 2, avgZ);
    shopBody.castShadow = (gfx === "veryhigh");
    parent.add(shopBody);

    const awning = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.6, 0.35, 1.8),
      mats.awning[Math.floor(seed * 4) % mats.awning.length]
    );
    awning.position.set(avgX, h - 0.35, avgZ + d / 2 + 0.7);
    parent.add(awning);

    const front = new THREE.Mesh(new THREE.BoxGeometry(w - 1.6, h - 1.6, 0.08), mats.glass);
    front.position.set(avgX, h / 2 - 0.2, avgZ + d / 2 + 0.05);
    parent.add(front);
  }

  function addBridgeStructure(parent, cx, cz) {
    const bridge = new THREE.Group();
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(20, 0.6, 14),
      mats.bridgeDeck
    );
    deck.position.y = 8.5;
    bridge.add(deck);
    for (const sx of [-8.5, 8.5]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.0, 8.5, 8), mats.rock);
      pillar.position.set(sx, 4.25, 0);
      bridge.add(pillar);
    }
    for (const sz of [-6.8, 6.8]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(20, 1.0, 0.3), mats.bridgeRail);
      rail.position.set(0, 9.35, sz);
      bridge.add(rail);
    }
    bridge.position.set(cx, 0, cz);
    parent.add(bridge);
  }

  function addWater(parent, way, cx, cz) {
    if (!way.geometry || way.geometry.length < 3) return;
    const pts = way.geometry.map(p => toXZ(p.lat, p.lon));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    const mx = (minX + maxX) / 2, mz = (minZ + maxZ) / 2;
    if (Math.floor(mx / CHUNK) !== cx || Math.floor(mz / CHUNK) !== cz) return;
    const w = maxX - minX, d = maxZ - minZ;
    if (w < 5 || d < 5) return;
    const water = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.water);
    water.rotation.x = -Math.PI / 2;
    water.position.set(mx, -1.1, mz);
    parent.add(water);
  }

  function addMountain(parent, node, cx, cz) {
    const p = toXZ(node.lat, node.lon);
    if (Math.floor(p.x / CHUNK) !== cx || Math.floor(p.z / CHUNK) !== cz) return;
    const elev = parseFloat(node.tags && node.tags.ele || "200");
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

  function addTree(parent, tx, tz, scale) {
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

  function addForest(parent, way, cx, cz) {
    if (!way.geometry || way.geometry.length < 3) return;
    const pts = way.geometry.map(p => toXZ(p.lat, p.lon));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    const mx = (minX + maxX) / 2, mz = (minZ + maxZ) / 2;
    if (Math.floor(mx / CHUNK) !== cx || Math.floor(mz / CHUNK) !== cz) return;
    const w = maxX - minX, d = maxZ - minZ;
    if (w < 6 || d < 6) return;
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.grassDark);
    patch.rotation.x = -Math.PI / 2;
    patch.position.set(mx, 0.025, mz);
    parent.add(patch);
    const numTrees = gfx === "low" ? 0 : gfx === "medium" ? 4 : 8;
    for (let i = 0; i < numTrees; i++) {
      addTree(parent, minX + Math.random() * w, minZ + Math.random() * d, 0.8 + Math.random() * 0.5);
    }
  }

  function hasUsableOSM(data) {
    return !!(data && data.elements && data.elements.length >= 20);
  }

  async function fetchArea(lat, lng) {
    const key = `${Math.round(lat * 100)}:${Math.round(lng * 100)}`;
    const cached = areaCache.get(key);
    if (cached && Date.now() - cached.ts < 1000 * 60 * 60 * 12) return cached.data;

    const lsKey = "cs_osm_" + key;
    try {
      const raw = localStorage.getItem(lsKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.ts && Date.now() - parsed.ts < 1000 * 60 * 60 * 12 && parsed.data) {
          areaCache.set(key, { data: parsed.data, ts: parsed.ts });
          return parsed.data;
        }
      }
    } catch (_) {}

    const d = 0.011;
    const q = `[out:json][timeout:20];
(
  way["highway"](${lat - d},${lng - d},${lat + d},${lng + d});
  way["building"](${lat - d},${lng - d},${lat + d},${lng + d});
  way["waterway"](${lat - d},${lng - d},${lat + d},${lng + d});
  way["natural"="water"](${lat - d},${lng - d},${lat + d},${lng + d});
  way["natural"="wood"](${lat - d},${lng - d},${lat + d},${lng + d});
  way["landuse"="forest"](${lat - d},${lng - d},${lat + d},${lng + d});
  node["natural"="peak"](${lat - d},${lng - d},${lat + d},${lng + d});
);
out geom;`;

    for (const mirror of OVERPASS_MIRRORS) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8500);
      try {
        const r = await fetch(mirror, { method: "POST", body: q, signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) continue;
        const data = await r.json();
        if (data && data.elements) {
          areaCache.set(key, { data, ts: Date.now() });
          try {
            localStorage.setItem(lsKey, JSON.stringify({ data, ts: Date.now() }));
          } catch (_) {}
          return data;
        }
      } catch (_) {
        clearTimeout(timer);
      }
    }
    return null;
  }

  function buildProceduralBuildings(g, cx, cz) {
    const centerX = cx * CHUNK, centerZ = cz * CHUNK;
    const xEdge = centerX + CHUNK / 2;
    const zEdge = centerZ + CHUNK / 2;
    const roadMat = mats.asphaltWide;

    // Vertical road along right chunk edge (continuous across chunks)
    addRoadSegment(
      g,
      { x: xEdge, z: centerZ - CHUNK / 2 },
      { x: xEdge, z: centerZ + CHUNK / 2 },
      10, roadMat, false, gfx !== "low", 0
    );
    // Horizontal road along bottom chunk edge (continuous across chunks)
    addRoadSegment(
      g,
      { x: centerX - CHUNK / 2, z: zEdge },
      { x: centerX + CHUNK / 2, z: zEdge },
      10, roadMat, false, gfx !== "low", 0.005
    );

    const s1 = hash(cx, cz);
    const s2 = hash(cx + 7, cz - 3);
    const s3 = hash(cx - 5, cz + 11);

    // Street lamps near corners
    if (gfx !== "low") {
      for (const [lx, lz] of [[centerX - 42, centerZ - 42], [centerX + 42, centerZ + 42]]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 7, 6), mats.metal);
        pole.position.set(lx, 3.5, lz);
        g.add(pole);
        const bulb = new THREE.Mesh(
          new THREE.SphereGeometry(0.35, 8, 8),
          new THREE.MeshStandardMaterial({ color: 0xfff2cc, emissive: 0xffd98a, emissiveIntensity: 1.6 })
        );
        bulb.position.set(lx, 7.0, lz);
        g.add(bulb);
      }
    }

    // Bridge structure on some chunks (over intersection/road)
    if ((Math.abs(cx) + Math.abs(cz)) % 4 === 0) {
      addBridgeStructure(g, centerX - 30, centerZ - 20);
    }

    // Shops, towers, park inside block
    const bCap = gfx === "low" ? 3 : gfx === "medium" ? 5 : gfx === "high" ? 7 : 9;
    let placed = 0;
    const positions = [
      [-28, -22], [18, -26], [-20, 22], [22, 18], [0, 0],
      [-38, 4], [36, -4], [2, -36], [0, 34]
    ];
    for (let i = 0; i < positions.length && placed < bCap; i++) {
      const [ox, oz] = positions[i];
      const bx = centerX + ox, bz = centerZ + oz;
      const seed = hash(cx + i * 13, cz + i * 7);
      if (i % 3 === 0) {
        addShop(g, bx, bz, seed);
      } else if (seed > 0.55) {
        addBuildingMesh(g, 8 + seed * 8, 8 + seed * 7, 12 + seed * 28, bx, bz, Math.floor(seed * 5));
      } else if (seed < 0.22 && gfx !== "low") {
        addTree(g, bx, bz, 0.8 + seed);
        addTree(g, bx + 4, bz + 3, 0.7 + seed);
      } else {
        addBuildingMesh(g, 7 + seed * 5, 7 + seed * 4, 6 + seed * 8, bx, bz, Math.floor(seed * 5));
      }
      placed++;
    }
  }

  function buildProceduralJungle(g, cx, cz) {
    const centerX = cx * CHUNK, centerZ = cz * CHUNK;
    const roadMat = mats.asphaltMed;
    // Global winding road z = sin(x*0.022)*36
    let prev = null;
    for (let dx = -CHUNK / 2; dx <= CHUNK / 2; dx += 10) {
      const x = centerX + dx;
      const z = Math.sin(x * 0.022) * 36;
      const pt = { x, z };
      if (prev) {
        const midZ = (prev.z + pt.z) / 2;
        if (Math.abs(midZ - centerZ) <= CHUNK * 0.55) {
          addRoadSegment(g, prev, pt, 7, roadMat, false, false);
        }
      }
      prev = pt;
    }
    // Global river z = sin(x*0.011 + 1.4)*70 + 25
    let prevR = null;
    for (let dx = -CHUNK / 2; dx <= CHUNK / 2; dx += 12) {
      const x = centerX + dx;
      const z = Math.sin(x * 0.011 + 1.4) * 70 + 25;
      const pt = { x, z };
      if (prevR) {
        const midZ = (prevR.z + pt.z) / 2;
        if (Math.abs(midZ - centerZ) <= CHUNK * 0.55) {
          const dx2 = pt.x - prevR.x, dz2 = pt.z - prevR.z;
          const len = Math.hypot(dx2, dz2);
          if (len > 0.5) {
            const water = new THREE.Mesh(new THREE.PlaneGeometry(14, len + 2), mats.water);
            water.rotation.x = -Math.PI / 2;
            water.rotation.z = -Math.atan2(dx2, dz2);
            water.position.set((prevR.x + pt.x) / 2, -1.0, (prevR.z + pt.z) / 2);
            g.add(water);
          }
        }
      }
      prevR = pt;
    }

    const seed = hash(cx, cz);
    // Mountains (only jungle)
    if (seed > 0.45) {
      const mh = 30 + seed * 45;
      const mx = centerX + (hash(cx + 3, cz) - 0.5) * 70;
      const mz = centerZ + (hash(cx, cz + 5) - 0.5) * 70;
      const m = new THREE.Mesh(new THREE.ConeGeometry(mh * 0.7, mh, 8), mats.rock);
      m.position.set(mx, mh / 2 - 3, mz);
      g.add(m);
    }
    // Trees / rocks
    const tCount = gfx === "low" ? 0 : gfx === "medium" ? 5 : 10;
    for (let i = 0; i < tCount; i++) {
      const tx = centerX + (hash(cx + i * 5, cz + i) - 0.5) * CHUNK * 0.85;
      const tz = centerZ + (hash(cx + i, cz + i * 3) - 0.5) * CHUNK * 0.85;
      if (Math.abs(tx - (centerX + 0)) < 6 && Math.abs(tz - centerZ) < 6) continue;
      addTree(g, tx, tz, 0.75 + hash(cx + i, cz - i) * 0.6);
    }
  }

  function buildChunk(cx, cz, data) {
    const key = `${cx}:${cz}`;
    if (groups.has(key)) return;
    const g = new THREE.Group();
    const centerX = cx * CHUNK, centerZ = cz * CHUNK;

    const useOSM = hasUsableOSM(data);
    if (useOSM) {
      const roadSegs = [];
      const bldgs = [];
      const capRoad = gfx === "low" ? 35 : gfx === "medium" ? 55 : gfx === "high" ? 75 : 95;
      const capBldg = gfx === "low" ? 6 : gfx === "medium" ? 10 : gfx === "high" ? 16 : 22;

      for (const el of data.elements) {
        if (el.type === "node" && el.tags && el.tags.natural === "peak") {
          if (envMode === "jungle") addMountain(g, el, cx, cz);
        } else if (el.type === "way" && el.geometry && el.geometry.length >= 2) {
          const tags = el.tags || {};
          if (tags.highway) {
            const w = roadWidthFor(tags);
            const isBridge = tags.bridge === "yes";
            const mat = w >= 11 ? mats.asphaltWide : mats.asphaltMed;
            const pts = el.geometry.map(p => toXZ(p.lat, p.lon));
            for (let i = 0; i < pts.length - 1; i++) {
              const a = pts[i], b = pts[i + 1];
              const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
              if (Math.floor(mx / CHUNK) === cx && Math.floor(mz / CHUNK) === cz) {
                roadSegs.push({ a, b, w, mat, isBridge });
              }
            }
          }
          if (tags.building) {
            const pts = el.geometry.map(p => toXZ(p.lat, p.lon));
            const avgX = pts.reduce((s, p) => s + p.x, 0) / pts.length;
            const avgZ = pts.reduce((s, p) => s + p.z, 0) / pts.length;
            if (Math.floor(avgX / CHUNK) === cx && Math.floor(avgZ / CHUNK) === cz) {
              let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
              for (const p of pts) {
                minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
                minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
              }
              const w = maxX - minX, d = maxZ - minZ;
              if (w >= 3 && d >= 3) {
                const levels = tags.building_levels ? parseFloat(tags.building_levels) : null;
                const height = tags.height ? parseFloat(tags.height) : levels ? levels * 3 : (7 + hash(cx + avgX, cz + avgZ) * 14);
                bldgs.push({ avgX, avgZ, w, d, height, seed: hash(avgX, avgZ) });
              }
            }
          }
          if (tags.waterway || tags.natural === "water" || tags.water) addWater(g, el, cx, cz);
          if (tags.natural === "wood" || tags.landuse === "forest") addForest(g, el, cx, cz);
        }
      }

      // Prioritize wider roads, cap for performance
      roadSegs.sort((u, v) => v.w - u.w);
      const rCount = Math.min(capRoad, roadSegs.length);
      for (let i = 0; i < rCount; i++) {
        const seg = roadSegs[i];
        addRoadSegment(g, seg.a, seg.b, seg.w, seg.mat, seg.isBridge, gfx === "veryhigh" || gfx === "high", 0);
      }

      bldgs.sort((u, v) => (v.w * v.d) - (u.w * u.d));
      const bCount = Math.min(capBldg, bldgs.length);
      for (let i = 0; i < bCount; i++) {
        const b = bldgs[i];
        addBuildingMesh(g, b.w, b.d, b.height, b.avgX, b.avgZ, Math.floor(b.seed * 5));
      }
    } else {
      if (envMode === "buildings") buildProceduralBuildings(g, cx, cz);
      else buildProceduralJungle(g, cx, cz);
    }

    // Grass ground plane for every chunk
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(CHUNK, CHUNK), mats.grass);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(centerX, 0.01, centerZ);
    ground.receiveShadow = (gfx === "veryhigh");
    g.add(ground);

    scene.add(g);
    groups.set(key, g);
    loaded.add(key);
  }

  async function preload(px, pz, onProgress) {
    const [lat, lng] = toLatLng(px, pz);
    if (onProgress) onProgress(8, "Fetching OpenStreetMap data...");
    areaData = await fetchArea(lat, lng);
    areaCenterX = px;
    areaCenterZ = pz;

    const ccx = Math.floor(px / CHUNK);
    const ccz = Math.floor(pz / CHUNK);
    const total = 49;
    let built = 0;
    if (onProgress) {
      onProgress(45, hasUsableOSM(areaData) ? "Building roads, buildings & terrain..." : "Generating map...");
    }
    for (let dx = -RADIUS; dx <= RADIUS; dx++) {
      for (let dz = -RADIUS; dz <= RADIUS; dz++) {
        buildChunk(ccx + dx, ccz + dz, areaData);
        built++;
        if (onProgress && built % 4 === 0) {
          onProgress(45 + Math.floor((built / total) * 48), `Building chunks ${built}/${total}...`);
        }
        await new Promise(r => setTimeout(r, 0));
      }
    }
    // Also prebuild outer ring synchronously? 7x7 is done; update will load when moving
    lastCx = ccx;
    lastCz = ccz;
    if (onProgress) onProgress(96, "Finalizing world...");
    return true;
  }

  async function loadChunkAsync(cx, cz) {
    const key = `${cx}:${cz}`;
    if (groups.has(key) || pending.has(key)) return;
    pending.set(key, true);
    const chunkX = cx * CHUNK, chunkZ = cz * CHUNK;
    let data = areaData;
    if (!data || Math.hypot(chunkX - areaCenterX, chunkZ - areaCenterZ) > 950) {
      if (!areaFetchPromise) {
        const [lat, lng] = toLatLng(chunkX, chunkZ);
        areaFetchPromise = fetchArea(lat, lng).then(d => {
          areaData = d;
          areaCenterX = chunkX;
          areaCenterZ = chunkZ;
          areaFetchPromise = null;
          return d;
        }).catch(() => { areaFetchPromise = null; return null; });
      }
      data = await areaFetchPromise;
    }
    pending.delete(key);
    if (!groups.has(key)) buildChunk(cx, cz, data);
  }

  function evict(px, pz, camera) {
    if (!camera) return;
    _mat4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_mat4);
    const far = CHUNK * UNLOAD;
    for (const [key, g] of groups) {
      const parts = key.split(":");
      const cx = Number(parts[0]), cz = Number(parts[1]);
      const wx = cx * CHUNK + CHUNK / 2, wz = cz * CHUNK + CHUNK / 2;
      if (Math.hypot(wx - px, wz - pz) <= far) continue;
      _box.setFromObject(g);
      if (_frustum.intersectsBox(_box)) continue;
      scene.remove(g);
      g.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => { if (!sharedMats.has(m)) m.dispose(); });
          else if (!sharedMats.has(o.material)) o.material.dispose();
        }
      });
      groups.delete(key);
      loaded.delete(key);
    }
  }

  let lastCx = null, lastCz = null;
  function update(px, pz, camera) {
    const cx = Math.floor(px / CHUNK), cz = Math.floor(pz / CHUNK);
    if (cx !== lastCx || cz !== lastCz) {
      lastCx = cx;
      lastCz = cz;
      for (let dx = -RADIUS; dx <= RADIUS; dx++) {
        for (let dz = -RADIUS; dz <= RADIUS; dz++) {
          const key = `${cx + dx}:${cz + dz}`;
          if (!groups.has(key) && !pending.has(key)) loadChunkAsync(cx + dx, cz + dz);
        }
      }
    }
    if (camera) {
      _evictTimer += 0.016;
      if (_evictTimer > 0.5) {
        _evictTimer = 0;
        evict(px, pz, camera);
      }
    }
  }

  return { toXZ, toLatLng, update, preload };
}
