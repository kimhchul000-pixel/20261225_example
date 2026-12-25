(() => {
  'use strict';

  // ==================== CONSTANTS & TRACK ====================
  const TOTAL_LAPS = 3, CP_COUNT = 5, ROAD_HALF_WIDTH = 72, CAR_RADIUS = 15;
  const MAX_SPEED = 325, GRASS_MAX_SPEED = 115, ACCEL = 240, BRAKE_DECEL = 440, GRASS_DRAG = 360;
  const TURN_RATE = 2.85, SIM_DT = 1 / 30, CANVAS_W = 380, CANVAS_H = 400;
  const WORLD_PAD = 230, GRACE_SECONDS = 15, FINISH_POINTS = [3, 2, 1];

  // Closed curvy Grand Prix loop (clockwise, straight start/finish heading UP)
  const CTRL_PTS = [
    [220, 1020], [220, 680], [240, 350], [470, 180], [860, 180],
    [1220, 220], [1480, 420], [1450, 740], [1170, 840], [1130, 1120],
    [1380, 1340], [1240, 1570], [820, 1530], [450, 1450], [220, 1270]
  ];

  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }

  function sampleAtDistRaw(pts, totalLen, dist) {
    const d = ((dist % totalLen) + totalLen) % totalLen;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      if (d <= a.dist + a.segLen || i === pts.length - 1) {
        const t = Math.max(0, Math.min(1, (d - a.dist) / a.segLen));
        const b = pts[(i + 1) % pts.length];
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, tx: a.tx, ty: a.ty, nx: a.nx, ny: a.ny };
      }
    }
    return pts[0];
  }

  function projectRaw(pts, x, y) {
    let bestDistSq = Infinity, bestS = 0, bestTx = 0, bestTy = -1;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b.x - a.x, dy = b.y - a.y, lenSq = dx * dx + dy * dy;
      let t = lenSq > 0 ? ((x - a.x) * dx + (y - a.y) * dy) / lenSq : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const ex = x - (a.x + dx * t), ey = y - (a.y + dy * t), dSq = ex * ex + ey * ey;
      if (dSq < bestDistSq) { bestDistSq = dSq; bestS = a.dist + a.segLen * t; bestTx = a.tx; bestTy = a.ty; }
    }
    return { dist: Math.sqrt(bestDistSq), s: bestS, tx: bestTx, ty: bestTy };
  }

  function buildTrack() {
    const M = CTRL_PTS.length, SUB = 10, raw = [];
    for (let i = 0; i < M; i++) {
      const p0 = CTRL_PTS[(i - 1 + M) % M], p1 = CTRL_PTS[i];
      const p2 = CTRL_PTS[(i + 1) % M], p3 = CTRL_PTS[(i + 2) % M];
      for (let s = 0; s < SUB; s++) {
        const t = s / SUB;
        raw.push({ x: catmull(p0[0], p1[0], p2[0], p3[0], t), y: catmull(p0[1], p1[1], p2[1], p3[1], t) });
      }
    }
    const pts = [];
    let totalLen = 0, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < raw.length; i++) {
      const a = raw[i], b = raw[(i + 1) % raw.length];
      const dx = b.x - a.x, dy = b.y - a.y, segLen = Math.hypot(dx, dy) || 1;
      const tx = dx / segLen, ty = dy / segLen;
      pts.push({ x: a.x, y: a.y, tx, ty, nx: -ty, ny: tx, segLen, dist: totalLen });
      totalLen += segLen;
      if (a.x < minX) minX = a.x; if (a.x > maxX) maxX = a.x;
      if (a.y < minY) minY = a.y; if (a.y > maxY) maxY = a.y;
    }
    const cpDists = [], cpPts = [];
    for (let k = 0; k < CP_COUNT; k++) {
      const d = ((k + 1) / (CP_COUNT + 1)) * totalLen;
      cpDists.push(d);
      cpPts.push(sampleAtDistRaw(pts, totalLen, d));
    }
    const trees = [];
    let seed = 20261225;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const wMinX = minX - WORLD_PAD, wMaxX = maxX + WORLD_PAD, wMinY = minY - WORLD_PAD, wMaxY = maxY + WORLD_PAD;
    for (let tries = 0; tries < 360 && trees.length < 65; tries++) {
      const x = wMinX + 40 + rand() * (wMaxX - wMinX - 80);
      const y = wMinY + 40 + rand() * (wMaxY - wMinY - 80);
      if (Math.abs(x - 105) < 60 && Math.abs(y - 1020) < 95) continue;
      if (projectRaw(pts, x, y).dist < ROAD_HALF_WIDTH + 38) continue;
      if (trees.some((tr) => Math.hypot(x - tr.x, y - tr.y) < 58)) continue;
      trees.push({ x, y, r: 16 + rand() * 14, shade: rand() < 0.5 ? '#15803d' : '#166534' });
    }
    return {
      pts, totalLen, cpDists, cpPts, trees, minX: wMinX, maxX: wMaxX, minY: wMinY, maxY: wMaxY,
      trackMinX: minX - ROAD_HALF_WIDTH - 20, trackMaxX: maxX + ROAD_HALF_WIDTH + 20,
      trackMinY: minY - ROAD_HALF_WIDTH - 20, trackMaxY: maxY + ROAD_HALF_WIDTH + 20
    };
  }

  const TRACK = buildTrack();
  const sampleTrack = (d) => sampleAtDistRaw(TRACK.pts, TRACK.totalLen, d);
  const projectOnTrack = (x, y) => projectRaw(TRACK.pts, x, y);
  const round1 = (v) => Math.round(v * 10) / 10;
  const round2 = (v) => Math.round(v * 100) / 100;
  const lerpAngle = (a, b, t) => a + ((((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * t);
  const formatTime = (sec) => {
    const s = Math.max(0, sec || 0), m = Math.floor(s / 60), rem = s - m * 60;
    return `${m}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
  };

  function rrect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  // ==================== HOST LOGIC ====================
  function createGridCar(id, slotIdx) {
    const row = Math.floor(slotIdx / 2), col = slotIdx % 2 === 0 ? -1 : 1;
    const backDist = 42 + row * 48 + (col > 0 ? 14 : 0);
    const pt = sampleTrack(TRACK.totalLen - backDist);
    return {
      id, x: pt.x + pt.nx * col * 28, y: pt.y + pt.ny * col * 28, vx: 0, vy: 0,
      angle: Math.atan2(pt.ty, pt.tx), speed: 0, steer: 0, brake: 0,
      lap: 1, nextCp: 0, progress: -backDist, offTrack: false, wrongWay: false,
      finished: false, finishTime: 0, finishOrder: 0, rank: slotIdx + 1
    };
  }

  function resetGrid(api, H) {
    H.cars = {}; H.inputs = {}; H.finishCount = 0; H.graceLeft = 0;
    H.raceTime = 0; H.events = []; H.lastResults = null;
    api.players.forEach((p, idx) => {
      H.cars[p.id] = createGridCar(p.id, idx);
      H.inputs[p.id] = { s: 0, b: 0 };
    });
  }

  function calcProgress(car, s) {
    const L = TRACK.totalLen, step = L / (CP_COUNT + 1);
    let effS = s;
    if (car.nextCp === 0 && s > L * 0.72) effS = s - L;
    else {
      const maxAllowed = car.nextCp < CP_COUNT ? (car.nextCp + 1) * step : L;
      const minAllowed = Math.max(0, (car.nextCp - 1) * step);
      if (effS > maxAllowed + 45) effS = minAllowed;
      else if (effS > maxAllowed) effS = maxAllowed;
    }
    return (car.lap - 1) * L + effS;
  }

  function updateRankings(H) {
    const list = Object.values(H.cars).sort((a, b) => {
      if (a.finished && b.finished) return a.finishOrder - b.finishOrder;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    for (let i = 0; i < list.length; i++) list[i].rank = i + 1;
    return list;
  }

  function buildSnapshot(H) {
    const c = Object.values(H.cars).map((car) => [
      car.id, round1(car.x), round1(car.y), round2(car.angle), Math.round(car.speed),
      round1(car.steer), car.brake ? 1 : 0, car.lap, car.rank,
      (car.offTrack ? 1 : 0) | (car.finished ? 2 : 0) | (car.wrongWay ? 4 : 0)
    ]);
    const snap = { t: 'st', tm: round1(H.raceTime), gt: H.graceLeft > 0 ? Math.ceil(H.graceLeft) : 0, c };
    if (H.events.length > 0) { snap.ev = H.events; H.events = []; }
    return snap;
  }

  function finishRace(api, H) {
    if (H.phase === 'results') return;
    H.phase = 'results'; H.graceLeft = 0;
    const list = updateRankings(H).map((car, idx) => {
      const pts = idx < FINISH_POINTS.length ? FINISH_POINTS[idx] : 0;
      if (pts > 0) api.addScore(car.id, pts);
      return { id: car.id, rank: idx + 1, time: car.finished ? round1(car.finishTime) : null, pts, dnf: !car.finished };
    });
    H.lastResults = list;
    api.syncScores();
    api.broadcast(buildSnapshot(H));
    api.broadcast({ t: 'res', list });
    api.broadcast({ t: 'phase', p: 'results', cd: 0 });
  }

  function stepSimulation(api, H) {
    if (H.phase === 'countdown') {
      H.cdAccum += SIM_DT;
      const nextStep = H.cdAccum < 0.85 ? 3 : H.cdAccum < 1.7 ? 2 : H.cdAccum < 2.55 ? 1 : 0;
      if (nextStep !== H.cdStep) {
        H.cdStep = nextStep;
        if (nextStep === 0) { H.phase = 'race'; api.broadcast({ t: 'phase', p: 'race', cd: 0 }); }
        else api.broadcast({ t: 'phase', p: 'countdown', cd: nextStep });
      }
      if (H.tick % 3 === 0) api.broadcast(buildSnapshot(H));
      H.tick++;
      return;
    }
    if (H.phase !== 'race') { H.tick++; return; }

    H.raceTime += SIM_DT;
    const cars = Object.values(H.cars);

    // 1. Physics & ordered checkpoints
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i], inp = H.inputs[car.id] || { s: 0, b: 0 };
      if (car.finished) {
        car.steer = 0; car.brake = 0;
        car.speed = car.speed < 2 ? 0 : car.speed * 0.93;
        car.vx *= 0.93; car.vy *= 0.93; car.x += car.vx * SIM_DT; car.y += car.vy * SIM_DT;
        car.offTrack = false; car.wrongWay = false;
        continue;
      }
      car.steer = api.clamp(inp.s || 0, -1, 1);
      car.brake = inp.b ? 1 : 0;
      const speedFactor = 0.45 + 0.55 * api.clamp(car.speed / 150, 0, 1);
      car.angle += car.steer * TURN_RATE * speedFactor * SIM_DT;

      const proj = projectOnTrack(car.x, car.y);
      car.offTrack = proj.dist > ROAD_HALF_WIDTH;
      if (car.brake) {
        car.speed = Math.max(0, car.speed - BRAKE_DECEL * SIM_DT);
      } else {
        const cap = car.offTrack ? GRASS_MAX_SPEED : MAX_SPEED;
        if (car.speed < cap) car.speed = Math.min(cap, car.speed + (car.offTrack ? ACCEL * 0.55 : ACCEL) * SIM_DT);
        else if (car.offTrack) car.speed = Math.max(GRASS_MAX_SPEED, car.speed - GRASS_DRAG * SIM_DT);
      }

      const hx = Math.cos(car.angle), hy = Math.sin(car.angle);
      const grip = car.offTrack ? 5.5 : (car.brake ? 6.5 : 9.5);
      const blend = 1 - Math.exp(-grip * SIM_DT);
      car.vx += (hx * car.speed - car.vx) * blend;
      car.vy += (hy * car.speed - car.vy) * blend;
      car.x += car.vx * SIM_DT; car.y += car.vy * SIM_DT;

      if (car.x < TRACK.minX + 20) { car.x = TRACK.minX + 20; car.vx = Math.abs(car.vx) * 0.4; car.speed *= 0.7; }
      if (car.x > TRACK.maxX - 20) { car.x = TRACK.maxX - 20; car.vx = -Math.abs(car.vx) * 0.4; car.speed *= 0.7; }
      if (car.y < TRACK.minY + 20) { car.y = TRACK.minY + 20; car.vy = Math.abs(car.vy) * 0.4; car.speed *= 0.7; }
      if (car.y > TRACK.maxY - 20) { car.y = TRACK.maxY - 20; car.vy = -Math.abs(car.vy) * 0.4; car.speed *= 0.7; }

      const p2 = projectOnTrack(car.x, car.y);
      car.offTrack = p2.dist > ROAD_HALF_WIDTH;
      car.wrongWay = car.speed > 40 && (hx * p2.tx + hy * p2.ty) < -0.35;

      if (p2.dist < ROAD_HALF_WIDTH * 2.2) {
        if (car.nextCp < CP_COUNT) {
          const targetS = TRACK.cpDists[car.nextCp];
          if (p2.s >= targetS && p2.s < targetS + TRACK.totalLen * 0.22) car.nextCp += 1;
        } else if (p2.s < TRACK.totalLen * 0.22) {
          if (car.lap >= TOTAL_LAPS) {
            car.finished = true; car.finishTime = H.raceTime;
            car.finishOrder = ++H.finishCount;
            H.events.push(['f', car.id, car.finishOrder, round1(car.finishTime)]);
            if (H.finishCount === 1 && cars.length > 1) H.graceLeft = GRACE_SECONDS;
          } else {
            car.lap += 1; car.nextCp = 0;
            H.events.push(['l', car.id, car.lap]);
          }
        }
      }
      car.progress = calcProgress(car, p2.s);
    }

    // 2. Car-car bump collisions
    const minDist = CAR_RADIUS * 2;
    for (let i = 0; i < cars.length; i++) {
      const a = cars[i];
      if (a.finished) continue;
      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j];
        if (b.finished) continue;
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
        if (d < minDist) {
          const nx = d > 0.01 ? dx / d : 1, ny = d > 0.01 ? dy / d : 0;
          const overlap = (minDist - d) * 0.52;
          a.x -= nx * overlap; a.y -= ny * overlap; b.x += nx * overlap; b.y += ny * overlap;
          const relNormal = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (relNormal < 0) {
            const imp = Math.max(70, -relNormal * 0.85);
            a.vx -= nx * imp; a.vy -= ny * imp; b.vx += nx * imp; b.vy += ny * imp;
            a.speed = Math.max(40, a.speed * 0.84); b.speed = Math.max(40, b.speed * 0.84);
            H.events.push(['b', round1((a.x + b.x) * 0.5), round1((a.y + b.y) * 0.5), a.id, b.id]);
          }
        }
      }
    }

    // 3. Rankings & finish check
    updateRankings(H);
    if (cars.length > 0 && cars.every((c) => c.finished)) { finishRace(api, H); return; }
    if (H.graceLeft > 0) {
      H.graceLeft -= SIM_DT;
      if (H.graceLeft <= 0) { finishRace(api, H); return; }
    }
    api.broadcast(buildSnapshot(H));
    H.tick++;
  }

  // ==================== CLIENT UI & CONTROLS ====================
  function buildClientUI(api, C) {
    api.root.innerHTML = `
      <style>
        .racing-wrap{display:flex;flex-direction:column;gap:8px;width:100%}
        .racing-hud{display:flex;align-items:center;justify-content:space-between;gap:6px;background:rgba(15,23,42,.75);border:1px solid rgba(148,163,184,.2);border-radius:12px;padding:6px 10px}
        .racing-hud-left{display:flex;align-items:center;gap:8px}
        .racing-pos{font-size:1.05rem;font-weight:900;color:#fcd34d;background:rgba(245,158,11,.18);border-radius:8px;padding:2px 8px}
        .racing-lap{font-size:.88rem;font-weight:700;color:#e2e8f0}
        .racing-timer{font-size:.84rem;font-weight:700;color:#94a3b8;font-variant-numeric:tabular-nums}
        .racing-tilt-btn{border:1px solid rgba(148,163,184,.35);background:rgba(30,41,59,.9);color:#e2e8f0;font-size:.78rem;font-weight:700;padding:6px 9px;border-radius:10px;cursor:pointer;white-space:nowrap}
        .racing-tilt-btn.active{background:linear-gradient(135deg,#10b981,#059669);border-color:#34d399;color:#fff;box-shadow:0 0 12px rgba(16,185,129,.4)}
        .racing-stage{position:relative;width:100%}
        .racing-canvas{display:block;width:100%;height:auto;border-radius:16px}
        .racing-overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.68);border-radius:16px;text-align:center;backdrop-filter:blur(4px);z-index:4}
        .racing-overlay-card{width:100%;max-width:320px;background:rgba(15,23,42,.92);border:1px solid rgba(148,163,184,.28);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:10px}
        .racing-overlay h3{margin:0;font-size:1.18rem;color:#fcd34d}
        .racing-overlay p{margin:0;font-size:.88rem;color:#cbd5e1;line-height:1.45}
        .racing-banner{position:absolute;top:10px;left:50%;transform:translateX(-50%);background:rgba(15,23,42,.86);border:1px solid rgba(251,191,36,.5);color:#fef08a;font-size:.84rem;font-weight:800;padding:5px 12px;border-radius:999px;pointer-events:none;white-space:nowrap;z-index:3}
        .racing-controls{display:grid;grid-template-columns:1fr 1fr 1.15fr;gap:10px;touch-action:none;user-select:none;-webkit-user-select:none}
        .racing-ctrl-btn{height:74px;border-radius:16px;border:2px solid rgba(148,163,184,.28);background:linear-gradient(180deg,rgba(51,65,85,.9),rgba(30,41,59,.95));color:#f8fafc;font-size:1.55rem;font-weight:900;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;touch-action:none;user-select:none;-webkit-user-select:none;cursor:pointer}
        .racing-ctrl-btn span{font-size:.72rem;font-weight:700;color:#cbd5e1}
        .racing-ctrl-btn.pressed{transform:scale(.96);border-color:#818cf8;background:linear-gradient(180deg,#6366f1,#4338ca)}
        .racing-brake-btn{border-color:rgba(248,113,113,.45);background:linear-gradient(180deg,rgba(185,28,28,.88),rgba(127,29,29,.95));font-size:1.05rem}
        .racing-brake-btn.pressed{border-color:#fca5a5;background:linear-gradient(180deg,#ef4444,#b91c1c)}
        .racing-res-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;text-align:left}
      </style>
      <div class="racing-wrap fg-noselect">
        <div class="racing-hud">
          <div class="racing-hud-left">
            <span class="racing-pos" id="rc-pos">1위</span>
            <span class="racing-lap" id="rc-lap">1/${TOTAL_LAPS} 바퀴</span>
            <span class="racing-timer" id="rc-timer">0:00.0</span>
          </div>
          <button type="button" class="racing-tilt-btn" id="rc-tilt">📱 기울기로 운전</button>
        </div>
        <div class="racing-stage">
          <canvas class="fg-canvas racing-canvas" id="rc-canvas"></canvas>
          <div class="racing-banner hidden" id="rc-banner"></div>
          <div class="racing-overlay" id="rc-ready">
            <div class="racing-overlay-card">
              <h3>🏎️ 기울기 레이싱</h3>
              <p>자동 가속! <b>기울기</b> 또는 <b>◀ ▶ 버튼</b>으로 운전하고<br/>코너에서 <b>브레이크</b>를 쓰세요.<br/>잔디에 나가면 느려져요! (${TOTAL_LAPS}바퀴 완주)</p>
              ${api.isHost ? '<button type="button" class="btn btn-primary btn-lg" id="rc-start-btn">🏁 레이스 시작!</button>' : '<p class="hint-text">방장이 시작하면 출발해요!</p>'}
            </div>
          </div>
          <div class="racing-overlay hidden" id="rc-results">
            <div class="racing-overlay-card">
              <h3>🏆 레이스 결과</h3>
              <ul class="racing-res-list" id="rc-res-list"></ul>
              ${api.isHost ? '<button type="button" class="btn btn-accent btn-lg" id="rc-again-btn">🏎️ 다시 레이스!</button>' : '<p class="hint-text">방장이 다음 레이스를 준비 중...</p>'}
            </div>
          </div>
        </div>
        <div class="racing-controls">
          <button type="button" class="racing-ctrl-btn" id="rc-left">◀<span>좌회전</span></button>
          <button type="button" class="racing-ctrl-btn" id="rc-right">▶<span>우회전</span></button>
          <button type="button" class="racing-ctrl-btn racing-brake-btn" id="rc-brake">🛑 브레이크<span>코너 감속</span></button>
        </div>
      </div>`;

    const q = (id) => api.root.querySelector('#' + id);
    C.elPos = q('rc-pos'); C.elLap = q('rc-lap'); C.elTimer = q('rc-timer');
    C.elTilt = q('rc-tilt'); C.elBanner = q('rc-banner');
    C.elReady = q('rc-ready'); C.elResults = q('rc-results'); C.elResList = q('rc-res-list');
    C.canvas = q('rc-canvas');

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    C.dpr = dpr;
    C.canvas.width = Math.round(CANVAS_W * dpr);
    C.canvas.height = Math.round(CANVAS_H * dpr);
    C.ctx = C.canvas.getContext('2d');

    [q('rc-start-btn'), q('rc-again-btn')].forEach((btn) => {
      if (!btn) return;
      api.listen(btn, 'click', () => { api.tone(560, 0.08, 'sine', 0.12); api.send({ t: 'start' }); });
    });

    // Tilt button: calls api.tilt inside tap handler (iOS permission)
    api.listen(C.elTilt, 'click', async () => {
      if (C.tiltEnabled) {
        C.tiltEnabled = false; C.tiltSteer = 0;
        C.elTilt.classList.remove('active'); C.elTilt.textContent = '📱 기울기로 운전';
        api.toast('버튼 운전으로 전환했어요', 1400);
        return;
      }
      if (!C.tiltBound) {
        const ok = await api.tilt((d) => {
          if (!C.tiltEnabled) return;
          const raw = d.x || 0, abs = Math.abs(raw);
          const mag = abs < 0.08 ? 0 : api.clamp((abs - 0.08) / 0.78, 0, 1);
          C.tiltSteer = (raw < 0 ? -1 : 1) * mag;
        });
        if (!ok) { api.toast('기울기 센서를 사용할 수 없어요. ◀ ▶ 버튼을 쓰세요!', 2400); return; }
        C.tiltBound = true;
      }
      C.tiltEnabled = true;
      C.elTilt.classList.add('active'); C.elTilt.textContent = '📱 기울기 ON';
      api.toast('폰을 좌우로 기울여 운전하세요!', 1800);
    });

    function bindHoldButton(btn, key) {
      const pointers = new Set();
      const sync = () => { C.btn[key] = pointers.size > 0; btn.classList.toggle('pressed', C.btn[key]); };
      api.listen(btn, 'pointerdown', (e) => {
        e.preventDefault();
        pointers.add(e.pointerId);
        try { btn.setPointerCapture(e.pointerId); } catch (_) {}
        sync();
      });
      const release = (e) => { if (pointers.delete(e.pointerId)) sync(); };
      api.listen(btn, 'pointerup', release);
      api.listen(btn, 'pointercancel', release);
      api.listen(btn, 'lostpointercapture', release);
    }
    bindHoldButton(q('rc-left'), 'left');
    bindHoldButton(q('rc-right'), 'right');
    bindHoldButton(q('rc-brake'), 'brake');

    const keyMap = { ArrowLeft: 'left', a: 'left', A: 'left', ArrowRight: 'right', d: 'right', D: 'right', ArrowDown: 'brake', s: 'brake', S: 'brake', ' ': 'brake' };
    api.listen(window, 'keydown', (e) => { if (keyMap[e.key]) { C.keys[keyMap[e.key]] = true; e.preventDefault(); } });
    api.listen(window, 'keyup', (e) => { if (keyMap[e.key]) C.keys[keyMap[e.key]] = false; });
  }

  function spawnParticles(C, x, y, count, color, sMin, sMax, rMin, rMax, life) {
    for (let i = 0; i < count; i++) {
      if (C.particles.length > 90) C.particles.shift();
      const ang = Math.random() * Math.PI * 2, spd = sMin + Math.random() * (sMax - sMin);
      C.particles.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, r: rMin + Math.random() * (rMax - rMin), color, life, maxLife: life });
    }
  }

  function sendClientInput(api, C, now) {
    if ((C.phase !== 'race' && C.phase !== 'countdown') || now - C.lastSendMs < 50) return;
    const btnSteer = (C.btn.right || C.keys.right ? 1 : 0) - (C.btn.left || C.keys.left ? 1 : 0);
    const steer = Math.round((btnSteer !== 0 ? btnSteer : (C.tiltEnabled ? C.tiltSteer : 0)) * 20) / 20;
    const brake = (C.btn.brake || C.keys.brake) ? 1 : 0;
    if (steer !== C.sentSteer || brake !== C.sentBrake || now - C.lastSendMs > 300) {
      C.sentSteer = steer; C.sentBrake = brake; C.lastSendMs = now;
      api.send({ t: 'in', s: steer, b: brake });
    }
  }

  // ==================== CANVAS DRAWING ====================
  function drawTrackWorld(ctx, camX, camY) {
    const vMinX = camX - CANVAS_W * 0.5 - 120, vMaxX = camX + CANVAS_W * 0.5 + 120;
    const vMinY = camY - CANVAS_H * 0.5 - 120, vMaxY = camY + CANVAS_H * 0.5 + 120;
    ctx.fillStyle = '#1b4d2e'; ctx.fillRect(vMinX, vMinY, vMaxX - vMinX, vMaxY - vMinY);
    ctx.fillStyle = '#1f5835';
    for (let sx = Math.floor(vMinX / 180) * 180; sx < vMaxX; sx += 180) ctx.fillRect(sx, vMinY, 90, vMaxY - vMinY);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 6;
    ctx.strokeRect(TRACK.minX + 10, TRACK.minY + 10, TRACK.maxX - TRACK.minX - 20, TRACK.maxY - TRACK.minY - 20);

    const pts = TRACK.pts;
    const strokeLoop = (color, width, dash) => {
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath(); ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.setLineDash(dash || []); ctx.stroke();
    };
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    strokeLoop('#f1f5f9', ROAD_HALF_WIDTH * 2 + 16);
    strokeLoop('#dc2626', ROAD_HALF_WIDTH * 2 + 16, [22, 22]);
    strokeLoop('#334155', ROAD_HALF_WIDTH * 2);
    strokeLoop('#293548', ROAD_HALF_WIDTH * 1.45);
    strokeLoop('rgba(226,232,240,0.32)', 3, [16, 20]);
    ctx.setLineDash([]);

    for (let k = 0; k < TRACK.cpPts.length; k++) {
      const cp = TRACK.cpPts[k];
      if (cp.x < vMinX || cp.x > vMaxX || cp.y < vMinY || cp.y > vMaxY) continue;
      ctx.save(); ctx.translate(cp.x, cp.y); ctx.rotate(Math.atan2(cp.ty, cp.tx));
      ctx.strokeStyle = 'rgba(148,163,184,0.32)'; ctx.lineWidth = 4; ctx.setLineDash([10, 8]);
      ctx.beginPath(); ctx.moveTo(0, -ROAD_HALF_WIDTH + 6); ctx.lineTo(0, ROAD_HALF_WIDTH - 6); ctx.stroke();
      ctx.setLineDash([]); ctx.strokeStyle = 'rgba(251,191,36,0.28)';
      ctx.beginPath(); ctx.moveTo(-10, -16); ctx.lineTo(8, 0); ctx.lineTo(-10, 16); ctx.stroke();
      ctx.restore();
    }

    const sf = pts[0];
    if (sf.x > vMinX && sf.x < vMaxX && sf.y > vMinY && sf.y < vMaxY) {
      ctx.save(); ctx.translate(sf.x, sf.y); ctx.rotate(Math.atan2(sf.ty, sf.tx));
      const sq = 12, rows = Math.floor((ROAD_HALF_WIDTH * 2) / sq), startY = -rows * sq * 0.5;
      for (let r = 0; r < rows; r++) for (let c = 0; c < 2; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#0f172a';
        ctx.fillRect(-sq + c * sq, startY + r * sq, sq, sq);
      }
      ctx.fillStyle = '#475569'; ctx.fillRect(-55, -ROAD_HALF_WIDTH - 48, 110, 26);
      ctx.fillStyle = '#ef4444'; ctx.fillRect(-55, -ROAD_HALF_WIDTH - 48, 110, 6);
      ctx.restore();
    }

    for (let i = 0; i < TRACK.trees.length; i++) {
      const tr = TRACK.trees[i];
      if (tr.x < vMinX || tr.x > vMaxX || tr.y < vMinY || tr.y > vMaxY) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.beginPath(); ctx.arc(tr.x + 5, tr.y + 6, tr.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = tr.shade; ctx.beginPath(); ctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#22c55e'; ctx.beginPath(); ctx.arc(tr.x - tr.r * 0.22, tr.y - tr.r * 0.22, tr.r * 0.52, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawCar(ctx, api, car, isMe) {
    const player = api.player(car.id), color = api.colorOf(car.id);
    const avatar = player ? player.avatar : '🏎️', name = player ? player.name : '?';
    ctx.save(); ctx.translate(car.x, car.y);
    if (isMe) {
      ctx.strokeStyle = 'rgba(253,224,71,0.55)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(0, 0, 23, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.save(); ctx.rotate(car.angle);
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; rrect(ctx, -16, -9, 34, 22, 6); ctx.fill();
    ctx.fillStyle = '#0f172a'; ctx.fillRect(-14, -12, 8, 4); ctx.fillRect(-14, 8, 8, 4);
    const wAng = (car.steer || 0) * 0.35;
    [-10, 10].forEach((wy) => {
      ctx.save(); ctx.translate(9, wy); ctx.rotate(wAng); ctx.fillRect(-4, -2, 8, 4); ctx.restore();
    });
    ctx.fillStyle = color; rrect(ctx, -17, -10, 34, 20, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.32)'; ctx.fillRect(-14, -2.5, 29, 5);
    ctx.fillStyle = '#0f172a'; rrect(ctx, -4, -6.5, 11, 13, 3); ctx.fill();
    ctx.fillStyle = '#1e293b'; ctx.fillRect(-18, -10, 4, 20);
    ctx.fillStyle = '#fef08a'; ctx.fillRect(15, -7, 2.5, 4); ctx.fillRect(15, 3, 2.5, 4);
    if (car.brake) { ctx.fillStyle = '#ff2a2a'; ctx.fillRect(-18.5, -8, 3, 5); ctx.fillRect(-18.5, 3, 3, 5); }
    ctx.restore();

    ctx.font = '14px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(avatar, 0, -1);
    if (!isMe) {
      ctx.font = '700 10px sans-serif';
      const label = name.slice(0, 7), w = ctx.measureText(label).width + 10;
      ctx.fillStyle = 'rgba(15,23,42,0.75)'; rrect(ctx, -w * 0.5, -31, w, 15, 6); ctx.fill();
      ctx.fillStyle = '#f8fafc'; ctx.fillText(label, 0, -23);
    }
    ctx.restore();
  }

  function drawMinimap(ctx, api, cars) {
    const boxW = 90, boxH = 90, bx = CANVAS_W - boxW - 10, by = 10;
    ctx.save();
    ctx.fillStyle = 'rgba(15,23,42,0.76)'; ctx.strokeStyle = 'rgba(148,163,184,0.35)'; ctx.lineWidth = 1.5;
    rrect(ctx, bx, by, boxW, boxH, 12); ctx.fill(); ctx.stroke();

    const tw = TRACK.trackMaxX - TRACK.trackMinX, th = TRACK.trackMaxY - TRACK.trackMinY;
    const scale = Math.min((boxW - 20) / tw, (boxH - 20) / th);
    const ox = bx + (boxW - tw * scale) * 0.5 - TRACK.trackMinX * scale;
    const oy = by + (boxH - th * scale) * 0.5 - TRACK.trackMinY * scale;

    ctx.beginPath();
    TRACK.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(ox + p.x * scale, oy + p.y * scale) : ctx.lineTo(ox + p.x * scale, oy + p.y * scale)));
    ctx.closePath();
    ctx.strokeStyle = 'rgba(203,213,225,0.65)'; ctx.lineWidth = 4; ctx.stroke();
    ctx.fillStyle = '#fcd34d'; ctx.fillRect(ox + TRACK.pts[0].x * scale - 3, oy + TRACK.pts[0].y * scale - 2, 6, 4);

    let myCar = null;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.id === api.myId) { myCar = c; continue; }
      ctx.fillStyle = api.colorOf(c.id);
      ctx.beginPath(); ctx.arc(ox + c.x * scale, oy + c.y * scale, 3.3, 0, Math.PI * 2); ctx.fill();
    }
    if (myCar) {
      const mx = ox + myCar.x * scale, my = oy + myCar.y * scale;
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(mx, my, 5.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = api.colorOf(myCar.id); ctx.beginPath(); ctx.arc(mx, my, 3.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawStartLights(ctx, C, now) {
    const showGo = C.phase === 'race' && now - C.goAtMs < 900;
    if (C.phase !== 'countdown' && !showGo) return;
    const lit = showGo ? 3 : (4 - C.cdStep), gx = CANVAS_W * 0.5, gy = 74;
    ctx.save();
    ctx.fillStyle = 'rgba(15,23,42,0.88)'; ctx.strokeStyle = 'rgba(148,163,184,0.4)'; ctx.lineWidth = 2;
    rrect(ctx, gx - 78, gy - 26, 156, 52, 14); ctx.fill(); ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const lx = gx - 44 + i * 44, on = showGo || i < lit;
      ctx.fillStyle = showGo ? '#22c55e' : (on ? '#ef4444' : '#334155');
      ctx.beginPath(); ctx.arc(lx, gy, 14, 0, Math.PI * 2); ctx.fill();
      if (on) { ctx.strokeStyle = showGo ? 'rgba(74,222,128,0.75)' : 'rgba(248,113,113,0.75)'; ctx.lineWidth = 3; ctx.stroke(); }
    }
    ctx.font = '900 24px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = showGo ? '#4ade80' : '#fef08a';
    ctx.fillText(showGo ? '출발!!' : String(C.cdStep), gx, gy + 46);
    ctx.restore();
  }

  function renderFrame(api, C, now) {
    const dt = C.lastRafMs ? Math.min(0.05, (now - C.lastRafMs) / 1000) : 0.016;
    C.lastRafMs = now;
    sendClientInput(api, C, now);

    const alpha = 1 - Math.exp(-16 * dt);
    const carList = Object.values(C.cars);
    for (let i = 0; i < carList.length; i++) {
      const c = carList[i];
      if (!c.init) { c.x = c.tx; c.y = c.ty; c.angle = c.ta; c.init = true; }
      else { c.x += (c.tx - c.x) * alpha; c.y += (c.ty - c.y) * alpha; c.angle = lerpAngle(c.angle, c.ta, alpha); }
      if (C.phase === 'race' && !c.finished && c.speed > 55) {
        const px = c.x - Math.cos(c.angle) * 14, py = c.y - Math.sin(c.angle) * 14;
        if (c.offTrack && Math.random() < 0.45) spawnParticles(C, px, py, 1, '#84cc16', 15, 45, 2.5, 4.5, 0.35);
        else if (c.brake && Math.random() < 0.4) spawnParticles(C, px, py, 1, 'rgba(226,232,240,0.75)', 10, 35, 3, 5.5, 0.35);
      }
    }
    for (let i = C.particles.length - 1; i >= 0; i--) {
      const p = C.particles[i]; p.life -= dt;
      if (p.life <= 0) C.particles.splice(i, 1);
      else { p.x += p.vx * dt; p.y += p.vy * dt; }
    }
    if (C.shake > 0) C.shake = Math.max(0, C.shake - dt * 24);

    const myCar = C.cars[api.myId] || carList[0] || null;
    const camX = myCar ? myCar.x : TRACK.pts[0].x, camY = myCar ? myCar.y : TRACK.pts[0].y;
    const shakeX = C.shake > 0 ? (Math.random() - 0.5) * C.shake * 2 : 0;
    const shakeY = C.shake > 0 ? (Math.random() - 0.5) * C.shake * 2 : 0;

    if (myCar) { C.elPos.textContent = `${myCar.rank}위`; C.elLap.textContent = `${Math.min(myCar.lap, TOTAL_LAPS)}/${TOTAL_LAPS} 바퀴`; }
    C.elTimer.textContent = formatTime(C.raceTime);

    let banner = '';
    if (C.phase === 'race' && myCar) {
      if (myCar.finished) banner = C.graceLeft > 0 ? `🏁 ${myCar.rank}위 완주! (${C.graceLeft}초 후 종료)` : `🏁 ${myCar.rank}위 완주!`;
      else if (myCar.wrongWay) banner = '↩️ 반대 방향이에요! 돌아서 가세요';
      else if (myCar.offTrack) banner = '🌿 잔디! 속도가 줄어요';
      else if (C.graceLeft > 0) banner = `⏱️ 서두르세요! ${C.graceLeft}초 남음`;
    }
    C.elBanner.textContent = banner; C.elBanner.classList.toggle('hidden', !banner);

    const ctx = C.ctx;
    ctx.save(); ctx.scale(C.dpr, C.dpr); ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

    // World translated so my car is centered
    ctx.save();
    ctx.translate(CANVAS_W * 0.5 - camX + shakeX, CANVAS_H * 0.5 - camY + shakeY);
    drawTrackWorld(ctx, camX, camY);
    for (let i = 0; i < C.particles.length; i++) {
      const p = C.particles[i];
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife); ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < carList.length; i++) if (carList[i].id !== api.myId) drawCar(ctx, api, carList[i], false);
    if (myCar && myCar.id === api.myId) drawCar(ctx, api, myCar, true);
    ctx.restore();

    drawMinimap(ctx, api, carList);
    drawStartLights(ctx, C, now);
    if (C.tiltEnabled && (C.phase === 'race' || C.phase === 'countdown')) {
      const bx = CANVAS_W * 0.5, by = CANVAS_H - 14;
      ctx.fillStyle = 'rgba(15,23,42,0.65)'; rrect(ctx, bx - 52, by - 5, 104, 10, 5); ctx.fill();
      ctx.fillStyle = '#34d399'; ctx.beginPath(); ctx.arc(bx + C.tiltSteer * 44, by, 5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function renderResultsList(api, C, list) {
    C.elResList.innerHTML = '';
    list.forEach((item) => {
      const p = api.player(item.id), avatar = p ? p.avatar : '🏎️', name = p ? p.name : '선수';
      const medal = item.rank === 1 ? '🥇' : item.rank === 2 ? '🥈' : item.rank === 3 ? '🥉' : `${item.rank}위`;
      const timeText = item.dnf ? '시간 초과' : formatTime(item.time);
      const ptsText = item.pts > 0 ? ` (+${item.pts}점)` : '';
      const li = document.createElement('li');
      li.className = 'rank-item';
      li.innerHTML = `<span>${medal} ${api.escape(avatar)} ${api.escape(name)}${item.id === api.myId ? ' (나)' : ''}</span><span class="rank-val">${api.escape(timeText)}${api.escape(ptsText)}</span>`;
      C.elResList.appendChild(li);
    });
  }

  // ==================== PLUGIN REGISTRATION ====================
  window.registerGame({
    id: 'racing',
    title: '기울기 레이싱',
    emoji: '🏎️',
    desc: '기울여 질주! 3바퀴',
    minPlayers: 1,

    hostStart(api, H) {
      H.phase = 'ready'; H.cdStep = 3; H.cdAccum = 0; H.tick = 0;
      resetGrid(api, H);
      api.broadcast({ t: 'phase', p: 'ready', cd: 0 });
      api.broadcast(buildSnapshot(H));
      api.interval(() => stepSimulation(api, H), 33);
    },

    hostInput(api, H, senderId, data) {
      if (!data || typeof data !== 'object') return;
      if (data.t === 'start') {
        if (senderId !== api.myId || (H.phase !== 'ready' && H.phase !== 'results')) return;
        resetGrid(api, H);
        H.phase = 'countdown'; H.cdStep = 3; H.cdAccum = 0;
        api.broadcast({ t: 'phase', p: 'countdown', cd: 3 });
        api.broadcast(buildSnapshot(H));
        return;
      }
      if (data.t === 'in' && H.cars[senderId]) {
        H.inputs[senderId] = { s: api.clamp(Number(data.s) || 0, -1, 1), b: data.b ? 1 : 0 };
      }
    },

    hostPlayerJoined(api, H, playerId) {
      if (!H.cars) return;
      if (!H.cars[playerId]) {
        H.cars[playerId] = createGridCar(playerId, Object.keys(H.cars).length);
        H.inputs[playerId] = { s: 0, b: 0 };
      }
      api.sendTo(playerId, { t: 'phase', p: H.phase, cd: H.cdStep || 0 });
      api.sendTo(playerId, buildSnapshot(H));
      if (H.phase === 'results' && H.lastResults) api.sendTo(playerId, { t: 'res', list: H.lastResults });
    },

    hostPlayerLeft(api, H, playerId) {
      if (!H.cars) return;
      delete H.cars[playerId]; delete H.inputs[playerId];
      if (H.phase === 'race') {
        const remaining = Object.values(H.cars);
        if (remaining.length > 0 && remaining.every((c) => c.finished)) finishRace(api, H);
      }
    },

    clientEnter(api, C) {
      C.phase = 'ready'; C.cdStep = 3; C.goAtMs = 0; C.raceTime = 0; C.graceLeft = 0;
      C.cars = {}; C.particles = []; C.shake = 0;
      C.tiltBound = false; C.tiltEnabled = false; C.tiltSteer = 0;
      C.btn = { left: false, right: false, brake: false };
      C.keys = { left: false, right: false, brake: false };
      C.sentSteer = 0; C.sentBrake = 0; C.lastSendMs = 0; C.lastRafMs = 0;
      buildClientUI(api, C);
      api.raf((now) => renderFrame(api, C, now));
    },

    clientMessage(api, C, data) {
      if (!data || typeof data !== 'object') return;
      if (data.t === 'phase') {
        const prev = C.phase;
        C.phase = data.p; C.cdStep = data.cd || 0;
        C.elReady.classList.toggle('hidden', C.phase !== 'ready');
        C.elResults.classList.toggle('hidden', C.phase !== 'results');
        if (C.phase === 'countdown') {
          if (prev !== 'countdown') {
            C.particles = []; C.graceLeft = 0; C.lastSendMs = 0;
            Object.values(C.cars).forEach((c) => { c.init = false; });
          }
          if (C.cdStep >= 1 && C.cdStep <= 3) api.tone(440, 0.14, 'triangle', 0.14);
        } else if (C.phase === 'race') {
          C.goAtMs = performance.now();
          api.tone(880, 0.24, 'triangle', 0.18);
        }
        return;
      }
      if (data.t === 'res') { renderResultsList(api, C, data.list || []); api.fanfare(); return; }
      if (data.t === 'st') {
        C.raceTime = data.tm || 0; C.graceLeft = data.gt || 0;
        const seen = {}, arr = data.c || [];
        for (let i = 0; i < arr.length; i++) {
          const row = arr[i], id = row[0]; seen[id] = true;
          let car = C.cars[id];
          if (!car) { car = { id, x: row[1], y: row[2], angle: row[3], init: false }; C.cars[id] = car; }
          car.tx = row[1]; car.ty = row[2]; car.ta = row[3];
          car.speed = row[4]; car.steer = row[5]; car.brake = row[6];
          car.lap = row[7]; car.rank = row[8];
          const flags = row[9] || 0;
          car.offTrack = (flags & 1) !== 0; car.finished = (flags & 2) !== 0; car.wrongWay = (flags & 4) !== 0;
        }
        Object.keys(C.cars).forEach((id) => { if (!seen[id]) delete C.cars[id]; });

        const evs = data.ev || [];
        for (let i = 0; i < evs.length; i++) {
          const ev = evs[i];
          if (ev[0] === 'b') {
            spawnParticles(C, ev[1], ev[2], 10, '#fde047', 40, 140, 2, 4, 0.35);
            if (ev[3] === api.myId || ev[4] === api.myId) { C.shake = 5.5; api.tone(160, 0.1, 'sawtooth', 0.14); }
          } else if (ev[0] === 'l' && ev[1] === api.myId) {
            api.tone(660, 0.12, 'triangle', 0.15);
            api.toast(ev[2] === TOTAL_LAPS ? '🔥 마지막 바퀴!' : `🏁 ${ev[2]}바퀴째!`, 1500);
          } else if (ev[0] === 'f') {
            const p = api.player(ev[1]), name = p ? p.name : '선수', car = C.cars[ev[1]];
            if (car) spawnParticles(C, car.x, car.y, 18, '#38bdf8', 50, 170, 3, 5.5, 0.7);
            if (ev[1] === api.myId) api.fanfare(); else api.tone(740, 0.12, 'sine', 0.12);
            api.toast(`🏁 ${name} ${ev[2]}위 완주! (${formatTime(ev[3])})`, 2000);
          }
        }
      }
    }
  });
})();
