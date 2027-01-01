'use strict';
const $ = id => document.getElementById(id);
const COLORS = ['#ffd166','#ff5d8f','#4cc9f0','#80ed99','#c77dff','#ff9f1c'];
let trips = [], map, cfg, busy = false, stopped = false;
const say = m => $('status').textContent = m;
const fmt = n => Math.round(n).toLocaleString('en');

fetch('config.json').then(r => r.json()).then(c => {
  cfg = c;
  for (const k of ['title','duration','width','fps','style']) $(k).value = c[k];
  $('terrain').checked = c.terrain;
});

$('files').onchange = async e => {
  const out = {trips: [], points: [], places: [], ready: []}, bad = [];
  for (const f of e.target.files) {
    say(`Reading ${f.name}…`);
    try { const text = await f.text(); /\.kml$/i.test(f.name) ? parseKML(text, out) : parseJSON(JSON.parse(text), out); }
    catch (err) { bad.push(`${f.name}: ${err.message}`); }
  }
  trips = buildTrips(out);
  const by = {};
  for (const t of trips) { const y = by[t.d.slice(0,4)] ||= [0, 0]; y[0]++; y[1] += t.km; }
  $('years').innerHTML = '<tr><th>Year</th><th>Journeys</th><th>km</th></tr>' +
    Object.keys(by).sort().map(y => `<tr><td>${+y}</td><td>${by[y][0]}</td><td>${fmt(by[y][1])}</td></tr>`).join('');
  const ys = Object.keys(by).sort();
  $('from').value = ys[0] || ''; $('to').value = ys.at(-1) || '';
  update();
  say(bad.length ? 'Could not read ' + bad.join('; ') : trips.length ? 'Ready.' : 'No dated journeys found. Check that this is a Timeline export.');
};

function selected() {
  const m = $('mode').value;
  return trips.filter(t => { const y = +t.d.slice(0,4);
    return m === 'all' || (m === '2026' ? y === 2026 : y >= +$('from').value && y <= +($('to').value || $('from').value)); });
}
function update() {
  const s = selected();
  $('stats').textContent = `Selected: ${s.length} journeys, ${fmt(s.reduce((a,t) => a+t.km, 0))} km, ${s.filter(t => t.unknown).length} without a recorded route.`;
}
['mode','from','to'].forEach(i => $(i).onchange = update);

// Web Mercator in 0..1, with longitude unwrapped so the dot never jumps at the date line
const mx = lng => (lng + 180) / 360;
const my = lat => .5 - Math.log(Math.tan(Math.PI/4 + rad(lat)/2)) / (2*Math.PI);
const inv = (x, y) => [x*360 - 180, Math.atan(Math.sinh(Math.PI*(1 - 2*y))) * 180/Math.PI];

function plan(list, frames, fps) {
  let prevLng = null;
  const unwrap = c => { let x = c[0]; if (prevLng !== null) x += 360 * Math.round((prevLng - x) / 360); prevLng = x; return [x, c[1]]; };
  const seen = {}, legs = [];
  let total = 0;
  list.forEach((t, i) => {
    const path = t.path.map(unwrap), prev = legs.at(-1)?.path.at(-1);
    if (prev && km(prev, path[0]) > 0.05) legs.push({gap: true, path: [prev, path[0]], w: Math.min(1.2, .2 + km(prev, path[0])/500), km: 0, i: i-1});
    const key = [t.path[0], t.path.at(-1)].map(c => c.map(v => v.toFixed(2))).sort().join();
    seen[key] = (seen[key] || 0) + 1;
    legs.push({path, gap: t.unknown, t, i, km: t.km, w: Math.min(12, Math.max(1, Math.sqrt(t.km))) * (seen[key] > 1 ? .4 : 1)});
  });
  const cine = $('camera').value === 'cinematic';
  if (cine) { // brief pause on arrival at the ends of the longest journeys (at most 12)
    const min = Math.max(50, list.map(t => t.km).sort((a, b) => b-a)[11] || 0);
    for (let j = legs.length-1; j >= 0; j--) { const l = legs[j];
      if (l.t && l.km >= min) legs.splice(j+1, 0, {hold: true, gap: true, path: [l.path.at(-1), l.path.at(-1)], w: 1.5, km: 0, i: l.i}); }
  }
  const travel = frames - Math.round(fps*5), pos = [];
  for (const l of legs) {
    l.start = total; total += l.w; l.base = 0;
    l.m = l.path.map(c => [mx(c[0]), my(c[1])]);
    l.cum = [0];
    for (let k = 1; k < l.m.length; k++) l.cum.push(l.cum[k-1] + Math.hypot(l.m[k][0]-l.m[k-1][0], l.m[k][1]-l.m[k-1][1]));
  }
  let sum = 0; for (const l of legs) { l.base = sum; sum += l.km; }

  let n = 0;
  for (let f = 0; f < travel; f++) {
    const u = f / (travel-1) * total;
    while (n < legs.length-1 && u >= legs[n].start + legs[n].w) n++;
    const l = legs[n], q = Math.min(1, (u - l.start) / l.w), d = q * l.cum.at(-1);
    let k = 1; while (k < l.cum.length-1 && l.cum[k] < d) k++;
    const r = (d - l.cum[k-1]) / (l.cum[k] - l.cum[k-1] || 1);
    const x = l.m[k-1][0] + (l.m[k][0]-l.m[k-1][0])*r, y = l.m[k-1][1] + (l.m[k][1]-l.m[k-1][1])*r;
    pos.push({x, y, n, k, km: l.base + l.km*q, arc: l.km > 300 ? Math.sin(Math.PI*q) : 0, near: l.hold ? 1 : 0});
  }
  // Centred moving averages: the camera anticipates, so it never lags or cuts
  const smooth = (a, w) => { const s = [0]; a.forEach(v => s.push(s.at(-1)+v));
    return a.map((_, i) => { const lo = Math.max(0, i-w), hi = Math.min(a.length, i+w+1); return (s[hi]-s[lo])/(hi-lo); }); };
  const w = Math.round(fps*.5);
  const cx = smooth(smooth(pos.map(p => p.x), w), w), cy = smooth(smooth(pos.map(p => p.y), w), w);
  const step = Math.max(1, Math.round(fps/10));
  const zoom = smooth(smooth(pos.map((p, i) => {
    let spread = 2e-5;
    for (let j = Math.max(0, i-fps*1.5|0); j < Math.min(pos.length, i+fps*1.5|0); j += step)
      spread = Math.max(spread, Math.hypot(pos[j].x-cx[i], pos[j].y-cy[i]));
    return Math.min(13, Math.max(1.5, Math.log2(380 / (512*spread))));
  }), w*2), w);
  const arc = smooth(pos.map(p => p.arc), w), near = smooth(pos.map(p => p.near), w);
  // Heading: smoothed travel direction, turning at most 30 degrees per second
  const la = fps*2|0, at = (a, i) => a[Math.max(0, Math.min(a.length-1, i))];
  let bearing = 0;
  const cam = pos.map((_, i) => {
    const dx = at(cx, i+la) - at(cx, i-w), dy = at(cy, i+la) - at(cy, i-w);
    if (cine && Math.hypot(dx, dy) > 1e-6) {
      const turn = ((Math.atan2(dx, -dy)*180/Math.PI - bearing) % 360 + 540) % 360 - 180;
      bearing += Math.max(-30/fps, Math.min(30/fps, turn * 1.5/fps));
    }
    return cine
      ? {center: inv(cx[i], cy[i]), zoom: Math.max(1.5, zoom[i] - 1.3*arc[i] + .5*near[i]*(1-arc[i])), pitch: 55 - 30*arc[i], bearing}
      : {center: inv(cx[i], cy[i]), zoom: zoom[i], pitch: 45, bearing: 8*Math.sin(i/fps/6)};
  });
  return {legs, pos, cam, total: sum, frames, travel};
}

const line = (path, c) => ({type: 'Feature', properties: {c}, geometry: {type: 'LineString', coordinates: path}});
const fc = features => ({type: 'FeatureCollection', features});

function makeMap(list, scale) {
  map?.remove();
  const style0 = $('style').value, sat = style0 !== 'night';
  const eox = y => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless${y}_3857/default/g/{z}/{y}/{x}.jpg`;
  const own = style0 === 'custom', url = own ? $('tileUrl').value.trim() : eox(style0 === 'satellite2024' ? '-2024' : '');
  if (own && !(url.includes('{z}') && $('tileCredit').value.trim())) throw Error('Enter your tile URL and its required credit.');
  const sources = {omt: {type: 'vector', url: 'https://tiles.openfreemap.org/planet'}};
  const layers = [{id: 'bg', type: 'background', paint: {'background-color': '#061320'}}];
  if (sat) {
    sources.sat = {type: 'raster', tileSize: 256, maxzoom: own ? 18 : 14, tiles: [url]};
    layers.push({id: 'sat', type: 'raster', source: 'sat', paint: {'raster-saturation': -.15, 'raster-contrast': .15, 'raster-brightness-max': .85, 'raster-fade-duration': 0}});
  } else {
    layers.push({id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: {'fill-color': '#12395a'}},
      {id: 'roads', type: 'line', source: 'omt', 'source-layer': 'transportation', paint: {'line-color': '#2b4a63'}});
  }
  for (const id of ['done','live']) {
    sources[id] = {type: 'geojson', data: fc([])};
    for (const [s, width, blur, opacity] of [['glow', 18, 12, .65], ['core', 4, 0, 1]])
      layers.push({id: id+s, type: 'line', source: id, layout: {'line-cap': 'round', 'line-join': 'round'},
        paint: {'line-color': ['get','c'], 'line-width': width, 'line-blur': blur, 'line-opacity': opacity}});
  }
  layers.push({id: 'names', type: 'symbol', source: 'omt', 'source-layer': 'place',
    filter: ['in', ['get','class'], ['literal', ['country','state','city','town']]],
    layout: {'text-field': ['coalesce', ['get','name:latin'], ['get','name']], 'text-font': ['Noto Sans Regular'], 'text-size': 26},
    paint: {'text-color': '#fff', 'text-halo-color': '#000a', 'text-halo-width': 2}});
  const style = {version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', sources, layers};
  if ($('terrain').checked) {
    sources.dem = {type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 12, tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png']};
    style.terrain = {source: 'dem', exaggeration: 1.3};
  }
  map = new maplibregl.Map({container: 'map', style, center: list[0].path[0], zoom: 5, pitch: 45,
    pixelRatio: scale, preserveDrawingBuffer: true, interactive: false, fadeDuration: 0, attributionControl: false});
  map.on('error', e => say('Map problem (check your internet connection): ' + e.error?.message));
  return new Promise(res => map.once('load', res));
}

function placeName(c) {
  let best = '', d = 40;
  for (const f of map.querySourceFeatures('omt', {sourceLayer: 'place'})) {
    if (!['city','town'].includes(f.properties.class)) continue;
    const x = km(c, f.geometry.coordinates);
    if (x < d) { d = x; best = f.properties['name:latin'] || f.properties.name; }
  }
  return best;
}

// Only drives with real intermediate points are matched; anything doubtful keeps the recorded path
async function snapTrip(t) {
  if (t.snapped !== undefined) return t.snapped || t;
  if (t.unknown || t.path.length < 5 || !/PASSENGER|DRIVING|VEHICLE|MOTORCYCL|BUS|TAXI/i.test(t.type || '')) return t;
  const path = [];
  for (let i = 0; i < t.path.length-1; i += 89) {
    const part = t.path.slice(i, i+90);
    const url = `${cfg.osrmUrl || 'http://localhost:5000'}/match/v1/driving/${part.map(c => c.join(',')).join(';')}?overview=full&geometries=geojson&gaps=ignore&radiuses=${part.map(() => 30).join(';')}`;
    let r;
    try { r = await (await fetch(url)).json(); } catch { throw Error('OSRM is not reachable. Start it, or untick road snapping.'); }
    const m = r.matchings;
    if (r.code !== 'Ok' || m.length !== 1 || m[0].confidence < .5 || r.tracepoints.filter(p => !p).length > part.length*.1) return t.snapped = false, t;
    path.push(...m[0].geometry.coordinates);
  }
  return t.snapped = {...t, path, snapped: true};
}

async function run(record) {
  let list = selected();
  if (busy || !list.length) return say(busy ? 'Already running.' : 'No journeys in this period.');
  busy = true; stopped = false;
  let encoder, lock;
  try {
    if ($('snap').checked) {
      const snapped = [];
      for (const t of list) { if (stopped) break; snapped.push(await snapTrip(t)); say(`Matching roads ${snapped.length} of ${list.length}`); }
      if (stopped) return say('Stopped.');
      list = snapped;
    }
    const fps = +$('fps').value, W = +$('width').value, H = W*16/9, seconds = Math.max(10, +$('duration').value);
    const P = plan(list, Math.round(seconds*fps), fps);
    say('Loading map…');
    await makeMap(list, W/1080);
    const hud = $('hud'); hud.width = W; hud.height = H;
    const g = hud.getContext('2d'), out = document.createElement('canvas'); out.width = W; out.height = H;
    const o = out.getContext('2d');
    let muxer, failure;
    if (record) {
      if (!window.VideoEncoder) throw Error('MP4 export needs a current Chrome or Edge.');
      const base = {width: W, height: H, bitrate: cfg.bitrateMbps*1e6, framerate: fps};
      let conf;
      for (const codec of ['avc1.64002A','avc1.4D002A','avc1.42002A'])
        if ((await VideoEncoder.isConfigSupported({...base, codec})).supported) { conf = {...base, codec}; break; }
      if (!conf) throw Error('No H.264 encoder here. Try 720p, 30 fps, or Google Chrome.');
      muxer = new Mp4Muxer.Muxer({target: new Mp4Muxer.ArrayBufferTarget(), video: {codec: 'avc', width: W, height: H}, fastStart: 'in-memory'});
      encoder = new VideoEncoder({output: (c, m) => muxer.addVideoChunk(c, m), error: e => failure = e});
      encoder.configure(conf);
      lock = await navigator.wakeLock?.request('screen').catch(() => null);
    }
    let drawn = -1, done = [], shownName = '', endCam, t0 = performance.now();
    for (let f = 0; f < P.frames && !stopped; f++) {
      if (!record) f = Math.min(P.frames-1, Math.floor((performance.now()-t0)/1000*fps));
      const p = P.pos[Math.min(f, P.travel-1)], leg = P.legs[p.n], end = Math.max(0, f - P.travel + 1);
      const count = end ? P.legs.length : p.n;
      if (count !== drawn) {
        done = P.legs.slice(0, count).filter(l => !l.gap).map(l => line(l.path, COLORS[l.i % 6]));
        map.getSource('done').setData(fc(done)); drawn = count;
      }
      const here = inv(p.x, p.y);
      map.getSource('live').setData(fc(!end && !leg.gap ? [line([...leg.path.slice(0, p.k), here], COLORS[leg.i % 6])] : []));
      if (!end) map.jumpTo(P.cam[f]);
      else {
        if (!endCam) {
          const b = new maplibregl.LngLatBounds();
          P.legs.forEach(l => l.path.forEach(c => b.extend(c)));
          const a = {center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch()};
          const z = map.cameraForBounds(b, {padding: {top: 300, bottom: 500, left: 90, right: 90}, maxZoom: 11});
          endCam = {a, z: z || a};
        }
        let q = Math.min(1, end/(fps*3)); q = q*q*(3-2*q);
        const {a, z} = endCam, mix = (i, j) => i + (j-i)*q;
        map.jumpTo({center: [mix(a.center.lng, z.center.lng), mix(a.center.lat, z.center.lat)], zoom: mix(a.zoom, z.zoom), pitch: a.pitch*(1-q), bearing: a.bearing*(1-q)});
      }
      if (record) await new Promise(res => { const timer = setTimeout(res, 8000); map.once('idle', () => { clearTimeout(timer); res(); }); map.triggerRepaint(); });
      else await new Promise(requestAnimationFrame);

      g.setTransform(W/1080, 0, 0, W/1080, 0, 0); g.clearRect(0, 0, 1080, 1920);
      for (const [y0, y1] of [[0, 420], [1920, 1300]]) {
        const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, '#020a14e6'); gr.addColorStop(1, '#020a1400');
        g.fillStyle = gr; g.fillRect(0, Math.min(y0, y1), 1080, Math.abs(y1-y0));
      }
      const text = (s, y, size, color = '#fff', font = 'Georgia, serif') => {
        g.font = `${size}px ${font}`; g.textAlign = 'center'; g.fillStyle = color; g.shadowColor = '#000'; g.shadowBlur = 16;
        g.fillText(s, 540, y, 980); g.shadowBlur = 0;
      };
      // The dot stays on screen for every frame; hollow while crossing an unrecorded gap
      const at = map.project(here), hollow = leg.gap && !leg.hold && !end;
      g.beginPath(); g.arc(at.x, at.y, 13 + 2*Math.sin(f/fps*5), 0, 7);
      g.shadowColor = '#fff'; g.shadowBlur = 40; g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 5;
      hollow ? g.stroke() : g.fill(); g.shadowBlur = 0;
      const trip = list[leg.i];
      const date = new Date(trip.d + 'T12:00:00Z').toLocaleDateString('en-GB', {month: 'long', year: 'numeric', day: 'numeric', timeZone: 'UTC'});
      if (f % Math.ceil(fps/2) === 0) shownName = ((!leg.gap || leg.hold) && trip.to) || placeName(here) || shownName;
      text($('title').value, 130, 64);
      if (!end) { text(date, 205, 38, '#cfe3ee'); text(shownName, 1590, 52); }
      else {
        const years = [...new Set([list[0].d.slice(0,4), list.at(-1).d.slice(0,4)])].join(' to ');
        text(years, 205, 38, '#cfe3ee'); text(`${list.length} journeys`, 1590, 52);
      }
      text(`${fmt(end ? P.total : p.km)} km`, 1730, 130, '#ffd166');
      const s0 = $('style').value;
      const credit = s0 === 'custom' ? $('tileCredit').value : s0 === 'night' ? '' : `Sentinel-2 cloudless - s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data ${s0 === 'satellite' ? '2016 & 2017' : '2024'})${s0 === 'satellite' ? '' : ', CC BY-NC-SA 4.0'}`;
      text(credit, 1850, 19, '#ffffffcc', 'sans-serif');
      text('© OpenMapTiles © OpenStreetMap' + ($('snap').checked && list.some(t => t.snapped) ? ' | Some roads are estimated' : ''), 1880, 19, '#ffffffcc', 'sans-serif');
      const fade = Math.max(1 - f/(fps*.7), (f - (P.frames - fps*.7))/(fps*.7), 0);
      g.fillStyle = `rgba(2,8,16,${Math.min(1, fade)})`; g.fillRect(0, 0, 1080, 1920);

      if (record) {
        o.filter = 'contrast(1.05) saturate(1.08)'; o.drawImage(map.getCanvas(), 0, 0, W, H);
        o.filter = 'none'; o.drawImage(hud, 0, 0);
        const frame = new VideoFrame(out, {timestamp: Math.round(f*1e6/fps), duration: Math.round(1e6/fps)});
        encoder.encode(frame, {keyFrame: f % (fps*2) === 0}); frame.close();
        while (encoder.encodeQueueSize > 4 && !failure) await new Promise(r => setTimeout(r, 5));
        if (failure) throw failure;
        say(`Rendering frame ${f+1} of ${P.frames}, about ${Math.ceil((performance.now()-t0)/(f+1)*(P.frames-f-1)/60000)} min left. Keep this tab visible.`);
      }
      $('bar').value = (f+1)/P.frames;
      if (!record && f === P.frames-1) break;
    }
    if (record && !stopped) {
      await encoder.flush(); muxer.finalize();
      const name = `travel-${$('mode').value}-${Date.now()}.mp4`;
      await save(name, new Blob([muxer.target.buffer], {type: 'video/mp4'}));
    } else say(stopped ? 'Stopped.' : 'Preview finished.');
  } catch (e) { say('Failed: ' + e.message); console.error(e); }
  finally { if (encoder && encoder.state !== 'closed') encoder.close(); lock?.release(); busy = false; }
}

async function save(name, blob) {
  const r = await fetch('/save/' + name, {method: 'POST', body: blob}).catch(() => null);
  if (r?.ok) return say(`Saved to output/${name}`);
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  say(`Downloaded ${name}`);
}
$('preview').onclick = () => run(false);
$('render').onclick = () => run(true);
$('stop').onclick = () => stopped = true;
$('export').onclick = () => trips.length ? save('processed-trips.json', new Blob([JSON.stringify({processedTrips: trips})])) : say('Import a file first.');
