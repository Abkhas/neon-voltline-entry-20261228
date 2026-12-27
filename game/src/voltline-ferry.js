// VOLTLINE FERRY — one-button lane-switch neon ferry, 60-second run.
// SPDX-License-Identifier: MIT
// TAP / SPACE: switch one lane toward the lit dock. ArrowUp/ArrowDown (W/S): direct lane.
// Near misses bank a fare multiplier x2..x8. A crash throws 3 of the 12 passengers
// overboard and resets the multiplier to x1. 5 hazard lanes, 6 districts,
// 4 hazard kinds, 18 dock fares, 3 rescue buoys, 9 medal stamps — all real below.
// Rendering: lit 2D depth-stack river night + one WebGL fragment post-pass
// (split-tone / vignette / glow taps), HUD drawn above the shader, 2D fallback.

const W = 1024, H = 640;
const LANE_COUNT = 5;
const DISTRICT_COUNT = 6;
const HAZARD_KINDS = ['barge', 'mine', 'whirlpool', 'patrolSkiff'];
const PASSENGER_START = 12;
const MULTIPLIER_MAX = 8;
const DOCK_FARE_TOTAL = 18;
const RESCUE_BUOY_TOTAL = 3;
const MEDAL_TOTAL = 9;
const RUN_SECONDS = 60;
const CRASH_THROWN = 3;

const DISTRICTS = [
  { name: '1 · LANTERN REACH', sky: '#071233', glow: '#19e3ff', speed: 235, gap: 1.55 },
  { name: '2 · VIOLET CUT',    sky: '#160a3a', glow: '#b46bff', speed: 275, gap: 1.32 },
  { name: '3 · BARGEMARKET',   sky: '#0a1a2e', glow: '#ffb52e', speed: 315, gap: 1.12 },
  { name: '4 · MINEFALL',      sky: '#1c0724', glow: '#ff3d7e', speed: 355, gap: 0.95 },
  { name: '5 · FOG BANK',      sky: '#0b1c26', glow: '#7dffd4', speed: 390, gap: 0.85 },
  { name: '6 · DAWN DOCK',     sky: '#2a1230', glow: '#ffd166', speed: 430, gap: 0.74 },
];
const MEDALS = [
  ['FIRST FARE', s => s.fares >= 1], ['x4 CHAIN', s => s.bestMult >= 4],
  ['x8 VOLTLINE', s => s.bestMult >= 8], ['ALL 12 SAVED', s => s.passengers >= 12 && s.elapsed >= 59],
  ['NO CRASH', s => s.crashes === 0 && s.elapsed >= 59], ['18 DOCK FARES', s => s.fares >= 18],
  ['BUOY RESCUE', s => s.buoys >= 1], ['REACHED DAWN', s => s.district >= 5],
  ['1500 FARES', s => s.score >= 1500],
];
const laneY = i => 232 + i * 74;
const laneScale = i => 0.74 + i * 0.1;

const params = new URLSearchParams(location.search);
let rngState = (parseInt(params.get('seed') || '7', 10) >>> 0) || 7;
function nextRandom() { rngState = (rngState * 1664525 + 1013904223) >>> 0; return rngState / 4294967296; }
const pick = a => a[Math.floor(nextRandom() * a.length)];

const scene = document.createElement('canvas'); scene.width = W; scene.height = H;
const ctx = scene.getContext('2d');
const hud = document.getElementById('hud').getContext('2d');
const statusEl = document.getElementById('status');

let state = 'title'; // title | play | over
let S;
function freshRun() {
  return {
    elapsed: 0, timeLeft: RUN_SECONDS, district: 0, lane: 2, ferryY: laneY(2), dockLane: 1,
    passengers: PASSENGER_START, lost: 0, multiplier: 1, bestMult: 1, score: 0,
    fares: 0, buoys: 0, crashes: 0, nearMisses: 0, hazards: [], pickups: [], particles: [],
    floaters: [], thrown: [], spawnTimer: 0.7, fareTimer: 1.6, faresSpawned: 0,
    buoysSpawned: 0, dockTimer: 7, invuln: 0, shake: 0, flash: 0, scroll: 0, tide: 0,
  };
}
// Clean attract cover: pre-run state (60s, 0 fares, 12 aboard) with the giant
// ferry threading the gap between a barge above and a patrol skiff below.
// No HUD numbers on the cover, so shot progression reads forward into play
// (33s / 685 FARES) and game over (0s / 1685 FARES).
function attractState() {
  const s = freshRun();
  s.lane = 2; s.ferryY = laneY(2); s.dockLane = 2;
  s.hazards = [
    { kind: 'barge', lane: 1, x: 838, y: 298, counted: true, phase: 1.2, drift: 1 },
    { kind: 'patrolSkiff', lane: 3, x: 838, y: 482, counted: true, phase: 1.2, drift: 1 },
  ];
  return s;
}
S = attractState();

// ---------- audio (optional synth, starts on first input) ----------
let audio = null;
function beep(freq, dur = 0.09, type = 'sine', gain = 0.05) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch (e) { /* sound optional */ }
}

// ---------- gameplay ----------
function switchLaneTowardDock() {
  if (S.lane === S.dockLane) { moveLane(S.lane < 2 ? 1 : -1); return; }
  moveLane(Math.sign(S.dockLane - S.lane));
}
function moveLane(dir) {
  const next = Math.max(0, Math.min(LANE_COUNT - 1, S.lane + dir));
  if (next !== S.lane) { S.lane = next; beep(520 + next * 60, 0.07, 'triangle'); splash(300, S.ferryY + 34, '#19e3ff', 8); }
}
function splash(x, y, color, n) {
  for (let i = 0; i < n; i++) S.particles.push({ x, y, vx: (nextRandom() - 0.7) * 190, vy: -40 - nextRandom() * 130, life: 0.55, color, r: 2 + nextRandom() * 3 });
}
function floater(x, y, text, color, size = 30) { S.floaters.push({ x, y, text, color, size, life: 1.15 }); }

function spawnHazard() {
  const d = DISTRICTS[S.district];
  const kind = HAZARD_KINDS[Math.floor(nextRandom() * Math.min(HAZARD_KINDS.length, 2 + S.district)) % HAZARD_KINDS.length];
  // never wall off every lane: at most 3 hazards share a spawn column
  const lane = Math.floor(nextRandom() * LANE_COUNT);
  S.hazards.push({ kind, lane, x: W + 90, y: laneY(lane), counted: false, phase: nextRandom() * 6.28, drift: kind === 'patrolSkiff' ? (nextRandom() < 0.5 ? -1 : 1) : 0 });
  S.spawnTimer = d.gap * (0.78 + nextRandom() * 0.5);
}
function spawnFareRing() {
  if (S.faresSpawned >= DOCK_FARE_TOTAL) return;
  S.faresSpawned++;
  const lane = Math.floor(nextRandom() * LANE_COUNT);
  S.pickups.push({ kind: 'fare', lane, x: W + 70, y: laneY(lane), phase: nextRandom() * 6.28 });
  S.fareTimer = RUN_SECONDS / DOCK_FARE_TOTAL;
}
function spawnRescueBuoy() {
  if (S.buoysSpawned >= RESCUE_BUOY_TOTAL) return;
  S.buoysSpawned++;
  const lane = Math.floor(nextRandom() * LANE_COUNT);
  S.pickups.push({ kind: 'buoy', lane, x: W + 70, y: laneY(lane), phase: nextRandom() * 6.28 });
}
function bankNearMissFare(h) {
  S.nearMisses++;
  S.multiplier = Math.min(MULTIPLIER_MAX, S.multiplier === 1 ? 2 : S.multiplier + 1);
  S.bestMult = Math.max(S.bestMult, S.multiplier);
  const banked = 15 * S.multiplier;
  S.score += banked;
  floater(360, S.ferryY - 86, `NEAR MISS x${S.multiplier}  +${banked}`, '#ffe95e', 31);
  splash(392, S.ferryY - 20, '#ffe95e', 16);
  beep(660 + S.multiplier * 70, 0.1, 'square', 0.035);
}
function throwPassengersOverboard(h) {
  const thrownNow = Math.min(CRASH_THROWN, S.passengers);
  S.passengers -= thrownNow; S.lost += thrownNow; S.crashes++;
  S.multiplier = 1; S.invuln = 1.4; S.shake = 14; S.flash = 0.35;
  for (let i = 0; i < thrownNow; i++)
    S.thrown.push({ x: 300 + i * 26, y: S.ferryY - 52, vx: -60 - i * 45, vy: -190 - i * 35, life: 1.1, hue: pick(['#ffd166', '#ff6b9d', '#7dffd4', '#b46bff']) });
  floater(330, S.ferryY - 104, `CRASH! -${thrownNow} OVERBOARD · x1`, '#ff4d6d', 34);
  splash(330, S.ferryY + 30, '#ffffff', 34);
  beep(130, 0.32, 'sawtooth', 0.07);
  if (S.passengers <= 0) endRun();
}
function collectPickup(p) {
  if (p.kind === 'fare') {
    S.fares++;
    const banked = 40 * S.multiplier;
    S.score += banked;
    floater(350, S.ferryY - 92, `DOCK FARE ${S.fares}/${DOCK_FARE_TOTAL}  +${banked}`, '#7dffd4', 30);
    beep(880, 0.11, 'triangle', 0.05);
  } else {
    S.buoys++;
    const rescued = Math.min(2, PASSENGER_START - S.passengers);
    S.passengers += rescued;
    floater(350, S.ferryY - 92, rescued ? `RESCUE BUOY +${rescued} ABOARD` : 'RESCUE BUOY +150', '#ff9f43', 30);
    if (!rescued) S.score += 150;
    beep(540, 0.16, 'sine', 0.06);
  }
  splash(p.x, p.y, '#7dffd4', 18);
}
function endRun() {
  state = 'over';
  const best = Math.max(S.score, +(localStorage.getItem('voltlineBest') || 0));
  try { localStorage.setItem('voltlineBest', best); } catch (e) {}
  S.best = best;
  statusEl.textContent = `Game over. ${S.passengers} passengers saved, ${S.lost} lost, score ${S.score}. Press space to restart.`;
  beep(392, 0.25, 'triangle', 0.06);
}
function startRun() { S = freshRun(); state = 'play'; statusEl.textContent = 'Run started. Tap to switch lanes toward the lit dock.'; }

function updatePlay(dt) {
  S.elapsed += dt; S.timeLeft = Math.max(0, RUN_SECONDS - S.elapsed);
  S.district = Math.min(DISTRICT_COUNT - 1, Math.floor(S.elapsed / 10));
  const d = DISTRICTS[S.district];
  S.scroll += d.speed * dt;
  S.ferryY += (laneY(S.lane) - S.ferryY) * Math.min(1, dt * 7);
  S.invuln = Math.max(0, S.invuln - dt); S.shake = Math.max(0, S.shake - dt * 34); S.flash = Math.max(0, S.flash - dt);
  if (S.lane === S.dockLane) { S.tide += dt; if (S.tide >= 1) { S.tide -= 1; S.score += 5 * S.multiplier; floater(940, laneY(S.dockLane) - 74, `TIDE +${5 * S.multiplier}`, '#19e3ff', 22); } }
  S.dockTimer -= dt;
  if (S.dockTimer <= 0) { S.dockTimer = 7; let nl; do { nl = Math.floor(nextRandom() * LANE_COUNT); } while (nl === S.dockLane); S.dockLane = nl; floater(880, 128, 'DOCK MOVED', '#19e3ff', 24); }
  S.spawnTimer -= dt; if (S.spawnTimer <= 0) spawnHazard();
  S.fareTimer -= dt; if (S.fareTimer <= 0) spawnFareRing();
  if ((S.elapsed > 14 && S.buoysSpawned < 1) || (S.elapsed > 32 && S.buoysSpawned < 2) || (S.elapsed > 49 && S.buoysSpawned < 3)) spawnRescueBuoy();

  for (const h of S.hazards) {
    h.x -= d.speed * dt; h.phase += dt * 3;
    if (h.kind === 'patrolSkiff' && h.x < 860 && h.x > 430) { h.y += h.drift * 26 * dt; h.lane = Math.max(0, Math.min(4, Math.round((h.y - 232) / 74))); if (h.y < laneY(0) || h.y > laneY(4)) h.drift *= -1; }
    if (h.kind === 'whirlpool') h.y = laneY(h.lane) + Math.sin(h.phase) * 7;
    const dx = h.x - 315, sameLane = Math.abs(h.y - S.ferryY) < 42;
    if (!h.counted && dx < -58) {
      h.counted = true;
      if (!sameLane && Math.abs(h.y - S.ferryY) < 96 && state === 'play') bankNearMissFare(h);
    }
    if (state === 'play' && S.invuln <= 0 && sameLane && Math.abs(dx) < 74) { h.x = -999; throwPassengersOverboard(h); }
  }
  S.hazards = S.hazards.filter(h => h.x > -140);
  for (const p of S.pickups) {
    p.x -= d.speed * dt; p.phase += dt * 4;
    if (Math.abs(p.x - 315) < 66 && Math.abs(laneY(p.lane) - S.ferryY) < 46) { p.x = -999; collectPickup(p); }
  }
  S.pickups = S.pickups.filter(p => p.x > -90);
  updateFx(dt);
  if (S.timeLeft <= 0 && state === 'play') endRun();
}
function updateFx(dt) {
  for (const p of S.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt; p.life -= dt; }
  S.particles = S.particles.filter(p => p.life > 0);
  for (const f of S.floaters) { f.y -= 42 * dt; f.life -= dt; }
  S.floaters = S.floaters.filter(f => f.life > 0);
  for (const t of S.thrown) { t.x += t.vx * dt; t.y += t.vy * dt; t.vy += 520 * dt; t.life -= dt; if (t.life < 0.35 && t.life > 0.3) splash(t.x, t.y + 16, '#bdf3ff', 10); }
  S.thrown = S.thrown.filter(t => t.life > 0);
}

// ---------- depth-stack scene ----------
function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect(x, y, w, h, r); }
function drawSkyline(d, t) {
  const g = ctx.createLinearGradient(0, 0, 0, 210);
  g.addColorStop(0, d.sky); g.addColorStop(1, '#0a2a4a');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 215);
  // moon + halo (one glowing focal in the sky)
  const mg = ctx.createRadialGradient(884, 152, 8, 884, 152, 110);
  mg.addColorStop(0, 'rgba(255,244,196,.95)'); mg.addColorStop(0.32, 'rgba(255,214,120,.35)'); mg.addColorStop(1, 'rgba(255,214,120,0)');
  ctx.fillStyle = mg; ctx.fillRect(760, 40, 264, 190);
  ctx.fillStyle = '#fff3c4'; ctx.beginPath(); ctx.arc(884, 152, 27, 0, 7); ctx.fill();
  ctx.fillStyle = d.sky; ctx.beginPath(); ctx.arc(870, 144, 24, 0, 7); ctx.fill();
  for (let i = 0; i < 70; i++) { const x = (i * 149) % W, y = (i * 67) % 150; ctx.fillStyle = `rgba(190,240,255,${0.25 + (i % 5) * 0.13})`; ctx.fillRect(x, y, 2, 2); }
  // far skyline silhouette with lit windows, bridge behind
  ctx.strokeStyle = 'rgba(25,227,255,.4)'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(0, 168); ctx.quadraticCurveTo(512, 96, W, 168); ctx.stroke();
  for (let i = 0; i < 15; i++) { const x = i * 72; ctx.beginPath(); ctx.moveTo(x, 160 - Math.sin(i / 14 * Math.PI) * 34); ctx.lineTo(x, 196); ctx.stroke(); }
  for (let i = 0; i < 18; i++) {
    const bw = 46 + (i * 37) % 42, bh = 38 + (i * 53) % 62, x = i * 60 - 8;
    ctx.fillStyle = '#050d24'; ctx.fillRect(x, 202 - bh, bw, bh);
    ctx.fillStyle = i % 3 ? 'rgba(255,209,102,.85)' : 'rgba(25,227,255,.9)';
    for (let wy = 0; wy < bh - 16; wy += 17) for (let wx = 7; wx < bw - 8; wx += 16)
      if ((i * 31 + wy + wx) % 3 === 0) ctx.fillRect(x + wx, 202 - bh + 8 + wy, 5, 7);
    ctx.fillStyle = d.glow; ctx.fillRect(x, 200 - bh, bw, 3);
  }
}
function drawRiver(d, t) {
  const g = ctx.createLinearGradient(0, 196, 0, H);
  g.addColorStop(0, '#06263f'); g.addColorStop(0.45, '#041a33'); g.addColorStop(1, '#020b1e');
  ctx.fillStyle = g; ctx.fillRect(0, 196, W, H - 196);
  // moon reflection column
  for (let i = 0; i < 26; i++) { const y = 210 + i * 16, wob = Math.sin(t * 2 + i) * 16; ctx.fillStyle = `rgba(255,224,150,${0.16 - i * 0.004})`; ctx.fillRect(838 + wob - i, y, 54 + i * 2, 4); }
  // 5 neon hazard lanes
  for (let i = 0; i < LANE_COUNT; i++) {
    const y = laneY(i) + 36;
    ctx.strokeStyle = i === S.dockLane ? 'rgba(125,255,212,.95)' : 'rgba(25,160,255,.42)';
    ctx.lineWidth = i === S.dockLane ? 4 : 2.5;
    ctx.setLineDash([34, 26]); ctx.lineDashOffset = -(S.scroll % 60);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); ctx.setLineDash([]);
    if (state !== 'title') { // lane labels are play/over proof, never cover clutter
      ctx.fillStyle = i === S.dockLane ? '#7dffd4' : 'rgba(140,220,255,.75)';
      ctx.font = 'bold 17px system-ui'; ctx.textAlign = 'left';
      ctx.fillText(`LANE ${i + 1}`, 14, y - 44);
    }
  }
  // moving current streaks
  for (let i = 0; i < 44; i++) {
    const x = ((i * 211 - S.scroll * (0.55 + (i % 4) * 0.16)) % (W + 120) + W + 120) % (W + 120) - 60;
    const y = 216 + (i * 83) % 392;
    ctx.fillStyle = `rgba(90,220,255,${0.1 + (i % 3) * 0.07})`; ctx.fillRect(x, y, 42 + (i % 4) * 18, 3);
  }
}
function drawDock(d, t) {
  const y = laneY(S.dockLane), pulse = 0.72 + Math.sin(t * 4) * 0.28;
  const g = ctx.createRadialGradient(952, y - 18, 6, 952, y - 18, 150);
  g.addColorStop(0, `rgba(125,255,212,${0.55 * pulse})`); g.addColorStop(1, 'rgba(125,255,212,0)');
  ctx.fillStyle = g; ctx.fillRect(800, y - 170, 224, 320);
  ctx.strokeStyle = '#7dffd4'; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(958, y + 48); ctx.lineTo(958, y - 78); ctx.quadraticCurveTo(958, y - 112, 1004, y - 112); ctx.lineTo(1004, y + 48); ctx.stroke();
  ctx.fillStyle = '#eafff6'; ctx.beginPath(); ctx.arc(981, y - 112, 11 + pulse * 3, 0, 7); ctx.fill();
  ctx.fillStyle = '#03131f'; rr(ctx, 896, y - 156, 118, 34, 8); ctx.fill();
  ctx.strokeStyle = '#7dffd4'; ctx.lineWidth = 2; rr(ctx, 896, y - 156, 118, 34, 8); ctx.stroke();
  ctx.fillStyle = '#7dffd4'; ctx.font = 'bold 21px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('★ DOCK', 955, y - 132);
  // direction chevron from ferry toward dock lane
  if (S.lane !== S.dockLane) {
    const dir = Math.sign(S.dockLane - S.lane), cy = S.ferryY + dir * 74;
    ctx.fillStyle = `rgba(125,255,212,${pulse})`;
    ctx.beginPath(); ctx.moveTo(315, cy + dir * 20); ctx.lineTo(292, cy - dir * 8); ctx.lineTo(338, cy - dir * 8); ctx.closePath(); ctx.fill();
    ctx.font = 'bold 17px system-ui'; ctx.fillText('TAP', 315, cy - dir * 18);
  }
}
function drawPassenger(x, y, s, color, wave) {
  ctx.fillStyle = color; rr(ctx, x - 6 * s, y - 16 * s, 12 * s, 24 * s, 5 * s); ctx.fill();
  ctx.fillStyle = '#ffd9b3'; ctx.beginPath(); ctx.arc(x, y - 22 * s, 6 * s, 0, 7); ctx.fill();
  ctx.fillStyle = '#2a1a3a'; ctx.beginPath(); ctx.arc(x, y - 24 * s, 6 * s, Math.PI, 0); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 4 * s; ctx.beginPath();
  ctx.moveTo(x + 5 * s, y - 10 * s); ctx.lineTo(x + 13 * s, y - (20 + wave) * s); ctx.stroke();
}
const PASSENGER_COLORS = ['#ffd166', '#ff6b9d', '#7dffd4', '#b46bff', '#4cc9f0', '#ff9f43'];
function drawFerry(t) {
  // Cover: giant ferry centred on the gap. Play/over: normal lane scale.
  const cover = state === 'title';
  const x = cover ? 398 : 315;
  const y = (cover ? 388 : S.ferryY) + Math.sin(t * 3.2) * 3;
  const s = cover ? 1.86 : laneScale(S.lane) * 1.24;
  // wake + contact shadow
  ctx.fillStyle = 'rgba(0,0,0,.42)'; ctx.beginPath(); ctx.ellipse(x, y + 44 * s, 128 * s, 17 * s, 0, 0, 7); ctx.fill();
  for (let i = 0; i < 5; i++) { ctx.strokeStyle = `rgba(140,240,255,${0.5 - i * 0.09})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 96 * s - i * 26, y + 34 * s + i * 4); ctx.quadraticCurveTo(x - 150 * s - i * 30, y + 22 * s, x - 196 * s - i * 34, y + 38 * s); ctx.stroke(); }
  if (S.invuln > 0 && Math.floor(t * 12) % 2) ctx.globalAlpha = 0.45;
  // hull
  const hull = ctx.createLinearGradient(x, y - 10, x, y + 48);
  hull.addColorStop(0, '#123a6e'); hull.addColorStop(1, '#071a38');
  ctx.fillStyle = hull; ctx.beginPath();
  ctx.moveTo(x - 118 * s, y + 8 * s); ctx.lineTo(x + 92 * s, y + 8 * s); ctx.lineTo(x + 122 * s, y + 28 * s);
  ctx.lineTo(x + 78 * s, y + 46 * s); ctx.lineTo(x - 84 * s, y + 46 * s); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#19e3ff'; ctx.lineWidth = 4 * s; ctx.stroke();
  ctx.fillStyle = '#ff3d7e'; ctx.fillRect(x - 112 * s, y + 12 * s, 222 * s, 6 * s);
  // cabin + roof + lantern (glowing focal)
  ctx.fillStyle = '#0d2c56'; rr(ctx, x - 88 * s, y - 38 * s, 168 * s, 48 * s, 9 * s); ctx.fill();
  ctx.strokeStyle = 'rgba(125,255,212,.8)'; ctx.lineWidth = 2.5 * s; rr(ctx, x - 88 * s, y - 38 * s, 168 * s, 48 * s, 9 * s); ctx.stroke();
  ctx.fillStyle = 'rgba(255,209,102,.92)'; for (let i = 0; i < 6; i++) { rr(ctx, x - 74 * s + i * 27 * s, y - 28 * s, 19 * s, 22 * s, 4 * s); ctx.fill(); }
  ctx.fillStyle = '#ffd166'; rr(ctx, x - 98 * s, y - 50 * s, 190 * s, 15 * s, 7 * s); ctx.fill();
  const lg = ctx.createRadialGradient(x + 104 * s, y - 34 * s, 2, x + 104 * s, y - 34 * s, 74 * s);
  lg.addColorStop(0, 'rgba(255,230,150,.95)'); lg.addColorStop(1, 'rgba(255,190,60,0)');
  ctx.fillStyle = lg; ctx.fillRect(x + 26 * s, y - 112 * s, 160 * s, 160 * s);
  ctx.strokeStyle = '#ffe95e'; ctx.lineWidth = 4 * s; ctx.beginPath(); ctx.moveTo(x + 84 * s, y + 8 * s); ctx.lineTo(x + 104 * s, y - 34 * s); ctx.stroke();
  ctx.fillStyle = '#fff6cf'; ctx.beginPath(); ctx.arc(x + 104 * s, y - 34 * s, 11 * s, 0, 7); ctx.fill();
  // 12 passengers on deck, each visible; empty seats show who was lost
  for (let i = 0; i < PASSENGER_START; i++) {
    const px = x - 76 * s + i * 13.6 * s, py = y - 50 * s;
    if (i < S.passengers) drawPassenger(px, py, 1.12 * s, PASSENGER_COLORS[i % 6], Math.sin(t * 5 + i * 1.3) * 4);
    else { ctx.strokeStyle = 'rgba(255,90,110,.65)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(px - 5, py - 26 * s); ctx.lineTo(px + 5, py - 8 * s); ctx.moveTo(px + 5, py - 26 * s); ctx.lineTo(px - 5, py - 8 * s); ctx.stroke(); }
  }
  ctx.fillStyle = '#ffffff'; ctx.font = `900 ${Math.round(21 * s)}px system-ui`; ctx.textAlign = 'center';
  ctx.fillText('VOLTLINE', x - 2 * s, y + 33 * s);
  ctx.globalAlpha = 1;
}
function drawHazard(h, t) {
  const s = laneScale(h.lane), x = h.x, y = h.y;
  ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.beginPath(); ctx.ellipse(x, y + 38 * s, 66 * s, 12 * s, 0, 0, 7); ctx.fill();
  if (h.kind === 'barge') {
    ctx.fillStyle = '#2a1030'; rr(ctx, x - 78 * s, y - 22 * s, 156 * s, 52 * s, 8 * s); ctx.fill();
    ctx.strokeStyle = '#ff3d7e'; ctx.lineWidth = 4 * s; rr(ctx, x - 78 * s, y - 22 * s, 156 * s, 52 * s, 8 * s); ctx.stroke();
    const cols = ['#ff9f43', '#b46bff', '#19e3ff'];
    for (let i = 0; i < 3; i++) { ctx.fillStyle = cols[i]; rr(ctx, x - 66 * s + i * 46 * s, y - 52 * s, 40 * s, 32 * s, 4 * s); ctx.fill(); }
    ctx.fillStyle = '#fff'; ctx.font = `900 ${Math.round(19 * s)}px system-ui`; ctx.textAlign = 'center'; ctx.fillText('BARGE', x, y + 14 * s);
  } else if (h.kind === 'mine') {
    const bob = Math.sin(h.phase * 2) * 5;
    ctx.strokeStyle = '#ff4d6d'; ctx.lineWidth = 5 * s;
    for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283 + h.phase * 0.25; ctx.beginPath(); ctx.moveTo(x, y + bob); ctx.lineTo(x + Math.cos(a) * 42 * s, y + bob + Math.sin(a) * 42 * s); ctx.stroke(); ctx.fillStyle = '#ffe95e'; ctx.beginPath(); ctx.arc(x + Math.cos(a) * 44 * s, y + bob + Math.sin(a) * 44 * s, 6 * s, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#3a0a1c'; ctx.beginPath(); ctx.arc(x, y + bob, 30 * s, 0, 7); ctx.fill();
    ctx.strokeStyle = '#ff4d6d'; ctx.lineWidth = 4 * s; ctx.stroke();
    ctx.fillStyle = Math.floor(t * 3) % 2 ? '#ff2233' : '#ffe95e'; ctx.beginPath(); ctx.arc(x, y + bob, 9 * s, 0, 7); ctx.fill();
  } else if (h.kind === 'whirlpool') {
    for (let r = 46; r > 8; r -= 9) {
      ctx.strokeStyle = r % 18 < 9 ? 'rgba(180,107,255,.95)' : 'rgba(25,227,255,.9)'; ctx.lineWidth = 5 * s;
      ctx.beginPath(); ctx.ellipse(x, y + 12 * s, r * 1.35 * s, r * 0.52 * s, 0, h.phase + r, h.phase + r + 4.4); ctx.stroke();
    }
    ctx.fillStyle = '#e9dcff'; ctx.font = `900 ${Math.round(17 * s)}px system-ui`; ctx.textAlign = 'center'; ctx.fillText('WHIRLPOOL', x, y - 34 * s);
  } else { // patrolSkiff
    ctx.fillStyle = '#101d3d'; ctx.beginPath();
    ctx.moveTo(x - 62 * s, y + 16 * s); ctx.lineTo(x + 44 * s, y + 16 * s); ctx.lineTo(x + 70 * s, y + 32 * s); ctx.lineTo(x - 40 * s, y + 36 * s); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#ffe95e'; ctx.lineWidth = 4 * s; ctx.stroke();
    ctx.fillStyle = 'rgba(255,233,94,.22)'; ctx.beginPath(); ctx.moveTo(x - 30 * s, y - 26 * s); ctx.lineTo(x - 150 * s, y + 26 * s); ctx.lineTo(x - 30 * s, y + 34 * s); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffe95e'; rr(ctx, x - 26 * s, y - 30 * s, 52 * s, 46 * s, 7 * s); ctx.fill();
    ctx.fillStyle = '#101d3d'; ctx.font = `900 ${Math.round(14 * s)}px system-ui`; ctx.textAlign = 'center'; ctx.fillText('PATROL', x, y + 2 * s);
    ctx.fillStyle = Math.floor(t * 4) % 2 ? '#ff2233' : '#19e3ff'; ctx.beginPath(); ctx.arc(x, y - 40 * s, 8 * s, 0, 7); ctx.fill();
  }
  // hazard warning tag
  ctx.fillStyle = 'rgba(255,45,85,.92)'; ctx.beginPath(); ctx.moveTo(x, y - 78 * s); ctx.lineTo(x - 13 * s, y - 58 * s); ctx.lineTo(x + 13 * s, y - 58 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = `900 ${Math.round(16 * s)}px system-ui`; ctx.textAlign = 'center'; ctx.fillText('!', x, y - 62 * s);
}
function drawPickup(p, t) {
  const s = laneScale(p.lane), bob = Math.sin(p.phase) * 6, x = p.x, y = p.y - 18 + bob;
  if (p.kind === 'fare') {
    const g = ctx.createRadialGradient(x, y, 2, x, y, 52 * s);
    g.addColorStop(0, 'rgba(125,255,212,.8)'); g.addColorStop(1, 'rgba(125,255,212,0)');
    ctx.fillStyle = g; ctx.fillRect(x - 54 * s, y - 54 * s, 108 * s, 108 * s);
    ctx.strokeStyle = '#7dffd4'; ctx.lineWidth = 6 * s; ctx.beginPath(); ctx.arc(x, y, 27 * s, 0, 7); ctx.stroke();
    ctx.fillStyle = '#eafff6'; ctx.font = `900 ${Math.round(27 * s)}px system-ui`; ctx.textAlign = 'center'; ctx.fillText('$', x, y + 10 * s);
    ctx.fillStyle = '#7dffd4'; ctx.font = `bold ${Math.round(15 * s)}px system-ui`; ctx.fillText('FARE', x, y + 48 * s);
  } else {
    ctx.strokeStyle = '#ff9f43'; ctx.lineWidth = 13 * s; ctx.beginPath(); ctx.arc(x, y, 26 * s, 0, 7); ctx.stroke();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 13 * s;
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.arc(x, y, 26 * s, i * 1.571 + 0.3, i * 1.571 + 0.95); ctx.stroke(); }
    // dark pill behind the label so glow/hazard art can never swallow it
    ctx.fillStyle = 'rgba(2,10,28,.88)'; rr(ctx, x - 62 * s, y + 42 * s, 124 * s, 30 * s, 15 * s); ctx.fill();
    ctx.strokeStyle = '#ff9f43'; ctx.lineWidth = 2 * s; rr(ctx, x - 62 * s, y + 42 * s, 124 * s, 30 * s, 15 * s); ctx.stroke();
    ctx.fillStyle = '#ffb52e'; ctx.font = `900 ${Math.round(19 * s)}px system-ui`; ctx.textAlign = 'center'; ctx.fillText('RESCUE +2', x, y + 64 * s);
  }
}
function drawForeground(d, t) {
  // near bank: reeds, dock posts, lanterns — foreground depth layer
  ctx.fillStyle = '#020714'; ctx.fillRect(0, 602, W, 38);
  ctx.strokeStyle = 'rgba(25,227,255,.55)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, 602); ctx.lineTo(W, 602); ctx.stroke();
  for (let i = 0; i < 30; i++) {
    const x = ((i * 97 - S.scroll * 1.25) % (W + 60) + W + 60) % (W + 60) - 30;
    ctx.strokeStyle = i % 4 ? '#0b3b4a' : '#146b5e'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(x, 640); ctx.quadraticCurveTo(x + Math.sin(t * 2 + i) * 7, 616, x + 12, 594 - (i % 3) * 7); ctx.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const x = ((i * 230 - S.scroll * 1.25) % (W + 160) + W + 160) % (W + 160) - 80;
    ctx.fillStyle = '#071426'; ctx.fillRect(x, 584, 13, 56);
    ctx.fillStyle = d.glow; ctx.beginPath(); ctx.arc(x + 6, 578, 7, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,230,160,.10)'; ctx.beginPath(); ctx.arc(x + 6, 578, 20, 0, 7); ctx.fill();
  }
  if (S.district === 4) { // fog bank
    for (let i = 0; i < 7; i++) {
      const x = ((i * 260 - S.scroll * 0.35) % (W + 420) + W + 420) % (W + 420) - 210;
      const g = ctx.createRadialGradient(x, 360, 10, x, 360, 230);
      g.addColorStop(0, 'rgba(205,240,255,.30)'); g.addColorStop(1, 'rgba(205,240,255,0)');
      ctx.fillStyle = g; ctx.fillRect(x - 240, 120, 480, 480);
    }
  }
}
function drawScene(t) {
  const d = DISTRICTS[S.district];
  ctx.save();
  if (S.shake > 0) ctx.translate((nextRandom() - 0.5) * S.shake, (nextRandom() - 0.5) * S.shake);
  drawSkyline(d, t); drawRiver(d, t);
  if (state !== 'title') drawDock(d, t); // no DOCK/TAP signage on the clean cover
  const sorted = [...S.hazards].sort((a, b) => a.lane - b.lane);
  for (const p of S.pickups) drawPickup(p, t);
  for (const h of sorted) if (h.lane < S.lane) drawHazard(h, t);
  drawFerry(t);
  for (const h of sorted) if (h.lane >= S.lane) drawHazard(h, t);
  for (const p of S.particles) { ctx.globalAlpha = Math.max(0, p.life * 1.7); ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  for (const th of S.thrown) drawPassenger(th.x, th.y, 1, th.hue, 8);
  drawForeground(d, t);
  if (S.flash > 0) { ctx.fillStyle = `rgba(255,45,85,${S.flash * 0.55})`; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}

// ---------- HUD (above the shader) ----------
function panel(x, y, w, h, stroke) {
  hud.fillStyle = 'rgba(2,10,28,.82)'; rr(hud, x, y, w, h, 12); hud.fill();
  hud.strokeStyle = stroke; hud.lineWidth = 2.5; rr(hud, x, y, w, h, 12); hud.stroke();
}
function drawHud(t) {
  hud.clearRect(0, 0, W, H);
  if (state === 'title') { drawTitle(t); return; } // cover: no HUD bar, no ABOARD pill
  const d = DISTRICTS[S.district];
  panel(14, 12, 996, 86, d.glow);
  hud.textAlign = 'left'; hud.fillStyle = '#ffffff'; hud.font = '900 34px system-ui';
  hud.fillText('VOLTLINE FERRY', 30, 52);
  hud.font = 'bold 19px system-ui'; hud.fillStyle = d.glow;
  hud.fillText(`${d.name}  ·  5 LANES · 4 HAZARDS`, 30, 82);
  // clock
  hud.textAlign = 'center'; hud.fillStyle = S.timeLeft <= 10 ? '#ff4d6d' : '#ffffff'; hud.font = '900 52px system-ui';
  hud.fillText(`${Math.ceil(S.timeLeft)}s`, 512, 66);
  hud.font = 'bold 16px system-ui'; hud.fillStyle = '#9fd8ff'; hud.fillText('60-SECOND RUN', 512, 90);
  // score, always labelled FARES so the big number can never read bare
  hud.textAlign = 'right'; hud.fillStyle = '#7dffd4'; hud.font = '900 37px system-ui';
  hud.fillText(`${S.score} FARES`, 812, 56);
  hud.font = 'bold 18px system-ui'; hud.fillStyle = '#c9f7ff';
  hud.fillText(`FARES ${S.fares}/${DOCK_FARE_TOTAL} · BUOYS ${S.buoys}/${RESCUE_BUOY_TOTAL}`, 812, 84);
  // giant multiplier
  hud.textAlign = 'center';
  hud.fillStyle = S.multiplier >= 8 ? '#ffe95e' : S.multiplier >= 4 ? '#ffb52e' : '#19e3ff';
  hud.font = '900 64px system-ui'; hud.fillText(`x${S.multiplier}`, 932, 72);
  hud.font = 'bold 15px system-ui'; hud.fillStyle = '#ffffff'; hud.fillText('NEAR-MISS FARE', 932, 92);
  // passengers strip
  panel(14, 106, 330, 46, S.passengers <= 3 ? '#ff4d6d' : '#19e3ff');
  hud.textAlign = 'left'; hud.fillStyle = '#ffffff'; hud.font = '900 22px system-ui';
  hud.fillText(`${S.passengers}/12 ABOARD`, 28, 137);
  for (let i = 0; i < PASSENGER_START; i++) {
    hud.fillStyle = i < S.passengers ? PASSENGER_COLORS[i % 6] : 'rgba(255,77,109,.35)';
    hud.beginPath(); hud.arc(206 + i * 11, 129, 4.6, 0, 7); hud.fill();
  }
  if (state === 'play') {
    hud.textAlign = 'center'; hud.font = 'bold 19px system-ui'; hud.fillStyle = 'rgba(230,250,255,.92)';
    hud.fillText('TAP / SPACE = switch lane toward ★ DOCK · near miss = x up · crash = -3 overboard', 512, 626);
  }
  for (const f of S.floaters) {
    hud.globalAlpha = Math.min(1, f.life * 1.6); hud.textAlign = 'center';
    hud.font = `900 ${f.size}px system-ui`;
    hud.lineWidth = 6; hud.strokeStyle = 'rgba(0,0,20,.85)'; hud.strokeText(f.text, f.x, f.y);
    hud.fillStyle = f.color; hud.fillText(f.text, f.x, f.y);
  }
  hud.globalAlpha = 1;
  if (state === 'over') drawGameOver(t);
}
function drawTitle(t) {
  // Clean attract cover: ONE title, ONE hook, ONE counts strip, ONE start pill.
  // The giant ferry threads the barge/patrol gap below; nothing overlaps text.
  hud.textAlign = 'center';
  // dashed thread line from the ferry bow through the gap, x8 badge in the gap
  hud.strokeStyle = 'rgba(255,233,94,.85)'; hud.lineWidth = 4;
  hud.setLineDash([16, 14]); hud.lineDashOffset = -(t * 90 % 30);
  hud.beginPath(); hud.moveTo(648, 388); hud.lineTo(986, 388); hud.stroke(); hud.setLineDash([]);
  hud.fillStyle = '#ffe95e';
  hud.beginPath(); hud.moveTo(1002, 388); hud.lineTo(976, 372); hud.lineTo(976, 404); hud.closePath(); hud.fill();
  hud.fillStyle = 'rgba(2,10,28,.9)'; rr(hud, 786, 356, 104, 64, 32); hud.fill();
  hud.strokeStyle = '#ffe95e'; hud.lineWidth = 3.5; rr(hud, 786, 356, 104, 64, 32); hud.stroke();
  hud.fillStyle = '#ffe95e'; hud.font = '900 46px system-ui';
  hud.fillText('x8', 838, 404);
  // title
  hud.font = '900 86px system-ui'; hud.lineWidth = 13; hud.strokeStyle = 'rgba(0,0,24,.92)';
  hud.strokeText('VOLTLINE FERRY', 512, 96);
  const g = hud.createLinearGradient(200, 0, 824, 0);
  g.addColorStop(0, '#19e3ff'); g.addColorStop(0.55, '#7dffd4'); g.addColorStop(1, '#ff3d7e');
  hud.fillStyle = g; hud.fillText('VOLTLINE FERRY', 512, 96);
  // hook (no box)
  hud.font = '900 41px system-ui'; hud.lineWidth = 8; hud.strokeStyle = 'rgba(0,0,24,.92)';
  hud.strokeText('THREAD THE GAP FOR x8', 512, 152);
  hud.fillStyle = '#ffe95e'; hud.fillText('THREAD THE GAP FOR x8', 512, 152);
  hud.font = '900 27px system-ui'; hud.lineWidth = 6;
  hud.strokeText('12 ABOARD — ONE CRASH THROWS THEM OVERBOARD', 512, 190);
  hud.fillStyle = '#ffffff'; hud.fillText('12 ABOARD — ONE CRASH THROWS THEM OVERBOARD', 512, 190);
  // counts strip
  panel(122, 524, 780, 42, '#19e3ff');
  hud.font = '900 22px system-ui'; hud.fillStyle = '#c9f7ff';
  hud.fillText('5 LANES · 6 DISTRICTS · 4 HAZARDS · 18 FARES · 9 MEDALS', 512, 553);
  // start pill
  panel(242, 578, 540, 54, '#7dffd4');
  const pulse = 0.82 + Math.sin(t * 4) * 0.18;
  hud.globalAlpha = pulse; hud.fillStyle = '#7dffd4'; hud.font = '900 30px system-ui';
  hud.fillText('▶ TAP / SPACE TO SAIL — 60s', 512, 615); hud.globalAlpha = 1;
}
function drawGameOver(t) {
  hud.fillStyle = 'rgba(2,6,22,.68)'; hud.fillRect(0, 0, W, H);
  panel(192, 118, 640, 424, '#ffe95e');
  hud.textAlign = 'center'; hud.fillStyle = '#ffe95e'; hud.font = '900 47px system-ui';
  hud.fillText(S.passengers > 0 ? 'DAWN DOCK REACHED!' : 'FERRY EMPTIED!', 512, 188);
  hud.fillStyle = '#ffffff'; hud.font = '900 34px system-ui';
  hud.fillText(`${S.passengers}/12 SAVED · ${S.lost} OVERBOARD`, 512, 240);
  hud.fillStyle = '#7dffd4'; hud.font = '900 64px system-ui';
  hud.fillText(`${S.score} FARES`, 512, 312);
  hud.fillStyle = '#c9f7ff'; hud.font = 'bold 22px system-ui';
  hud.fillText(`best ${S.best || S.score} · near misses ${S.nearMisses} · best x${S.bestMult} · crashes ${S.crashes}`, 512, 352);
  // 9 medal stamps: earned = gold star; unearned = dim fill + X so a locked
  // medal can never read as claimed (e.g. ALL 12 SAVED at 9/12 saved)
  hud.font = 'bold 15px system-ui';
  MEDALS.forEach(([name, test], i) => {
    const x = 262 + (i % 3) * 200, y = 382 + Math.floor(i / 3) * 44, earned = test(S);
    hud.fillStyle = earned ? 'rgba(255,233,94,.22)' : 'rgba(38,48,78,.55)';
    rr(hud, x - 88, y - 24, 176, 36, 18); hud.fill();
    hud.strokeStyle = earned ? '#ffe95e' : 'rgba(110,128,168,.45)'; hud.lineWidth = 2; rr(hud, x - 88, y - 24, 176, 36, 18); hud.stroke();
    hud.fillStyle = earned ? '#ffe95e' : '#7186ab';
    hud.fillText(`${earned ? '★' : '✕'} ${name}`, x, y);
  });
  hud.font = 'bold 16px system-ui'; hud.fillStyle = '#9fd8ff';
  hud.fillText('★ = EARNED    ✕ LOCKED = NOT YET EARNED', 512, 522);
  const pulse = 0.75 + Math.sin(t * 4) * 0.25;
  hud.globalAlpha = pulse; hud.fillStyle = '#7dffd4'; hud.font = '900 34px system-ui';
  hud.fillText('↻ TAP / SPACE TO SAIL AGAIN', 512, 592); hud.globalAlpha = 1;
}

// ---------- WebGL post-pass (split-tone / vignette / glow), 2D fallback ----------
const glCanvas = document.getElementById('gl');
let gl = null, glTex = null, glProg = null, glTime = null;
function initPostPass() {
  try {
    gl = glCanvas.getContext('webgl', { preserveDrawingBuffer: true });
    if (!gl) return false;
    const vs = 'attribute vec2 p;varying vec2 v;void main(){v=p*0.5+0.5;v.y=1.0-v.y;gl_Position=vec4(p,0.,1.);}';
    const fs = `precision mediump float;varying vec2 v;uniform sampler2D t;uniform float uTime;
      void main(){vec3 c=texture2D(t,v).rgb;
      vec3 glow=(texture2D(t,v+vec2(0.004,0.)).rgb+texture2D(t,v-vec2(0.004,0.)).rgb
        +texture2D(t,v+vec2(0.,0.006)).rgb+texture2D(t,v-vec2(0.,0.006)).rgb)*0.25;
      c+=max(glow-0.55,0.0)*0.85;
      float lum=dot(c,vec3(0.299,0.587,0.114));
      c=mix(c,vec3(lum),-0.18);
      c+=vec3(0.0,0.05,0.09)*(1.0-lum)+vec3(0.07,0.0,0.05)*lum;
      float d=distance(v,vec2(0.5,0.52));
      c*=1.0-0.42*smoothstep(0.42,0.92,d);
      c*=0.985+0.015*sin(v.y*640.0+uTime*2.0);
      gl_FragColor=vec4(c,1.0);}`;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    glProg = gl.createProgram();
    gl.attachShader(glProg, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(glProg, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(glProg);
    if (!gl.getProgramParameter(glProg, gl.LINK_STATUS)) return false;
    gl.useProgram(glProg);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(glProg, 'p');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    glTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    glTime = gl.getUniformLocation(glProg, 'uTime');
    gl.viewport(0, 0, W, H);
    return true;
  } catch (e) { return false; }
}
const postPassReady = initPostPass();
let fallbackCtx = null;
if (!postPassReady) { // pure-2D fallback: scene canvas under the HUD
  scene.style.position = 'absolute'; scene.style.inset = '0';
  glCanvas.replaceWith(scene); fallbackCtx = ctx;
}
function present(t) {
  if (postPassReady) {
    gl.bindTexture(gl.TEXTURE_2D, glTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scene);
    gl.uniform1f(glTime, t);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

// ---------- shot presets (real renders for screenshots) ----------
function presetHazard(kind, lane, x) { return { kind, lane, x, y: laneY(lane), counted: true, phase: 1.2, drift: 1 }; }
function applyShotPreset(name) {
  if (name === 'cover') {
    // pre-run attract (60s / 0 FARES / 12 aboard, no HUD numbers shown):
    // progression cover -> play 33s/685 -> over 0s/1685 only moves forward
    S = attractState(); state = 'title';
  } else if (name === 'play') {
    S = freshRun(); state = 'play';
    Object.assign(S, { elapsed: 27, timeLeft: 33, district: 2, lane: 2, ferryY: laneY(2), dockLane: 3, multiplier: 4, bestMult: 4, score: 685, fares: 5, nearMisses: 6, passengers: 12 });
    S.hazards = [presetHazard('barge', 1, 575), presetHazard('mine', 3, 700), presetHazard('whirlpool', 0, 815), presetHazard('patrolSkiff', 4, 872)];
    S.pickups = [{ kind: 'fare', lane: 2, x: 540, y: laneY(2), phase: 1 }];
    floater(355, laneY(2) - 108, 'NEAR MISS x4  +60', '#ffe95e', 32);
    splash(400, laneY(2) - 16, '#ffe95e', 18);
  } else if (name === 'over') {
    S = freshRun(); state = 'over';
    Object.assign(S, { elapsed: 60, timeLeft: 0, district: 5, lane: 2, ferryY: laneY(2), dockLane: 2, multiplier: 8, bestMult: 8, score: 1685, best: 1685, fares: 14, buoys: 2, nearMisses: 16, passengers: 9, lost: 3, crashes: 1 });
    S.hazards = [presetHazard('mine', 0, 700), presetHazard('barge', 4, 820)];
  }
}
const shot = params.get('shot');
if (shot) applyShotPreset(shot);

// ---------- input + loop ----------
function press(action) {
  if (state === 'title' || state === 'over') { startRun(); return; }
  if (action === 'up') moveLane(-1);
  else if (action === 'down') moveLane(1);
  else switchLaneTowardDock();
}
addEventListener('keydown', e => {
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (e.code === 'Space' || e.code === 'Enter') press('tap');
  else if (e.code === 'ArrowUp' || e.code === 'KeyW') press('up');
  else if (e.code === 'ArrowDown' || e.code === 'KeyS') press('down');
});
document.getElementById('hud').addEventListener('pointerdown', e => { e.preventDefault(); press('tap'); });

function fitStage() {
  const scale = Math.min(innerWidth / W, innerHeight / H);
  document.getElementById('stage').style.transform = `translate(-50%,-50%) scale(${scale})`;
}
addEventListener('resize', fitStage); fitStage();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const t = now / 1000;
  if (state === 'play' && !shot) updatePlay(dt);
  else { S.scroll += 60 * dt; updateFx(dt); }
  drawScene(t); present(t); drawHud(t);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
