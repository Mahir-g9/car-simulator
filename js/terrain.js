import * as THREE from "three";
import * as BufferGeometryUtils from "three/addons/utils/BufferGeometryUtils.js";

const CHUNK = 120;
const RADIUS = 2; // 5x5 base + ahead prefetch
const UNLOAD = 5;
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
  let lastFail = 0;
  const netMsg = (text) => {
    let el = document.getElementById("road-msg");
    if (!el) {
      el = document.createElement("div");
      el.id = "road-msg";
      el.style.cssText = "position:fixed;left:50%;top:70px;transform:translateX(-50%);z-index:9999;background:rgba(0,0,0,.75);color:#fff;padding:8px 14px;border-radius:6px;font-size:13px;pointer-events:none";
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.display = text ? "block" : "none";
  };
  let allRoadSegments = []; // {ax,az,bx,bz,w} for snapping & minimap

  // ===== Procedural textures (Stage 3 & 4) =====
  function makeAsphaltTextures(isWet) {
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
    x.fillStyle = "rgba(0,0,0,0.24)";
    x.fillRect(130, 0, 54, 512);
    x.fillRect(328, 0, 54, 512);
    x.fillStyle = "rgba(195,168,98,0.75)";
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
    const colorTex = new THREE.CanvasTexture(c);
    colorTex.wrapS = colorTex.wrapT = THREE.RepeatWrapping;
    colorTex.repeat.set(1, 8);
    colorTex.anisotropy = 4;
    colorTex.colorSpace = THREE.SRGBColorSpace;

    // Normal map for bumpy asphalt & sun glint
    const nc = document.createElement("canvas");
    nc.width = 256; nc.height = 256;
    const nctx = nc.getContext("2d");
    nctx.fillStyle = "rgb(128,128,255)";
    nctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 6000; i++) {
      const dx = (Math.random() - 0.5) * 40;
      const dy = (Math.random() - 0.5) * 40;
      nctx.fillStyle = `rgb(${128 + dx | 0},${128 + dy | 0},245)`;
      nctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
    }
    const normalTex = new THREE.CanvasTexture(nc);
    normalTex.wrapS = normalTex.wrapT = THREE.RepeatWrapping;
    normalTex.repeat.set(2, 16);

    // Roughness map (wet puddles vs dry)
    const rc = document.createElement("canvas");
    rc.width = 256; rc.height = 256;
    const rctx = rc.getContext("2d");
    rctx.fillStyle = "#999";
    rctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 30; i++) {
      rctx.fillStyle = `rgba(30,30,30,${0.25 + Math.random() * 0.3})`;
      rctx.beginPath();
      rctx.ellipse(Math.random() * 256, Math.random() * 256, 15 + Math.random() * 35, 8 + Math.random() * 20, Math.random() * 3, 0, Math.PI * 2);
      rctx.fill();
    }
    const roughTex = new THREE.CanvasTexture(rc);
    roughTex.wrapS = roughTex.wrapT = THREE.RepeatWrapping;
    roughTex.repeat.set(1, 8);

    return { colorTex, normalTex, roughTex };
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

  const isWet = (gfx === "veryhigh" || gfx === "high");
  const { colorTex, normalTex, roughTex } = makeAsphaltTextures(gfx === "veryhigh");
  const texGrass = makeGrassTexture();
  const texWin = makeWindowTexture(6, 8, gfx !== "low");

  // ===== Materials (Stage 2 & 4) =====
  const mats = {
    asphaltWide: new THREE.MeshStandardMaterial({
      map: colorTex,
      normalMap: normalTex,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: roughTex,
      roughness: gfx === "veryhigh" ? 0.28 : 0.82,
      metalness: gfx === "veryhigh" ? 0.62 : (gfx === "high" ? 0.32 : 0.08),
      envMapIntensity: gfx === "veryhigh" ? 2.1 : (gfx === "high" ? 1.3 : 0.5)
    }),
    asphaltMed: new THREE.MeshStandardMaterial({
      map: colorTex,
      normalMap: normalTex,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: roughTex,
      color: 0xcfd3d8,
      roughness: gfx === "veryhigh" ? 0.32 : 0.85,
      metalness: gfx === "veryhigh" ? 0.52 : (gfx === "high" ? 0.25 : 0.06),
      envMapIntensity: gfx === "veryhigh" ? 1.8 : 0.5
    }),
    sidewalk: new THREE.MeshStandardMaterial({ color: 0x63676e, roughness: 0.9 }),
    bridgeDeck: new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.55, metalness: 0.35 }),
    bridgeRail: new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.4, metalness: 0.65 }),
    water: new THREE.MeshPhysicalMaterial({
      color: 0x1d3b4a, roughness: 0.1, metalness: 0.35,
      transmission: 0.35, transparent: true, opacity: 0.82
    }),
    grass: new THREE.MeshStandardMaterial({ map: texGrass, roughness: 0.95, metalness: 0 }),
    grassDark: new THREE.MeshStandardMaterial({ color: 0x1c291e, roughness: 0.95 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.92 }),
    rockSnow: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.78 }),
    trunk: new THREE.MeshStandardMaterial({ color: 0x4e3a2c, roughness: 0.9 }),
    leaf: new THREE.MeshStandardMaterial({ color: 0x263d28, roughness: 0.85 }),
    bldg: [
      new THREE.MeshStandardMaterial({ map: texWin, roughness: 0.72, metalness: 0.18 }),
      new THREE.MeshStandardMaterial({ color: 0x6d7076, roughness: 0.8, metalness: 0.14 }),
      new THREE.MeshStandardMaterial({ color: 0x555a62, roughness: 0.78, metalness: 0.16 }),
      new THREE.MeshStandardMaterial({ color: 0x454a52, roughness: 0.82, metalness: 0.12 }),
      new THREE.MeshStandardMaterial({ color: 0x7a766e, roughness: 0.78, metalness: 0.14 })
    ],
    roof: new THREE.MeshStandardMaterial({ color: 0x262a2f, roughness: 0.75 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x70757c, roughness: 0.4, metalness: 0.75 }),
    awning: [
      new THREE.MeshStandardMaterial({ color: 0x8f5a3a, roughness: 0.7 }),
      new THREE.MeshStandardMaterial({ color: 0x3a6f74, roughness: 0.7 }),
      new THREE.MeshStandardMaterial({ color: 0x6b5c8a, roughness: 0.7 }),
      new THREE.MeshStandardMaterial({ color: 0x9a8440, roughness: 0.7 })
    ],
    glass: new THREE.MeshStandardMaterial({ color: 0x9bb8c9, transparent: true, opacity: 0.45, roughness: 0.1, metalness: 0.4 })
  };
  // world-space grain, stains and wet patches (no image downloads)
  const grit = (m, s, a, wet) => {
    m.customProgramCacheKey = () => "grit" + s + "_" + a + "_" + wet;
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vGw;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          vec4 gw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
          gw = instanceMatrix * gw;
          #endif
          vGw = (modelMatrix * gw).xyz;`);
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>
          varying vec3 vGw;
          float gh(vec2 p){ vec3 q=fract(p.xyx*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
          float gn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
            return mix(mix(gh(i),gh(i+vec2(1,0)),f.x), mix(gh(i+vec2(0,1)),gh(i+vec2(1,1)),f.x), f.y); }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
          vec2 gp = vGw.xz + vec2(vGw.y * .7);
          float near = 1.0 - smoothstep(18.0, 60.0, length(vViewPosition));
          diffuseColor.rgb *= 1.0 + float(${a}) * ((gn(gp*float(${s}))-.5) + (gn(gp*float(${s})*9.0)-.5)*near + (gn(gp*.07)-.5));`)
        .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor, 0.08, float(${wet}) * smoothstep(.55, .72, gn(vGw.xz*.11)));`);
    };
  };
  grit(mats.asphaltWide, 1.6, 0.45, 0.85);
  grit(mats.asphaltMed, 1.6, 0.45, 0.7);
  grit(mats.sidewalk, 1.1, 0.35, 0.3);
  grit(mats.bridgeDeck, 1.4, 0.3, 0.4);
  grit(mats.grass, 0.8, 0.5, 0.0);
  grit(mats.grassDark, 0.8, 0.5, 0.0);
  grit(mats.rock, 0.5, 0.6, 0.0);
  const sharedMats = new Set();
  const lampMats = {
    pole: new THREE.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.8, roughness: 0.45 }),
    bulb: new THREE.MeshStandardMaterial({ color: 0xffe2b0, emissive: 0xffc774, emissiveIntensity: 2.4 }),
    beam: new THREE.MeshBasicMaterial({ color: 0xffc774, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  };
  Object.values(lampMats).forEach(m => sharedMats.add(m));
  grit(mats.bldg[1], 0.7, 0.35, 0.0);
  grit(mats.bldg[2], 0.7, 0.35, 0.0);
  Object.values(mats).forEach(v => Array.isArray(v) ? v.forEach(m => sharedMats.add(m)) : sharedMats.add(v));

  // ===== Giant minimap canvas (1024x1024 covering 1600m) =====
  const MM_SIZE = 1024;
  const MM_WORLD = 1600;
  const MM_SCALE = MM_SIZE / MM_WORLD;
  const minimapCanvas = document.createElement("canvas");
  minimapCanvas.width = MM_SIZE; minimapCanvas.height = MM_SIZE;
  const mmCtx = minimapCanvas.getContext("2d");

  function renderGiantMinimap() {
    mmCtx.fillStyle = envMode === "jungle" ? "#1d2b1f" : "#22262b";
    mmCtx.fillRect(0, 0, MM_SIZE, MM_SIZE);
    const cx = MM_SIZE / 2, cy = MM_SIZE / 2;
    const toMM = (x, z) => [cx + x * MM_SCALE, cy + z * MM_SCALE];

    // Subtle grid
    mmCtx.strokeStyle = "rgba(255,255,255,0.04)";
    mmCtx.lineWidth = 1;
    const step = 120 * MM_SCALE;
    for (let i = -step; i < MM_SIZE + step; i += step) {
      mmCtx.beginPath(); mmCtx.moveTo(i, 0); mmCtx.lineTo(i, MM_SIZE); mmCtx.stroke();
      mmCtx.beginPath(); mmCtx.moveTo(0, i); mmCtx.lineTo(MM_SIZE, i); mmCtx.stroke();
    }

    if (areaData && areaData.elements) {
      for (const el of areaData.elements) {
        if (el.type !== "way" || !el.geometry || el.geometry.length < 2) continue;
        const tags = el.tags || {};
        const pts = el.geometry.map(p => toMM(...Object.values(toXZ(p.lat, p.lon))));
        // water / forest
        if (tags.natural === "water" || tags.waterway || tags.water) {
          mmCtx.fillStyle = "#1f4c63";
          mmCtx.beginPath();
          mmCtx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) mmCtx.lineTo(pts[i][0], pts[i][1]);
          mmCtx.closePath();
          mmCtx.fill();
        } else if (tags.natural === "wood" || tags.landuse === "forest") {
          mmCtx.fillStyle = "#233b26";
          mmCtx.beginPath();
          mmCtx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) mmCtx.lineTo(pts[i][0], pts[i][1]);
          mmCtx.closePath();
          mmCtx.fill();
        } else if (tags.building && pts.length >= 4) {
          mmCtx.fillStyle = "#555d66";
          mmCtx.beginPath();
          mmCtx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) mmCtx.lineTo(pts[i][0], pts[i][1]);
          mmCtx.closePath();
          mmCtx.fill();
        } else if (tags.highway) {
          const w = roadWidthFor(tags);
          mmCtx.strokeStyle = "#0f1216";
          mmCtx.lineWidth = Math.max(2, w * MM_SCALE * 1.1);
          mmCtx.lineCap = "round";
          mmCtx.beginPath();
          mmCtx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) mmCtx.lineTo(pts[i][0], pts[i][1]);
          mmCtx.stroke();
          mmCtx.strokeStyle = "rgba(201,169,92,0.65)";
          mmCtx.lineWidth = 1;
          mmCtx.stroke();
        }
      }
    } else {
      // Procedural fallback drawn on minimap so it matches the 3D fallback
      mmCtx.strokeStyle = "#0f1216";
      mmCtx.lineWidth = 5;
      if (envMode === "buildings") {
        const av = 240 * MM_SCALE;
        for (let x = -MM_WORLD / 2; x <= MM_WORLD / 2; x += 240) {
          mmCtx.beginPath();
          mmCtx.moveTo(cx + x * MM_SCALE, 0);
          mmCtx.lineTo(cx + x * MM_SCALE, MM_SIZE);
          mmCtx.stroke();
          mmCtx.beginPath();
          mmCtx.moveTo(0, cy + x * MM_SCALE);
          mmCtx.lineTo(MM_SIZE, cy + x * MM_SCALE);
          mmCtx.stroke();
        }
      } else {
        mmCtx.beginPath();
        for (let x = -MM_WORLD / 2; x <= MM_WORLD / 2; x += 20) {
          const z = Math.sin(x * 0.022) * 36;
          const [mx, my] = toMM(x, z);
          if (x === -MM_WORLD / 2) mmCtx.moveTo(mx, my); else mmCtx.lineTo(mx, my);
        }
        mmCtx.stroke();
      }
    }
  }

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

  // ===== Geometry merging helpers (Instancing / Merging for Zero Lag) =====
  function pushTransformedPlane(bucket, w, len, x, y, z, rotZ) {
    const geo = new THREE.PlaneGeometry(w, len).toNonIndexed();
    const m = new THREE.Matrix4();
    const e = new THREE.Euler(-Math.PI / 2, 0, rotZ, "XYZ");
    m.makeRotationFromEuler(e);
    m.setPosition(x, y, z);
    geo.applyMatrix4(m);
    bucket.push(geo);
  }
  function pushTransformedBox(bucket, w, h, d, x, y, z, rotY = 0) {
    const geo = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    if (rotY) {
      const m = new THREE.Matrix4().makeRotationY(rotY);
      m.setPosition(x, y, z);
      geo.applyMatrix4(m);
    } else {
      geo.translate(x, y, z);
    }
    bucket.push(geo);
  }
  function mergeBucket(parent, geos, mat) {
    if (!geos.length) return null;
    const merged = BufferGeometryUtils.mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());
    if (!merged) return null;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = (gfx === "veryhigh");
    mesh.receiveShadow = (gfx === "veryhigh");
    parent.add(mesh);
    return mesh;
  }

  // ===== OSM Overpass fetch =====
  async function fetchArea(lat, lng) {
    const key = `${Math.round(lat * 100)}:${Math.round(lng * 100)}`;
    const cached = areaCache.get(key);
    if (cached && Date.now() - cached.ts < 1000 * 60 * 60 * 12) return cached.data;

    const lsKey = "cs_osm_v2_" + key;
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

    const d = 0.008;
    const q = `[out:json][timeout:18];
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

    const roadsOnly = `[out:json][timeout:18];way["highway"](${lat - d},${lng - d},${lat + d},${lng + d});out geom;`;
    const tries = [q, roadsOnly].flatMap(body => OVERPASS_MIRRORS.map(url => [url, body]));
    for (const [mirror, body] of tries) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      try {
        const r = await fetch(mirror, { method: "POST", body, signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) continue;
        const data = await r.json();
        if (data && data.elements && !(data.remark && !data.elements.length)) {
          areaCache.set(key, { data, ts: Date.now() });
          try { localStorage.setItem(lsKey, JSON.stringify({ data, ts: Date.now() })); } catch (_) {}
          return data;
        }
      } catch (_) { clearTimeout(timer); }
    }
    return null;
  }

  function hasUsableOSM(data) {
    if (!data || !data.elements) return false;
    let roads = 0;
    for (const el of data.elements) {
      if (el.type === "way" && el.tags && el.tags.highway) roads++;
    }
    return roads >= 3;
  }

  // Collect all road segments from OSM for snapping & minimap
  function indexRoads(data) {
    allRoadSegments = [];
    if (!data || !data.elements) return;
    for (const el of data.elements) {
      if (el.type === "way" && el.tags && el.tags.highway && el.geometry && el.geometry.length >= 2) {
        const w = roadWidthFor(el.tags);
        for (let i = 0; i < el.geometry.length - 1; i++) {
          const a = toXZ(el.geometry[i].lat, el.geometry[i].lon);
          const b = toXZ(el.geometry[i + 1].lat, el.geometry[i + 1].lon);
          allRoadSegments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, w });
        }
      }
    }
  }

  // Snap to nearest road within maxDist
  function snapToRoad(px, pz, maxDist = 120) {
    if (!allRoadSegments.length) return null;
    let best = null, bestD = maxDist * maxDist;
    for (const s of allRoadSegments) {
      const dx = s.bx - s.ax, dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz;
      if (len2 < 0.01) continue;
      let t = ((px - s.ax) * dx + (pz - s.az) * dz) / len2;
      t = Math.max(0, Math.min(1, t));
      const cx = s.ax + dx * t, cz = s.az + dz * t;
      const d2 = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
      if (d2 < bestD) {
        bestD = d2;
        best = { x: cx, z: cz, heading: Math.atan2(-dx, -dz) };
      }
    }
    return best;
  }

  // ===== Build a single chunk with merged geometry + instanced trees + LOD =====
  function buildChunk(cx, cz, data) {
    const key = `${cx}:${cz}`;
    if (groups.has(key)) return;
    const centerX = cx * CHUNK, centerZ = cz * CHUNK;
    const g = new THREE.Group();

    const lamps = [];
    const roadWideGeos = [], roadMedGeos = [];
    const sidewalkGeos = [], bridgeGeos = [];
    const waterGeos = [], forestPatchGeos = [];
    const highBldgBuckets = mats.bldg.map(() => []);
    const lowBldgBuckets = mats.bldg.map(() => []);
    const roofGeos = [], metalGeos = [], awningBuckets = mats.awning.map(() => []), glassGeos = [];
    const rockGeos = [], snowGeos = [];
    const treePositions = [];

    const useOSM = hasUsableOSM(data);

    if (useOSM) {
      let roadCount = 0;
      for (const el of data.elements) {
        if (el.type === "node" && el.tags && el.tags.natural === "peak") {
          if (envMode === "jungle") {
            const p = toXZ(el.lat, el.lon);
            if (Math.floor(p.x / CHUNK) === cx && Math.floor(p.z / CHUNK) === cz) {
              const elev = parseFloat(el.tags.ele || "200");
              const h = Math.max(45, Math.min(220, elev * 0.4 + 45));
              const mGeo = new THREE.ConeGeometry(h * 0.68, h, 9).toNonIndexed();
              mGeo.translate(p.x, h / 2 - 5, p.z);
              rockGeos.push(mGeo);
              if (h > 85) {
                const cGeo = new THREE.ConeGeometry(h * 0.27, h * 0.24, 9).toNonIndexed();
                cGeo.translate(p.x, h - h * 0.12 - 5, p.z);
                snowGeos.push(cGeo);
              }
            }
          }
          continue;
        }
        if (el.type !== "way" || !el.geometry || el.geometry.length < 2) continue;
        const tags = el.tags || {};
        const pts = el.geometry.map(p => toXZ(p.lat, p.lon));

        if (tags.highway) {
          const w = roadWidthFor(tags);
          const isBridge = tags.bridge === "yes";
          const wide = w >= 11;
          for (let i = 0; i < pts.length - 1; i++) {
            const a = pts[i], b = pts[i + 1];
            const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
            if (Math.floor(mx / CHUNK) !== cx || Math.floor(mz / CHUNK) !== cz) continue;
            const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
            if (len < 0.5) continue;
            const ang = -Math.atan2(dx, dz);
            const y = isBridge ? 5.5 : 0.04;
            pushTransformedPlane(wide ? roadWideGeos : roadMedGeos, w, len, mx, y, mz, ang);
            if (!isBridge && len > 0) for (let s = 12; s < len && lamps.length < 60; s += 30) {
              const t = s / len, off = w / 2 + 1;
              lamps.push([a.x + dx * t + dz / len * off, a.z + dz * t - dx / len * off]);
            }
            roadCount++;
            if ((gfx === "veryhigh" || gfx === "high") && w >= 8 && !isBridge) {
              const nx = -dz / len, nz = dx / len;
              for (const side of [-1, 1]) {
                pushTransformedBox(sidewalkGeos, 1.4, 0.15, len, mx + nx * side * (w / 2 + 0.7), 0.08, mz + nz * side * (w / 2 + 0.7), ang);
              }
            }
            if (isBridge) {
              pushTransformedBox(bridgeGeos, w, 0.5, len, mx, 5.4, mz, ang);
              const nx = -dz / len, nz = dx / len;
              for (const side of [-1, 1]) {
                pushTransformedBox(bridgeGeos, 0.25, 1.1, len, mx + nx * side * (w / 2 + 0.25), 6.1, mz + nz * side * (w / 2 + 0.25), ang);
              }
              pushTransformedBox(rockGeos, 1.2, 5.4, 1.2, mx, 2.7, mz, 0);
            }
          }
        }
        if (tags.waterway || tags.natural === "water" || tags.water) {
          let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
          const mx = (minX + maxX) / 2, mz = (minZ + maxZ) / 2;
          if (Math.floor(mx / CHUNK) === cx && Math.floor(mz / CHUNK) === cz) {
            const w = maxX - minX, d = maxZ - minZ;
            if (w >= 4 && d >= 4) pushTransformedPlane(waterGeos, w, d, mx, -1.0, mz, 0);
          }
        }
        if (tags.natural === "wood" || tags.landuse === "forest") {
          let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
          const mx = (minX + maxX) / 2, mz = (minZ + maxZ) / 2;
          if (Math.floor(mx / CHUNK) === cx && Math.floor(mz / CHUNK) === cz) {
            const w = maxX - minX, d = maxZ - minZ;
            if (w >= 5 && d >= 5) {
              pushTransformedPlane(forestPatchGeos, w, d, mx, 0.025, mz, 0);
              const nTrees = gfx === "low" ? 0 : gfx === "medium" ? 4 : 9;
              for (let i = 0; i < nTrees; i++) {
                treePositions.push({ x: minX + Math.random() * w, z: minZ + Math.random() * d, s: 0.75 + Math.random() * 0.5 });
              }
            }
          }
        }
        if (tags.building && pts.length >= 4) {
          let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
          const mx = (minX + maxX) / 2, mz = (minZ + maxZ) / 2;
          if (Math.floor(mx / CHUNK) !== cx || Math.floor(mz / CHUNK) !== cz) continue;
          const w = Math.max(3.5, maxX - minX), d = Math.max(3.5, maxZ - minZ);
          const seed = hash(mx, mz);
          const matIdx = Math.floor(seed * mats.bldg.length) % mats.bldg.length;
          const levels = tags.building_levels ? parseFloat(tags.building_levels) : null;
          const height = tags.height ? parseFloat(tags.height) : levels ? levels * 3 : (7 + seed * 14);
          addDetailedBuilding(highBldgBuckets, lowBldgBuckets, roofGeos, metalGeos, awningBuckets, glassGeos, mx, mz, w, d, height, matIdx, seed);
        }
      }

      if (roadCount === 0) {
        // Sparse OSM area — add connecting road so chunks don't look empty
        if (envMode === "buildings") {
          pushTransformedPlane(roadMedGeos, 8, CHUNK, centerX, 0.04, centerZ, 0);
        } else {
          pushTransformedPlane(roadMedGeos, 7, CHUNK, centerX, 0.04, centerZ, 0);
        }
      }
    } else {
      // Smooth continuous procedural fallback (no isolated square boxes)
      if (envMode === "buildings") {
        const xEdge = centerX + CHUNK / 2, zEdge = centerZ + CHUNK / 2;
        // Continuous avenues across chunk edges
        pushTransformedPlane(roadWideGeos, 11, CHUNK, xEdge, 0.04, centerZ, 0);
        pushTransformedPlane(roadWideGeos, 11, CHUNK, centerX, 0.045, zEdge, Math.PI / 2);
        if (gfx !== "low") {
          for (const side of [-1, 1]) {
            pushTransformedBox(sidewalkGeos, 1.4, 0.15, CHUNK, xEdge + side * 6.2, 0.08, centerZ, 0);
            pushTransformedBox(sidewalkGeos, 1.4, 0.15, CHUNK, centerX, 0.08, zEdge + side * 6.2, Math.PI / 2);
          }
        }
        const s1 = hash(cx, cz), s2 = hash(cx + 7, cz - 3);
        const bCap = gfx === "low" ? 3 : gfx === "medium" ? 5 : gfx === "high" ? 7 : 9;
        const offs = [[-26,-20],[18,-24],[-18,20],[22,16],[0,0],[-36,4],[34,-4],[2,-34],[0,32]];
        let placed = 0;
        for (let i = 0; i < offs.length && placed < bCap; i++) {
          const bx = centerX + offs[i][0], bz = centerZ + offs[i][1];
          const seed = hash(cx + i * 13, cz + i * 7);
          if (i % 3 === 0) {
            addDetailedBuilding(highBldgBuckets, lowBldgBuckets, roofGeos, metalGeos, awningBuckets, glassGeos, bx, bz, 10 + seed * 4, 8 + seed * 3, 5 + seed * 3, Math.floor(seed * 5), seed, true);
          } else if (seed > 0.55) {
            addDetailedBuilding(highBldgBuckets, lowBldgBuckets, roofGeos, metalGeos, awningBuckets, glassGeos, bx, bz, 8 + seed * 8, 8 + seed * 7, 13 + seed * 26, Math.floor(seed * 5), seed);
          } else if (seed < 0.22 && gfx !== "low") {
            treePositions.push({ x: bx, z: bz, s: 0.8 + seed });
            treePositions.push({ x: bx + 4, z: bz + 3, s: 0.7 + seed });
          } else {
            addDetailedBuilding(highBldgBuckets, lowBldgBuckets, roofGeos, metalGeos, awningBuckets, glassGeos, bx, bz, 7 + seed * 5, 7 + seed * 4, 6 + seed * 8, Math.floor(seed * 5), seed);
          }
          placed++;
        }
      } else {
        // Jungle mode: continuous winding road + river + trees + mountains
        let prev = null;
        for (let dx = -CHUNK / 2; dx <= CHUNK / 2; dx += 12) {
          const x = centerX + dx;
          const z = Math.sin(x * 0.022) * 36;
          const pt = { x, z };
          if (prev) {
            const mx = (prev.x + pt.x) / 2, mz = (prev.z + pt.z) / 2;
            const segLen = Math.hypot(pt.x - prev.x, pt.z - prev.z);
            if (Math.abs(mz - centerZ) <= CHUNK * 0.55 && segLen > 0.5) {
              const ang = -Math.atan2(pt.x - prev.x, pt.z - prev.z);
              pushTransformedPlane(roadMedGeos, 7, segLen + 0.5, mx, 0.04, mz, ang);
            }
          }
          prev = pt;
        }
        let prevR = null;
        for (let dx = -CHUNK / 2; dx <= CHUNK / 2; dx += 16) {
          const x = centerX + dx;
          const z = Math.sin(x * 0.011 + 1.4) * 70 + 25;
          const pt = { x, z };
          if (prevR) {
            const mx = (prevR.x + pt.x) / 2, mz = (prevR.z + pt.z) / 2;
            const segLen = Math.hypot(pt.x - prevR.x, pt.z - prevR.z);
            if (Math.abs(mz - centerZ) <= CHUNK * 0.55 && segLen > 0.5) {
              const ang = -Math.atan2(pt.x - prevR.x, pt.z - prevR.z);
              pushTransformedPlane(waterGeos, 14, segLen + 2, mx, -1.0, mz, ang);
            }
          }
          prevR = pt;
        }
        const seed = hash(cx, cz);
        if (seed > 0.45) {
          const mh = 35 + seed * 45;
          const mGeo = new THREE.ConeGeometry(mh * 0.7, mh, 8).toNonIndexed();
          mGeo.translate(centerX + (hash(cx + 3, cz) - 0.5) * 70, mh / 2 - 3, centerZ + (hash(cx, cz + 5) - 0.5) * 70);
          rockGeos.push(mGeo);
        }
        const tCount = gfx === "low" ? 0 : gfx === "medium" ? 5 : 10;
        for (let i = 0; i < tCount; i++) {
          const tx = centerX + (hash(cx + i * 5, cz + i) - 0.5) * CHUNK * 0.85;
          const tz = centerZ + (hash(cx + i, cz + i * 3) - 0.5) * CHUNK * 0.85;
          treePositions.push({ x: tx, z: tz, s: 0.75 + hash(cx + i, cz - i) * 0.55 });
        }
      }
    }

    // Ground plane (Stage 2 & 3)
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(CHUNK, CHUNK), mats.grass);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(centerX, 0.01, centerZ);
    ground.receiveShadow = (gfx === "veryhigh");
    g.add(ground);

    // Merge geometry buckets → few draw calls
    mergeBucket(g, roadWideGeos, mats.asphaltWide);
    mergeBucket(g, roadMedGeos, mats.asphaltMed);
    mergeBucket(g, sidewalkGeos, mats.sidewalk);
    mergeBucket(g, bridgeGeos, mats.bridgeDeck);
    mergeBucket(g, waterGeos, mats.water);
    mergeBucket(g, forestPatchGeos, mats.grassDark);
    mergeBucket(g, rockGeos, mats.rock);
    mergeBucket(g, snowGeos, mats.rockSnow);
    mergeBucket(g, roofGeos, mats.roof);
    mergeBucket(g, metalGeos, mats.metal);
    mergeBucket(g, glassGeos, mats.glass);

    // Buildings: high LOD group vs low LOD group
    const highGroup = new THREE.Group();
    const lowGroup = new THREE.Group();
    highBldgBuckets.forEach((arr, i) => mergeBucket(highGroup, arr, mats.bldg[i]));
    lowBldgBuckets.forEach((arr, i) => mergeBucket(lowGroup, arr, mats.bldg[i]));
    awningBuckets.forEach((arr, i) => mergeBucket(highGroup, arr, mats.awning[i]));
    g.add(highGroup);
    g.add(lowGroup);

    // Instanced trees (2 draw calls total for all trees in chunk)
    if (treePositions.length > 0 && gfx !== "low") {
      const trunkGeo = new THREE.CylinderGeometry(0.3, 0.42, 3.0, 6);
      const leafGeo = new THREE.ConeGeometry(1.8, 4.2, 7);
      const trunkInst = new THREE.InstancedMesh(trunkGeo, mats.trunk, treePositions.length);
      const leafInst = new THREE.InstancedMesh(leafGeo, mats.leaf, treePositions.length);
      trunkInst.frustumCulled = false;
      leafInst.frustumCulled = false;
      const dummy = new THREE.Object3D();
      for (let i = 0; i < treePositions.length; i++) {
        const tp = treePositions[i];
        dummy.position.set(tp.x, 1.5 * tp.s, tp.z);
        dummy.scale.set(tp.s, tp.s, tp.s);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);
        dummy.position.set(tp.x, 3.6 * tp.s, tp.z);
        dummy.updateMatrix();
        leafInst.setMatrixAt(i, dummy.matrix);
      }
      trunkInst.instanceMatrix.needsUpdate = true;
      leafInst.instanceMatrix.needsUpdate = true;
      g.add(trunkInst);
      g.add(leafInst);
    }

    g.userData = {
      highGroup,
      lowGroup,
      center: new THREE.Vector3(centerX, 0, centerZ),
      radius: CHUNK * 0.72
    };

    if (lamps.length && gfx !== "low") {
      const m4 = new THREE.Matrix4();
      const add = (geo, mat, h) => {
        const mesh = new THREE.InstancedMesh(geo, mat, lamps.length);
        lamps.forEach(([lx, lz], i) => mesh.setMatrixAt(i, m4.makeTranslation(lx, h, lz)));
        g.add(mesh);
      };
      add(new THREE.CylinderGeometry(0.08, 0.12, 6, 6), lampMats.pole, 3);
      add(new THREE.SphereGeometry(0.22, 8, 6), lampMats.bulb, 6.1);
      add(new THREE.ConeGeometry(2.2, 6, 12, 1, true), lampMats.beam, 3);
    }
    scene.add(g);
    groups.set(key, g);
    loaded.add(key);
  }

  function addDetailedBuilding(highBuckets, lowBuckets, roofGeos, metalGeos, awningBuckets, glassGeos, x, z, w, d, height, matIdx, seed, isShop = false) {
    // Low LOD: plain box
    pushTransformedBox(lowBuckets[matIdx], w, height, d, x, height / 2, z);
    // High LOD: main body + details
    pushTransformedBox(highBuckets[matIdx], w, height, d, x, height / 2, z);
    if (gfx !== "low") {
      // Roof parapet + AC unit
      pushTransformedBox(roofGeos, w + 0.3, 0.35, d + 0.3, x, height + 0.17, z);
      if (gfx === "veryhigh" || gfx === "high") {
        pushTransformedBox(metalGeos, 1.2, 0.7, 1.2, x + (seed - 0.5) * w * 0.4, height + 0.65, z + (seed - 0.5) * d * 0.4);
      }
      // Gate / door on front
      const doorW = 1.6, doorH = 2.2;
      pushTransformedBox(metalGeos, doorW, doorH, 0.12, x, doorH / 2, z - d / 2 - 0.06);
      // Shopfront awning & glass
      if (isShop || (gfx !== "low" && seed > 0.6)) {
        pushTransformedBox(awningBuckets[matIdx % awningBuckets.length], w + 0.5, 0.3, 1.5, x, Math.min(height - 0.4, 3.1), z - d / 2 - 0.75);
        pushTransformedBox(glassGeos, w - 1.8, Math.min(2.0, height - 1.2), 0.08, x, 1.3, z - d / 2 - 0.04);
      }
      // Balconies on tall buildings
      if (height > 11 && gfx !== "low") {
        for (let lvl = 1; lvl * 3.2 < height - 2; lvl++) {
          pushTransformedBox(metalGeos, w * 0.45, 0.22, 0.6, x, lvl * 3.2, z - d / 2 - 0.25);
        }
      }
    }
  }

  async function preload(px, pz, heading, onProgress) {
    const [lat, lng] = toLatLng(px, pz);
    if (onProgress) onProgress(6, "Fetching OpenStreetMap roads & buildings...");
    areaData = await fetchArea(lat, lng);
    areaCenterX = px;
    areaCenterZ = pz;
    indexRoads(areaData);
    renderGiantMinimap();

    const ccx = Math.floor(px / CHUNK);
    const ccz = Math.floor(pz / CHUNK);
    const coords = new Set();
    for (let dx = -RADIUS; dx <= RADIUS; dx++) {
      for (let dz = -RADIUS; dz <= RADIUS; dz++) {
        coords.add(`${ccx + dx}:${ccz + dz}`);
      }
    }
    // Prefetch ahead along heading
    const ax = px - Math.sin(heading || 0) * CHUNK * 1.5;
    const az = pz - Math.cos(heading || 0) * CHUNK * 1.5;
    const acx = Math.floor(ax / CHUNK), acz = Math.floor(az / CHUNK);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        coords.add(`${acx + dx}:${acz + dz}`);
      }
    }
    const list = [...coords];
    let built = 0;
    for (const k of list) {
      if (groups.has(k)) { built++; continue; }
      const [cx, cz] = k.split(":").map(Number);
      buildChunk(cx, cz, areaData);
      built++;
      if (onProgress && built % 3 === 0) {
        onProgress(45 + Math.floor((built / list.length) * 50), `Building chunks ${built}/${list.length}...`);
      }
      await new Promise(r => setTimeout(r, 0));
    }
    lastCx = ccx; lastCz = ccz;
    return true;
  }

  async function loadChunkAsync(cx, cz) {
    const key = `${cx}:${cz}`;
    if (groups.has(key) || pending.has(key)) return;
    pending.set(key, true);
    const chunkX = cx * CHUNK, chunkZ = cz * CHUNK;
    let data = areaData;
    if (!data || Math.hypot(chunkX - areaCenterX, chunkZ - areaCenterZ) > 600) {
      if (!areaFetchPromise && Date.now() - lastFail > 10000) {
        netMsg("Loading real roads...");
        const [lat, lng] = toLatLng(chunkX, chunkZ);
        areaFetchPromise = fetchArea(lat, lng).then(d => {
          if (!d) { lastFail = Date.now(); areaFetchPromise = null; netMsg("Road servers not responding, retrying..."); return null; }
          netMsg("");
          areaData = d;
          areaCenterX = chunkX;
          areaCenterZ = chunkZ;
          indexRoads(d);
          renderGiantMinimap();
          areaFetchPromise = null;
          return d;
        }).catch(() => { areaFetchPromise = null; return null; });
      }
      data = await areaFetchPromise;
    }
    pending.delete(key);
    if (data && !groups.has(key)) buildChunk(cx, cz, data);
  }

  function evict(px, pz) {
    const far = CHUNK * UNLOAD;
    for (const [key, g] of groups) {
      const [cx, cz] = key.split(":").map(Number);
      const wx = cx * CHUNK + CHUNK / 2, wz = cz * CHUNK + CHUNK / 2;
      if (Math.hypot(wx - px, wz - pz) <= far) continue;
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

  let lastCx = null, lastCz = null, _lodTimer = 0;
  function update(px, pz, heading, camera, dt = 0.016) {
    const cx = Math.floor(px / CHUNK), cz = Math.floor(pz / CHUNK);
    if (cx !== lastCx || cz !== lastCz) {
      lastCx = cx; lastCz = cz;
      const toLoad = [];
      for (let dx = -RADIUS; dx <= RADIUS; dx++) {
        for (let dz = -RADIUS; dz <= RADIUS; dz++) toLoad.push([cx + dx, cz + dz]);
      }
      // Prefetch ahead
      const ax = px - Math.sin(heading || 0) * CHUNK * 1.8;
      const az = pz - Math.cos(heading || 0) * CHUNK * 1.8;
      const acx = Math.floor(ax / CHUNK), acz = Math.floor(az / CHUNK);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) toLoad.push([acx + dx, acz + dz]);
      }
      for (const [lx, lz] of toLoad) {
        const key = `${lx}:${lz}`;
        if (!groups.has(key) && !pending.has(key)) loadChunkAsync(lx, lz);
      }
    }

    // Frustum culling + LOD (throttled to 0.2s)
    _lodTimer += dt;
    if (_lodTimer > 0.2) {
      _lodTimer = 0;
      if (camera) {
        _mat4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        _frustum.setFromProjectionMatrix(_mat4);
      }
      for (const [, g] of groups) {
        const ud = g.userData;
        const dist = Math.hypot(ud.center.x - px, ud.center.z - pz);
        let inFrustum = true;
        if (camera) {
          _box.setFromCenterAndSize(ud.center, new THREE.Vector3(CHUNK * 0.85, 40, CHUNK * 0.85));
          inFrustum = _frustum.intersectsBox(_box);
        }
        g.visible = inFrustum && dist < CHUNK * (UNLOAD + 0.5);
        if (ud.highGroup && ud.lowGroup) {
          const useHigh = dist < 160;
          ud.highGroup.visible = useHigh;
          ud.lowGroup.visible = !useHigh;
        }
      }
      evict(px, pz);
    }
  }

  return {
    toXZ, toLatLng, update, preload, snapToRoad,
    getMinimapCanvas: () => minimapCanvas,
    getMinimapBounds: () => ({ size: MM_SIZE, world: MM_WORLD, scale: MM_SCALE })
  };
}
