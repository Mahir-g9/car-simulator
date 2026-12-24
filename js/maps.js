let map=null, startMarker=null, endMarker=null, startLatLng=null, endLatLng=null, onPick=null;
export function initMap(container, mode, pickCallback){
  // Full teardown of any previous map instance (fixes crash on mode change)
  if (map) {
    try { map.off(); map.remove(); } catch(_){}
    map = null;
  }
  const el = typeof container === "string" ? document.getElementById(container) : container;
  if (!el) { console.error("initMap: container not found"); return null; }
  // Ensure container has real size before Leaflet measures it
  el.style.width = el.style.width || "100%";
  if (el.clientHeight < 50) el.style.height = "34vh";

  map = L.map(el, { preferCanvas: true, zoomControl: true, attributionControl: true, dragging: true, scrollWheelZoom: true })
           .setView([24.7471, 90.4203], 14);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    tileSize: 256,
    updateWhenIdle: true,
    updateWhenZooming: false,
    keepBuffer: 2,
    attribution: "&copy; OSM"
  }).addTo(map);

  onPick = pickCallback;
  map.on("click", (e) => {
    if (mode === "manual") {
      if (!startLatLng) { startLatLng = e.latlng; startMarker = L.marker(e.latlng).addTo(map); }
      else if (!endLatLng) { endLatLng = e.latlng; endMarker = L.marker(e.latlng).addTo(map); }
      else {
        if (startMarker) map.removeLayer(startMarker);
        if (endMarker) map.removeLayer(endMarker);
        startLatLng = e.latlng; endLatLng = null;
        startMarker = L.marker(e.latlng).addTo(map);
      }
    } else {
      startLatLng = e.latlng;
      if (startMarker) map.removeLayer(startMarker);
      startMarker = L.marker(e.latlng).addTo(map);
    }
    if (onPick) onPick({ start: startLatLng, end: endLatLng, mode });
  });

  // Defer invalidateSize so layout has settled — two passes for Android
  setTimeout(() => { try { map && map.invalidateSize(); } catch(_){} }, 80);
  setTimeout(() => { try { map && map.invalidateSize(); } catch(_){} }, 300);
  return map;
}
export function getMap(){return map;}
export function getPick(){return {start:startLatLng,end:endLatLng};}
export function resetPick(){if(map){if(startMarker)map.removeLayer(startMarker);if(endMarker)map.removeLayer(endMarker);}startLatLng=null;endLatLng=null;startMarker=null;endMarker=null;}
export async function fetchRoadsAround(lat,lng,radius=800){
  const d=radius/111000;
  const q=`[out:json][timeout:10];way["highway"](${lat-d},${lng-d},${lat+d},${lng+d});out geom;`;
  const r=await fetch("https://overpass-api.de/api/interpreter",{method:"POST",body:q});
  return await r.json();
}

export function setViewTo(lat, lng, zoom=17){
  if(!map) return;
  try { map.setView([lat, lng], zoom, { animate: false }); } catch(_){}
  // Drop a marker at current position so user sees "you are here"
  if(startMarker) map.removeLayer(startMarker);
  startMarker = L.marker([lat, lng]).addTo(map).bindPopup("You are here").openPopup();
  startLatLng = { lat, lng };
  // Clear end marker if present
  if(endMarker){ map.removeLayer(endMarker); endMarker = null; endLatLng = null; }
}
