const map = L.map("map").setView([24.7471, 90.4203], 15);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap" }).addTo(map);
let isDrawingMode = true, currentLinePoints = [], currentPolyline = null, segments = [], startMarker = null, builtChunks = [], roadWaypoints = [];
const statusPill = document.getElementById("status-pill"), startBtn = document.getElementById("start-btn"), drawToggleBtn = document.getElementById("draw-toggle-btn");
function setStatus(msg) { statusPill.textContent = msg; }
function snapLatLng(latlng) {
  const targetPt = map.latLngToLayerPoint(latlng); let best = latlng, bestDist = 22;
  for (const seg of segments) for (const p of seg.latlngs) { const d = targetPt.distanceTo(map.latLngToLayerPoint(p)); if (d < bestDist) { bestDist = d; best = p; } }
  for (const p of currentLinePoints) { const d = targetPt.distanceTo(map.latLngToLayerPoint(p)); if (d > 0 && d < bestDist) { bestDist = d; best = p; } }
  return best;
}
function refreshStartMarker() {
  if (startMarker) map.removeLayer(startMarker);
  const firstSeg = segments[0]; const firstPt = firstSeg && firstSeg.latlngs[0] ? firstSeg.latlngs[0] : currentLinePoints[0];
  if (firstPt) startMarker = L.circleMarker(firstPt, { radius: 8, color: "#22c55e", fillColor: "#22c55e", fillOpacity: 1 }).addTo(map).bindTooltip("Car Start", { permanent: false });
}
function commitCurrentSegment() {
  if (currentLinePoints.length >= 2) { const layer = L.polyline(currentLinePoints, { color: "#38bdf8", weight: 6 }).addTo(map); segments.push({ latlngs: [...currentLinePoints], layer, verified: false }); refreshStartMarker(); }
  if (currentPolyline) { map.removeLayer(currentPolyline); currentPolyline = null; }
  currentLinePoints = []; startBtn.disabled = segments.length === 0;
}
map.on("click", (e) => {
  if (!isDrawingMode) return;
  currentLinePoints.push(snapLatLng(e.latlng)); refreshStartMarker();
  if (currentPolyline) currentPolyline.setLatLngs(currentLinePoints);
  else currentPolyline = L.polyline(currentLinePoints, { color: "#facc15", weight: 5, dashArray: "6 6" }).addTo(map);
  setStatus(`Drawing segment (${currentLinePoints.length} pts) — double-click or toggle to finish line`);
});
map.on("dblclick", () => { if (!isDrawingMode) return; commitCurrentSegment(); setStatus(`Saved segment #${segments.length}. Draw another line or click Check 360°`); });
drawToggleBtn.addEventListener("click", () => {
  if (isDrawingMode) { commitCurrentSegment(); isDrawingMode = false; drawToggleBtn.textContent = "Draw Line: OFF"; drawToggleBtn.classList.remove("primary"); setStatus("Drawing paused — click Check 360° then Start"); }
  else { isDrawingMode = true; drawToggleBtn.textContent = "Draw Line: ON"; drawToggleBtn.classList.add("primary"); setStatus("Tap map to draw a new snapped line"); }
});
document.getElementById("undo-btn").addEventListener("click", () => {
  if (currentLinePoints.length > 0) { currentLinePoints.pop(); if (currentPolyline) currentPolyline.setLatLngs(currentLinePoints); return; }
  const last = segments.pop(); if (last) map.removeLayer(last.layer); refreshStartMarker(); startBtn.disabled = segments.length === 0; setStatus("Undid last segment");
});
document.getElementById("clear-btn").addEventListener("click", () => {
  segments.forEach(s => map.removeLayer(s.layer)); segments = []; currentLinePoints = [];
  if (currentPolyline) { map.removeLayer(currentPolyline); currentPolyline = null; }
  if (startMarker) { map.removeLayer(startMarker); startMarker = null; }
  startBtn.disabled = true; setStatus("Cleared all road lines");
});
function loadGoogleMapsIfNeeded(key) {
  return new Promise((resolve) => {
    if (!key) return resolve(false);
    if (window.google && window.google.maps && window.google.maps.StreetViewService) return resolve(true);
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}`;
    script.onload = () => resolve(true); script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}
async function checkPoint360(latlng, hasGmaps) {
  if (!hasGmaps) return true;
  const sv = new google.maps.StreetViewService();
  return new Promise((resolve) => { sv.getPanorama({ location: { lat: latlng.lat, lng: latlng.lng }, radius: 50 }, (_, status) => resolve(status === "OK")); });
}
document.getElementById("check-btn").addEventListener("click", async () => {
  commitCurrentSegment(); if (segments.length === 0) { setStatus("Draw at least one road segment first"); return; }
  const key = document.getElementById("gmaps-key-input").value.trim(); const hasGmaps = await loadGoogleMapsIfNeeded(key);
  let availableCount = 0;
  for (const seg of segments) { const mid = seg.latlngs[Math.floor(seg.latlngs.length / 2)]; const ok = await checkPoint360(mid, hasGmaps); seg.verified = ok; seg.layer.setStyle({ color: ok ? "#22c55e" : "#ef4444", weight: 7 }); if (ok) availableCount++; }
  startBtn.disabled = availableCount === 0;
  setStatus(availableCount === segments.length ? `360° available on all ${segments.length} road segment(s) — ready to Start` : `${availableCount}/${segments.length} segments have 360° (green = ready, red = none)`);
});
function latLngsToWorldMeters(allSegments) {
  const origin = allSegments[0].latlngs[0], R = 6378137;
  const toXZ = (ll) => { const dLat = (ll.lat - origin.lat) * Math.PI / 180; const dLng = (ll.lng - origin.lng) * Math.PI / 180; return { x: dLng * R * Math.cos(origin.lat * Math.PI / 180), z: -dLat * R }; };
  const pts = [];
  for (const seg of allSegments) {
    if (!seg.verified && segments.some(s => s.verified)) continue;
    for (let i = 0; i < seg.latlngs.length; i++) { const p = toXZ(seg.latlngs[i]); if (pts.length === 0 || Math.hypot(p.x - pts[pts.length - 1].x, p.z - pts[pts.length - 1].z) > 0.5) pts.push(p); }
  }
  if (pts.length < 2) pts.push({ x: 0, z: -60 }, { x: 40, z: -120 }, { x: 0, z: -200 });
  return pts;
}
function buildChunkMesh(ptsA, ptsB, chunkIndex) {
  const group = new THREE.Group(), roadWidth = 10;
  for (let i = 0; i < ptsA.length - 1; i++) {
    const a = ptsA[i], b = ptsA[i + 1], dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const roadGeo = new THREE.PlaneGeometry(roadWidth, len);
    const roadMat = new THREE.MeshStandardMaterial({ color: (chunkIndex + i) % 2 === 0 ? 0x262b36 : 0x2c3240, roughness: 0.85 });
    const mesh = new THREE.Mesh(roadGeo, roadMat); mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((a.x + b.x) / 2, 0, (a.z + b.z) / 2); mesh.rotation.z = -Math.atan2(dx, dz); group.add(mesh);
    const postGeo = new THREE.BoxGeometry(0.4, 1.2, 0.4);
    const postMat = new THREE.MeshStandardMaterial({ color: chunkIndex % 2 === 0 ? 0xf59e0b : 0x38bdf8 });
    const nx = (-dz / len) * (roadWidth * 0.52), nz = (dx / len) * (roadWidth * 0.52);
    const leftPost = new THREE.Mesh(postGeo, postMat); leftPost.position.set(b.x + nx, 0.6, b.z + nz); group.add(leftPost);
    const rightPost = new THREE.Mesh(postGeo, postMat); rightPost.position.set(b.x - nx, 0.6, b.z - nz); group.add(rightPost);
  }
  const groundGeo = new THREE.PlaneGeometry(260, 260);
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x151921, roughness: 1 });
  const ground = new THREE.Mesh(groundGeo, groundMat); ground.rotation.x = -Math.PI / 2; ground.position.set(ptsA[0].x, -0.05, ptsA[0].z); group.add(ground);
  return group;
}
let scene, camera, renderer, carRig;
let carState = { x: 0, y: 1.35, z: 0, heading: 0, vx: 0, vz: 0, speed: 0, steerAngle: 0 };
let isDriving = false, gasHeld = false, brakeHeld = false;
function initThreeScene() {
  const canvas = document.getElementById("game-canvas");
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  scene = new THREE.Scene(); scene.background = new THREE.Color(0x0d121a); scene.fog = new THREE.FogExp2(0x0d121a, 0.0045);
  camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 600);
  carRig = new THREE.Group(); carRig.add(camera); scene.add(carRig);
  const hoodGeo = new THREE.BoxGeometry(1.5, 0.25, 1.4);
  const hoodMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.4, roughness: 0.3 });
  const hood = new THREE.Mesh(hoodGeo, hoodMat); hood.position.set(0, -0.55, -1.35); carRig.add(hood);
  const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.1); scene.add(hemi);
  const dir = new THREE.DirectionalLight(0xffffff, 0.9); dir.position.set(30, 60, 20); scene.add(dir);
}
document.getElementById("start-btn").addEventListener("click", async () => {
  // Fullscreen + ask to rotate phone
  try {
    const el = document.documentElement;
    if (el.requestFullscreen) await el.requestFullscreen();
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
  } catch (_) {}
  if (window.innerHeight > window.innerWidth) {
    alert("Please rotate your phone to landscape for the best driving view.");
  }
  commitCurrentSegment();
  const chunkSize = Math.max(15, Number(document.getElementById("chunk-size-input").value) || 40);
  roadWaypoints = latLngsToWorldMeters(segments);
  document.getElementById("setup-screen").style.display = "none";
  const loadingScreen = document.getElementById("loading-screen"), gridEl = document.getElementById("chunk-grid"), barEl = document.getElementById("progress-bar"), subEl = document.getElementById("loading-sub");
  gridEl.innerHTML = ""; barEl.style.width = "0%"; loadingScreen.style.display = "flex";
  initThreeScene(); builtChunks = [];
  const chunkGroups = []; let currentChunkPts = [roadWaypoints[0]], accumDist = 0;
  for (let i = 1; i < roadWaypoints.length; i++) {
    let a = roadWaypoints[i - 1], b = roadWaypoints[i], segDist = Math.hypot(b.x - a.x, b.z - a.z);
    while (segDist > 0) {
      const need = chunkSize - accumDist;
      if (segDist >= need) {
        const t = need / segDist; const splitPt = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        currentChunkPts.push(splitPt); chunkGroups.push(currentChunkPts); currentChunkPts = [splitPt];
        a = splitPt; segDist = Math.hypot(b.x - a.x, b.z - a.z); accumDist = 0;
      } else { currentChunkPts.push(b); accumDist += segDist; segDist = 0; }
    }
  }
  if (currentChunkPts.length >= 2) chunkGroups.push(currentChunkPts);
  const total = chunkGroups.length;
  for (let i = 0; i < total; i++) { const box = document.createElement("div"); box.className = "chunk-box"; gridEl.appendChild(box); }
  for (let i = 0; i < total; i++) {
    subEl.textContent = `Generating chunk ${i + 1} / ${total} (${chunkSize}m each)...`;
    const grp = buildChunkMesh(chunkGroups[i], chunkGroups[i + 1] || null, i); scene.add(grp); builtChunks.push(grp);
    gridEl.children[i].classList.add("done"); barEl.style.width = `${Math.round(((i + 1) / total) * 100)}%`;
    await new Promise(r => setTimeout(r, 140));
  }
  const p0 = roadWaypoints[0], p1 = roadWaypoints[1] || { x: p0.x, z: p0.z - 10 };
  const initialHeading = Math.atan2(-(p1.x - p0.x), -(p1.z - p0.z));
  carState = { x: p0.x, y: 1.35, z: p0.z, heading: initialHeading, vx: 0, vz: 0, speed: 0, steerAngle: 0 };
  loadingScreen.style.display = "none"; document.getElementById("drive-screen").style.display = "block";
  isDriving = true; lastFrameTime = performance.now(); requestAnimationFrame(gameLoop);
});
document.getElementById("exit-btn").addEventListener("click", () => { isDriving = false; document.getElementById("drive-screen").style.display = "none"; document.getElementById("setup-screen").style.display = "flex"; map.invalidateSize(); });
const wheelEl = document.getElementById("steering-wheel");
let wheelAngle = 0, isDraggingWheel = false, lastPointerAngle = 0;
function getPointerAngle(el, clientX, clientY) { const rect = el.getBoundingClientRect(), cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2; return Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI); }
function updateWheelVisual() { wheelEl.style.transform = `rotate(${wheelAngle.toFixed(1)}deg)`; }
wheelEl.addEventListener("pointerdown", (e) => { e.preventDefault(); isDraggingWheel = true; wheelEl.setPointerCapture(e.pointerId); lastPointerAngle = getPointerAngle(wheelEl, e.clientX, e.clientY); });
wheelEl.addEventListener("pointermove", (e) => {
  if (!isDraggingWheel) return;
  const nowAngle = getPointerAngle(wheelEl, e.clientX, e.clientY); let delta = nowAngle - lastPointerAngle;
  if (delta > 180) delta -= 360; if (delta < -180) delta += 360; lastPointerAngle = nowAngle;
  wheelAngle = Math.max(-135, Math.min(135, wheelAngle + delta)); updateWheelVisual();
});
function releaseWheel() { isDraggingWheel = false; }
wheelEl.addEventListener("pointerup", releaseWheel); wheelEl.addEventListener("pointercancel", releaseWheel);
const gasBtn = document.getElementById("gas-btn"), brakeBtn = document.getElementById("brake-btn"), keys = {};
function bindHold(el, setter) {
  el.addEventListener("pointerdown", (e) => { e.preventDefault(); setter(true); el.classList.add("active"); });
  const off = () => { setter(false); el.classList.remove("active"); };
  el.addEventListener("pointerup", off); el.addEventListener("pointercancel", off); el.addEventListener("pointerleave", off);
}
bindHold(gasBtn, (v) => gasHeld = v); bindHold(brakeBtn, (v) => brakeHeld = v);
window.addEventListener("keydown", (e) => { keys[e.code] = true; }); window.addEventListener("keyup", (e) => { keys[e.code] = false; });
let lastFrameTime = 0;
function gameLoop(now) {
  if (!isDriving) return;
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000); lastFrameTime = now;
  if (!isDraggingWheel) {
    if (keys["ArrowLeft"] || keys["KeyA"]) wheelAngle = Math.max(-135, wheelAngle - 220 * dt);
    else if (keys["ArrowRight"] || keys["KeyD"]) wheelAngle = Math.min(135, wheelAngle + 220 * dt);
    else { const returnSpeed = 240; if (Math.abs(wheelAngle) < returnSpeed * dt) wheelAngle = 0; else wheelAngle -= Math.sign(wheelAngle) * returnSpeed * dt; }
    updateWheelVisual();
  }
  const throttle = (gasHeld || keys["ArrowUp"] || keys["KeyW"]) ? 1 : 0;
  const braking = (brakeHeld || keys["ArrowDown"] || keys["KeyS"]) ? 1 : 0;
  const steerNorm = wheelAngle / 135;
  const fwdX = -Math.sin(carState.heading), fwdZ = -Math.cos(carState.heading);
  const rightX = Math.cos(carState.heading), rightZ = -Math.sin(carState.heading);
  let forwardSpeed = carState.vx * fwdX + carState.vz * fwdZ;
  let lateralSpeed = carState.vx * rightX + carState.vz * rightZ;
  const accelForce = 28, brakeForce = 38, maxSpeed = 42;
  if (throttle > 0) forwardSpeed += accelForce * throttle * dt;
  if (braking > 0) { if (forwardSpeed > 0.5) forwardSpeed -= brakeForce * braking * dt; else forwardSpeed -= 14 * braking * dt; }
  if (throttle === 0 && braking === 0) forwardSpeed *= Math.pow(0.45, dt);
  forwardSpeed = Math.max(-10, Math.min(maxSpeed, forwardSpeed));
  const speedFactor = Math.min(1, Math.abs(forwardSpeed) / 7);
  const isDrifting = Math.abs(lateralSpeed) > 3.2 || (braking > 0 && Math.abs(forwardSpeed) > 9 && Math.abs(steerNorm) > 0.35);
  const turnRate = -(isDrifting ? 2.65 : 2.15) * steerNorm * speedFactor * (forwardSpeed >= -0.2 ? 1 : -1);
  carState.heading += turnRate * dt;
  const lateralGrip = isDrifting ? 2.4 : 7.5; lateralSpeed *= Math.exp(-lateralGrip * dt);
  const newFwdX = -Math.sin(carState.heading), newFwdZ = -Math.cos(carState.heading);
  const newRightX = Math.cos(carState.heading), newRightZ = -Math.sin(carState.heading);
  carState.vx = newFwdX * forwardSpeed + newRightX * lateralSpeed;
  carState.vz = newFwdZ * forwardSpeed + newRightZ * lateralSpeed;
  carState.x += carState.vx * dt; carState.z += carState.vz * dt;
  carState.speed = Math.hypot(carState.vx, carState.vz);
  carRig.position.set(carState.x, carState.y, carState.z); carRig.rotation.y = carState.heading;
  camera.rotation.z = -lateralSpeed * 0.012;
  camera.fov = 72 + Math.min(12, carState.speed * 0.25); camera.updateProjectionMatrix();
  const chunkSize = Math.max(15, Number(document.getElementById("chunk-size-input").value) || 40);
  const distFromStart = Math.hypot(carState.x - roadWaypoints[0].x, carState.z - roadWaypoints[0].z);
  const activeChunk = Math.min(builtChunks.length, Math.max(1, Math.floor(distFromStart / chunkSize) + 1));
  const kmh = Math.round(carState.speed * 3.6);
  document.getElementById("speed-readout").textContent = `${kmh} km/h | Chunk ${activeChunk} / ${builtChunks.length}`;
  renderer.render(scene, camera); requestAnimationFrame(gameLoop);
}
window.addEventListener("resize", () => {
  if (!renderer || !camera) return;
  camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
