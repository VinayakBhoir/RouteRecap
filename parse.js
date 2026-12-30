'use strict';
const R = 6371, rad = d => d * Math.PI / 180;
function km(a, b) {
  const h = Math.sin(rad(b[1]-a[1])/2)**2 + Math.cos(rad(a[1]))*Math.cos(rad(b[1]))*Math.sin(rad(b[0]-a[0])/2)**2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
// Any coordinate spelling used by Timeline exports -> [lng, lat]
function coord(v) {
  if (!v) return null;
  let lat, lng;
  if (typeof v === 'string') [lat, lng] = v.replace(/geo:|°/g, '').split(',').map(parseFloat);
  else if (v.latLng) return coord(v.latLng);
  else {
    const a = v.latitudeE7 ?? v.latE7, o = v.longitudeE7 ?? v.lngE7;
    lat = a / 1e7; lng = o / 1e7;
  }
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? [lng, lat] : null;
}
const time = v => v == null ? NaN : /^\d+$/.test(v) ? +v : Date.parse(v);
// Calendar year/month as written in the export (keeps the trip's local date when an offset is given)
const stamp = v => /^\d{4}-/.test(v) ? v.slice(0, 10) : new Date(time(v)).toISOString().slice(0, 10);

function addPoint(out, c, t, acc) { if (c && isFinite(t) && !(acc > 200)) out.points.push({c, t, d: stamp(new Date(t).toISOString())}); }
function addTrip(out, o) { if (o.a && o.b && isFinite(o.t0) && o.t1 >= o.t0) out.trips.push(o); }

function parseJSON(j, out) {
  if (j.processedTrips) { out.ready.push(...j.processedTrips); return; }
  const segs = Array.isArray(j) ? j : j.semanticSegments || [];
  for (const s of segs) {
    const t0 = time(s.startTime), a = s.activity, v = s.visit;
    if (a) addTrip(out, {t0, t1: time(s.endTime), d: stamp(s.startTime), a: coord(a.start), b: coord(a.end),
      reported: +a.distanceMeters / 1000 || 0, type: a.topCandidate?.type || ''});
    for (const p of s.timelinePath || [])
      addPoint(out, coord(p.point), p.time ? time(p.time) : t0 + 60000 * +p.durationMinutesOffsetFromStartTime);
    if (v) { const c = coord(v.topCandidate?.placeLocation), n = v.topCandidate?.semanticType;
      if (c && /home|work/i.test(n)) out.places.push({c, name: /home/i.test(n) ? 'Home' : 'Work'}); }
  }
  for (const o of j.timelineObjects || []) {
    const a = o.activitySegment, v = o.placeVisit;
    if (a) {
      const s = a.duration?.startTimestamp || a.duration?.startTimestampMs, e = a.duration?.endTimestamp || a.duration?.endTimestampMs;
      const t0 = time(s), t1 = time(e);
      const way = (a.waypointPath?.waypoints || []).map(coord).filter(Boolean);
      const raw = a.simplifiedRawPath?.points || [];
      addTrip(out, {t0, t1, d: s && stamp(s), a: coord(a.startLocation), b: coord(a.endLocation),
        path: way.length ? way : raw.map(coord).filter(Boolean), reported: (a.distance || 0) / 1000, type: a.activityType || ''});
    }
    if (v) { const c = coord(v.location); if (c && v.location.name) out.places.push({c, name: v.location.name}); }
  }
  for (const l of j.locations || []) addPoint(out, coord(l), time(l.timestamp || l.timestampMs), l.accuracy);
}

function parseKML(text, out) {
  const x = new DOMParser().parseFromString(text, 'text/xml');
  const all = (n, tag) => [...n.getElementsByTagNameNS('*', tag)];
  const ll = s => { const [o, a] = s.trim().split(/[\s,]+/).map(Number); return coord({latitudeE7: a*1e7, longitudeE7: o*1e7}); };
  for (const tr of all(x, 'Track')) {
    const w = all(tr, 'when'), c = all(tr, 'coord');
    w.forEach((n, i) => c[i] && addPoint(out, ll(c[i].textContent), time(n.textContent)));
  }
  for (const p of all(x, 'Placemark')) {
    const line = all(p, 'LineString')[0], begin = all(p, 'begin')[0], end = all(p, 'end')[0];
    if (!line || !begin || !end) continue; // undated lines cannot be placed in a year
    const path = all(line, 'coordinates')[0].textContent.trim().split(/\s+/).map(ll).filter(Boolean);
    addTrip(out, {t0: time(begin.textContent), t1: time(end.textContent), d: stamp(begin.textContent),
      a: path[0], b: path.at(-1), path, reported: 0, type: ''});
  }
}

// Drops stationary noise and out-and-back GPS spikes. Input arrays are not modified.
function clean(pts) {
  const speed = (p, q) => km(p.c, q.c) / Math.max((q.t - p.t) / 36e5, 1/3600);
  const out = [];
  pts.forEach((p, i) => {
    const prev = out.at(-1), next = pts[i+1];
    if (prev && (p.t === prev.t || km(prev.c, p.c) < 0.025)) return;
    if (prev && next && speed(prev, p) > 300 && speed(p, next) > 300 && km(prev.c, next.c) < km(prev.c, p.c) / 2) return;
    out.push(p);
  });
  return out;
}

function buildTrips(out) {
  if (out.ready.length) return out.ready.sort((a, b) => a.t0 - b.t0);
  const pts = clean(out.points.sort((a, b) => a.t - b.t));
  const first = t => { let l = 0, h = pts.length; while (l < h) { const m = (l+h) >> 1; pts[m].t < t ? l = m+1 : h = m; } return l; };
  const used = new Uint8Array(pts.length), trips = [];
  let lastEnd = -Infinity;
  for (const s of out.trips.sort((a, b) => a.t0 - b.t0)) {
    if (s.t0 < lastEnd - 60000) continue; // same journey from an overlapping export
    lastEnd = s.t1;
    const inside = [];
    for (let i = first(s.t0); i < pts.length && pts[i].t <= s.t1; i++) { inside.push(pts[i].c); used[i] = 1; }
    if (/STILL/i.test(s.type)) continue;
    const path = [s.a, ...(s.path?.length ? s.path : inside), s.b];
    trips.push({t0: s.t0, t1: s.t1, d: s.d, path, reported: s.reported});
  }
  let run = [];
  const flush = () => {
    if (run.length > 1 && run.some(p => km(run[0].c, p.c) > 0.5))
      trips.push({t0: run[0].t, t1: run.at(-1).t, d: run[0].d, path: run.map(p => p.c), reported: 0});
    run = [];
  };
  pts.forEach((p, i) => {
    if (used[i] || (run.length && p.t - run.at(-1).t > 18e5)) flush();
    if (!used[i]) run.push(p);
  });
  flush();
  for (const t of trips) {
    const len = t.path.slice(1).reduce((s, p, i) => s + km(t.path[i], p), 0);
    t.km = t.reported || len;
    // Only endpoints, far apart: the route is unknown, so no line is drawn
    t.unknown = t.path.length === 2 && len > 2;
    const near = out.places.find(p => km(p.c, t.path.at(-1)) < 0.2);
    t.to = near ? near.name : '';
  }
  return trips.filter(t => t.km >= 0.1).sort((a, b) => a.t0 - b.t0);
}
