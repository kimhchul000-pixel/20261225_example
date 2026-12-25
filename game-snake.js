(() => {
  'use strict';

  // ==================== CONSTANTS ====================
  const ARENA_W = 400, ARENA_H = 350, TICK_MS = 33, DT = 1 / 30, ROUND_SEC = 90;
  const BASE_SPEED = 78, BOOST_SPEED = 138, TURN_RATE = 4.7, BOOST_TURN_RATE = 3.9;
  const START_LEN = 30, MIN_BOOST_LEN = 18, MAX_LEN = 260, PX_PER_LEN = 2.0;
  const BOOST_COST = 5.5, BOOST_DROP_DT = 0.36, MAX_FOOD = 80;
  const FOOD_COLORS = ['#38bdf8', '#fb7185', '#4ade80', '#facc15', '#c084fc', '#fb923c', '#2dd4bf', '#f472b6'];
  const PLAYER_COLORS = ['#f43f5e', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];

  // ==================== PURE HELPERS ====================
  const r1 = (v) => Math.round(v * 10) / 10;
  const r2 = (v) => Math.round(v * 100) / 100;
  const colorIdx = (hex) => { const i = PLAYER_COLORS.indexOf(hex); return i >= 0 ? i : 0; };

  function normAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
  function angleDiff(from, to) { return normAngle(to - from); }
  function snakeRadius(len) {
    const r = 6.8 + Math.sqrt(Math.max(10, len)) * 0.24;
    return r < 7 ? 7 : r > 10.6 ? 10.6 : r;
  }

  function distToSegSq(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, lenSq = dx * dx + dy * dy;
    let t = lenSq > 0.0001 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const ex = px - (ax + t * dx), ey = py - (ay + t * dy);
    return ex * ex + ey * ey;
  }

  function trimPolyline(pts, maxPx) {
    if (pts.length <= 1) return pts;
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y, seg = Math.hypot(dx, dy);
      if (acc + seg >= maxPx) {
        const frac = seg > 0.0001 ? (maxPx - acc) / seg : 0;
        pts[i + 1] = { x: pts[i].x + dx * frac, y: pts[i].y + dy * frac };
        pts.length = i + 2;
        return pts;
      }
      acc += seg;
    }
    return pts;
  }

  function downsamplePolyline(pts, totalPx) {
    if (!pts || pts.length === 0) return [];
    const out = [r1(pts[0].x), r1(pts[0].y)];
    if (pts.length === 1) return out;
    const step = Math.max(9.5, totalPx / 38);
    let distSince = 0;
    for (let i = 1; i < pts.length; i++) {
      distSince += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (distSince >= step || i === pts.length - 1) {
        out.push(r1(pts[i].x), r1(pts[i].y));
        distSince = 0;
      }
    }
    return out;
  }

  // ==================== HOST SIMULATION ====================
  function clearHostTimers(H) {
    if (H.simTimer) { clearInterval(H.simTimer); H.simTimer = null; }
    if (H.cdTimer) { clearTimeout(H.cdTimer); H.cdTimer = null; }
    if (H.endTimer) { clearTimeout(H.endTimer); H.endTimer = null; }
  }

  function spawnFood(H, count) {
    for (let i = 0; i < count && H.foods.length < MAX_FOOD; i++) {
      let fx = 24 + Math.random() * (ARENA_W - 48), fy = 24 + Math.random() * (ARENA_H - 48);
      for (let tries = 0; tries < 5; tries++) {
        if (!H.snakes.some((sn) => sn.alive && Math.hypot(fx - sn.x, fy - sn.y) < 34)) break;
        fx = 24 + Math.random() * (ARENA_W - 48);
        fy = 24 + Math.random() * (ARENA_H - 48);
      }
      H.foods.push({ x: fx, y: fy, k: 0, v: 3, c: Math.floor(Math.random() * FOOD_COLORS.length) });
    }
  }

  function dropBodyAsFood(H, sn, api) {
    const pts = sn.pts;
    if (!pts || pts.length === 0) return;
    const ci = colorIdx(api.colorOf(sn.id));
    let acc = 14, dropped = 0;
    for (let i = 0; i < pts.length && dropped < 24; i++) {
      if (i > 0) acc += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (acc < 14) continue;
      acc = 0;
      const fx = api.clamp(pts[i].x + (Math.random() - 0.5) * 8, 14, ARENA_W - 14);
      const fy = api.clamp(pts[i].y + (Math.random() - 0.5) * 8, 14, ARENA_H - 14);
      if (H.foods.length >= MAX_FOOD) {
        const idx = H.foods.findIndex((f) => f.k === 0);
        if (idx >= 0) H.foods.splice(idx, 1); else H.foods.shift();
      }
      H.foods.push({ x: fx, y: fy, k: 1, v: 5, c: ci });
      dropped++;
    }
  }

  function buildSnapshot(H, events) {
    const s = H.snakes.map((sn) => {
      const o = { id: sn.id, a: sn.alive ? 1 : 0, ang: r2(sn.ang), len: Math.round(sn.len), b: sn.boosting ? 1 : 0 };
      if (sn.alive) o.p = downsamplePolyline(sn.pts, sn.len * PX_PER_LEN);
      return o;
    });
    const f = [];
    for (let i = 0; i < H.foods.length; i++) {
      const fd = H.foods[i];
      f.push(r1(fd.x), r1(fd.y), fd.k, fd.c);
    }
    const snap = { t: 'st', tm: r1(Math.max(0, ROUND_SEC - H.elapsed)), s, f };
    if (events && events.length > 0) snap.ev = events;
    return snap;
  }

  function initRoundState(api, H) {
    const players = api.players;
    H.snakes = []; H.foods = []; H.inputs = {};
    H.elapsed = 0; H.foodTimer = 0; H.ending = false;
    H.startPlayers = players.length;

    const cx = ARENA_W / 2, cy = ARENA_H / 2;
    const ringR = players.length === 1 ? 0 : Math.min(ARENA_W, ARENA_H) * 0.29;
    const baseRot = Math.random() * Math.PI * 2, startPx = START_LEN * PX_PER_LEN;

    players.forEach((p, idx) => {
      const theta = baseRot + (idx / Math.max(1, players.length)) * Math.PI * 2;
      const sx = players.length === 1 ? cx : cx + Math.cos(theta) * ringR;
      const sy = players.length === 1 ? cy : cy + Math.sin(theta) * ringR;
      const ang = normAngle(players.length === 1 ? 0 : theta + Math.PI * 0.55);
      const pts = [];
      for (let k = 0; k <= 12; k++) {
        const d = (k / 12) * startPx;
        pts.push({ x: sx - Math.cos(ang) * d, y: sy - Math.sin(ang) * d });
      }
      H.snakes.push({
        id: p.id, name: p.name, avatar: p.avatar, color: api.colorOf(p.id),
        x: sx, y: sy, ang, len: START_LEN, alive: true, boosting: false,
        boostDropAcc: 0, diedAt: null, deathLen: START_LEN, eaten: 0, kills: 0, pts
      });
      H.inputs[p.id] = { ang: null, boost: false };
    });
    spawnFood(H, Math.min(32, 18 + players.length * 3));
  }

  function hostStartRound(api, H) {
    clearHostTimers(H);
    H.phase = 'countdown';
    initRoundState(api, H);
    let count = 3;
    const sendCd = () => {
      if (H.phase !== 'countdown') return;
      if (count > 0) {
        H.snakes.forEach((sn) => {
          const inp = H.inputs[sn.id];
          if (inp && inp.ang !== null) sn.ang = normAngle(inp.ang);
        });
        api.broadcast({ t: 'cd', n: count, snap: buildSnapshot(H, null) });
        count--;
        H.cdTimer = api.timeout(sendCd, 900);
      } else {
        H.phase = 'playing';
        api.broadcast({ t: 'go', snap: buildSnapshot(H, null) });
        H.simTimer = api.interval(() => hostStep(api, H), TICK_MS);
      }
    };
    sendCd();
  }

  function hostStep(api, H) {
    if (H.phase !== 'playing') return;
    if (!H.ending) H.elapsed += DT;

    const events = [];
    const targetFood = Math.min(32, 18 + H.startPlayers * 3);

    // 1. Move alive snakes
    for (let i = 0; i < H.snakes.length; i++) {
      const sn = H.snakes[i];
      if (!sn.alive) continue;
      const inp = H.inputs[sn.id] || { ang: null, boost: false };
      const canBoost = !H.ending && inp.boost && sn.len > MIN_BOOST_LEN;
      sn.boosting = canBoost;

      const turnRate = canBoost ? BOOST_TURN_RATE : TURN_RATE;
      if (inp.ang !== null) {
        sn.ang = normAngle(sn.ang + api.clamp(angleDiff(sn.ang, inp.ang), -turnRate * DT, turnRate * DT));
      }
      const spd = canBoost ? BOOST_SPEED : BASE_SPEED;
      const nx = sn.x + Math.cos(sn.ang) * spd * DT, ny = sn.y + Math.sin(sn.ang) * spd * DT;
      sn.x = H.ending ? api.clamp(nx, 12, ARENA_W - 12) : nx;
      sn.y = H.ending ? api.clamp(ny, 12, ARENA_H - 12) : ny;
      sn.pts.unshift({ x: sn.x, y: sn.y });

      if (canBoost) {
        sn.len = Math.max(MIN_BOOST_LEN, sn.len - BOOST_COST * DT);
        sn.boostDropAcc += DT;
        if (sn.boostDropAcc >= BOOST_DROP_DT) {
          sn.boostDropAcc = 0;
          const tail = sn.pts[sn.pts.length - 1];
          if (tail && H.foods.length < MAX_FOOD) {
            H.foods.push({ x: api.clamp(tail.x, 12, ARENA_W - 12), y: api.clamp(tail.y, 12, ARENA_H - 12), k: 2, v: 1.5, c: colorIdx(sn.color) });
          }
        }
      } else { sn.boostDropAcc = 0; }
      trimPolyline(sn.pts, sn.len * PX_PER_LEN);
    }

    if (!H.ending) {
      // 2. Eat food pellets
      for (let i = 0; i < H.snakes.length; i++) {
        const sn = H.snakes[i];
        if (!sn.alive) continue;
        const hr = snakeRadius(sn.len);
        for (let f = H.foods.length - 1; f >= 0; f--) {
          const fd = H.foods[f];
          const eatR = hr + (fd.k === 1 ? 6.5 : fd.k === 2 ? 3.5 : 4.6) + 4.5;
          const dx = sn.x - fd.x, dy = sn.y - fd.y;
          if (dx * dx + dy * dy <= eatR * eatR) {
            sn.len = Math.min(MAX_LEN, sn.len + fd.v);
            sn.eaten += 1;
            events.push({ e: 'eat', id: sn.id, x: r1(fd.x), y: r1(fd.y), big: fd.k === 1 ? 1 : 0 });
            H.foods.splice(f, 1);
          }
        }
      }

      // 3. Replenish arena food
      H.foodTimer += DT;
      if (H.foodTimer >= 0.35) {
        H.foodTimer = 0;
        if (H.foods.length < targetFood) spawnFood(H, 1);
      }

      // 4. Simultaneous collision checks (walls + other snakes)
      const deaths = [];
      for (let i = 0; i < H.snakes.length; i++) {
        const a = H.snakes[i];
        if (!a.alive) continue;
        const rA = snakeRadius(a.len), pad = rA * 0.72;
        if (a.x < pad || a.x > ARENA_W - pad || a.y < pad || a.y > ARENA_H - pad) {
          deaths.push({ sn: a, reason: 'wall', killer: null });
          continue;
        }
        let hit = null;
        for (let j = 0; j < H.snakes.length; j++) {
          if (i === j) continue;
          const b = H.snakes[j];
          if (!b.alive) continue;
          const rB = snakeRadius(b.len), headT = (rA + rB) * 0.85;
          const hdx = a.x - b.x, hdy = a.y - b.y;
          if (hdx * hdx + hdy * hdy < headT * headT) { hit = { reason: 'head', killer: b }; break; }
          const bodyTSq = Math.pow((rA + rB) * 0.80, 2);
          for (let k = 0; k < b.pts.length - 1; k++) {
            if (distToSegSq(a.x, a.y, b.pts[k].x, b.pts[k].y, b.pts[k + 1].x, b.pts[k + 1].y) < bodyTSq) {
              hit = { reason: 'body', killer: b };
              break;
            }
          }
          if (hit) break;
        }
        if (hit) deaths.push({ sn: a, reason: hit.reason, killer: hit.killer });
      }

      for (let i = 0; i < deaths.length; i++) {
        const d = deaths[i];
        d.sn.alive = false; d.sn.boosting = false; d.sn.diedAt = H.elapsed; d.sn.deathLen = d.sn.len;
        if (d.killer) d.killer.kills += 1;
        dropBodyAsFood(H, d.sn, api);
        events.push({ e: 'die', id: d.sn.id, x: r1(d.sn.x), y: r1(d.sn.y), r: d.reason });
      }

      // 5. Round end check
      let aliveCount = 0;
      for (let i = 0; i < H.snakes.length; i++) if (H.snakes[i].alive) aliveCount++;
      const timeUp = H.elapsed >= ROUND_SEC;
      if (timeUp || (H.startPlayers >= 2 && aliveCount <= 1) || (H.startPlayers === 1 && aliveCount === 0)) {
        H.ending = true;
        const reason = timeUp ? 'time' : aliveCount === 1 ? 'last' : 'all';
        H.endTimer = api.timeout(() => hostFinishRound(api, H, reason), 750);
      }
    }
    api.broadcast(buildSnapshot(H, events));
  }

  function hostFinishRound(api, H, reason) {
    clearHostTimers(H);
    H.phase = 'result';
    const ranked = H.snakes.slice().sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (!a.alive && !b.alive) {
        const dt = (b.diedAt || 0) - (a.diedAt || 0);
        if (Math.abs(dt) > 0.01) return dt;
      }
      const lenD = (b.alive ? b.len : b.deathLen) - (a.alive ? a.len : a.deathLen);
      if (Math.abs(lenD) > 0.1) return lenD;
      return b.kills !== a.kills ? b.kills - a.kills : b.eaten - a.eaten;
    });

    const ptsTable = [3, 2, 1];
    const ranks = ranked.map((sn, idx) => {
      const pts = idx < 3 ? ptsTable[idx] : 0;
      if (pts > 0 && api.player(sn.id)) api.addScore(sn.id, pts);
      const p = api.player(sn.id);
      return {
        id: sn.id, name: p ? p.name : sn.name, avatar: p ? p.avatar : sn.avatar,
        color: sn.color, alive: sn.alive,
        survived: Math.round(sn.alive ? H.elapsed : (sn.diedAt || 0)),
        len: Math.round(sn.alive ? sn.len : sn.deathLen), kills: sn.kills, pts
      };
    });
    api.syncScores();
    H.lastEndMsg = { t: 'end', ranks, reason, solo: H.startPlayers === 1 };
    api.broadcast(H.lastEndMsg);
  }

  // ==================== CLIENT UI & RENDERING ====================
  const STYLE_TEXT = `
    .snake-wrap{display:flex;flex-direction:column;gap:8px}
    .snake-hud{display:flex;align-items:center;justify-content:space-between;gap:6px;background:rgba(15,23,42,.7);border:1px solid rgba(148,163,184,.18);border-radius:12px;padding:6px 10px}
    .snake-chips{display:flex;align-items:center;gap:5px;flex:1;overflow-x:auto;scrollbar-width:none;justify-content:center}
    .snake-chips::-webkit-scrollbar{display:none}
    .snake-chip{display:inline-flex;align-items:center;gap:3px;padding:2px 7px;border-radius:999px;font-size:.78rem;font-weight:700;background:rgba(30,41,59,.9);border:1.5px solid transparent;white-space:nowrap}
    .snake-chip.dead{opacity:.42;text-decoration:line-through}
    .snake-chip.me{box-shadow:0 0 0 1.5px #fde047}
    .snake-stage{position:relative;width:100%}
    .snake-canvas{aspect-ratio:400/350}
    .snake-overlay{position:absolute;inset:0;border-radius:16px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:18px;background:rgba(9,16,31,.76);backdrop-filter:blur(4px)}
    .snake-overlay.passthrough{background:transparent;backdrop-filter:none;pointer-events:none}
    .snake-cd-num{font-size:4.4rem;font-weight:900;color:#fde047;text-shadow:0 4px 24px rgba(250,204,21,.65),0 2px 6px rgba(0,0,0,.8);animation:snakePop .35s ease}
    @keyframes snakePop{0%{transform:scale(1.65);opacity:.2}100%{transform:scale(1);opacity:1}}
    .snake-spec-bar{position:absolute;top:8px;left:50%;transform:translateX(-50%);padding:5px 12px;border-radius:999px;font-size:.82rem;font-weight:800;background:rgba(15,23,42,.88);border:1px solid rgba(248,113,113,.6);color:#fca5a5;pointer-events:none;white-space:nowrap}
    .snake-controls{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 4px 0}
    .snake-mid{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;min-width:0}
    .snake-len-big{font-size:1.25rem;font-weight:900;color:#f8fafc}
    .snake-meter{width:100%;max-width:96px;height:8px;border-radius:999px;background:rgba(15,23,42,.8);overflow:hidden;border:1px solid rgba(148,163,184,.25)}
    .snake-meter-fill{height:100%;width:50%;border-radius:999px;background:linear-gradient(90deg,#f59e0b,#fde047);transition:width .1s linear}
    .snake-boost{display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1.15;font-size:1.45rem}
    .snake-boost span{font-size:.88rem;font-weight:800}
    .snake-boost.boosting{background:linear-gradient(135deg,#fde047,#f97316);box-shadow:0 0 28px rgba(250,204,21,.75);transform:scale(.95)}
    .snake-boost.low{opacity:.48}
    .snake-rules{font-size:.86rem;color:#cbd5e1;line-height:1.5;margin:8px 0 14px;max-width:280px}
    .snake-result-head{text-align:center;margin-bottom:10px}
    .snake-result-head h3{font-size:1.2rem;margin:0 0 4px;color:#fde68a}
    .snake-rank-meta{font-size:.76rem;color:#94a3b8;margin-left:4px}
  `;

  function buildClientUI(api, C) {
    const style = document.createElement('style');
    style.textContent = STYLE_TEXT;
    api.root.appendChild(style);

    const wrap = document.createElement('div');
    wrap.className = 'snake-wrap fg-noselect';
    wrap.innerHTML = `
      <div class="snake-hud"><span class="timer-badge" id="snake-timer">90.0초</span><div class="snake-chips" id="snake-chips"></div></div>
      <div class="snake-stage">
        <canvas class="fg-canvas snake-canvas" id="snake-canvas"></canvas>
        <div class="snake-overlay" id="snake-overlay"></div>
        <div class="snake-spec-bar hidden" id="snake-spec">💀 탈락! 관전 중...</div>
      </div>
      <div class="snake-controls hidden" id="snake-controls">
        <div id="snake-joy"></div>
        <div class="snake-mid">
          <div class="snake-len-big" id="snake-mylen">🐍 30</div>
          <div class="snake-meter"><div class="snake-meter-fill" id="snake-meter"></div></div>
          <div class="hint-text" style="margin:0;font-size:0.74rem;">부스트: 길이 소모</div>
        </div>
        <button type="button" class="fg-big-btn snake-boost" id="snake-boost">⚡<span>부스트</span></button>
      </div>
      <div class="card hidden" id="snake-result"></div>
    `;
    api.root.appendChild(wrap);

    const q = (sel) => wrap.querySelector(sel);
    C.el = {
      timer: q('#snake-timer'), chips: q('#snake-chips'), canvas: q('#snake-canvas'),
      overlay: q('#snake-overlay'), spec: q('#snake-spec'), controls: q('#snake-controls'),
      joy: q('#snake-joy'), myLen: q('#snake-mylen'), meter: q('#snake-meter'),
      boost: q('#snake-boost'), result: q('#snake-result')
    };
    C.dpr = Math.min(window.devicePixelRatio || 1, 2);
    C.el.canvas.width = ARENA_W * C.dpr;
    C.el.canvas.height = ARENA_H * C.dpr;
    C.ctx = C.el.canvas.getContext('2d');

    setupInputs(api, C);
    renderLobbyOverlay(api, C);
  }

  function setupInputs(api, C) {
    C.joyVec = { x: 0, y: 0 }; C.keys = {};
    C.boostPtr = null; C.boostTouch = false; C.boostKey = false;
    C.lastSentAng = null; C.lastSentBoost = false; C.lastSendAt = 0;

    api.joystick(C.el.joy, (v) => { C.joyVec = v; maybeSendInput(api, C, false); });

    const btn = C.el.boost;
    const setBoostUi = (on) => btn.classList.toggle('boosting', on);
    api.listen(btn, 'pointerdown', (e) => {
      e.preventDefault(); C.boostPtr = e.pointerId; C.boostTouch = true;
      try { btn.setPointerCapture(e.pointerId); } catch (_) {}
      setBoostUi(true); maybeSendInput(api, C, true);
    });
    const endBoost = (e) => {
      if (C.boostPtr !== null && e.pointerId !== undefined && e.pointerId !== C.boostPtr) return;
      C.boostPtr = null; C.boostTouch = false; setBoostUi(C.boostKey); maybeSendInput(api, C, true);
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => api.listen(btn, ev, endBoost));

    const keyMap = { ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r' };
    const isBoostKey = (c) => c === 'Space' || c === 'ShiftLeft' || c === 'ShiftRight';
    api.listen(window, 'keydown', (e) => {
      const active = C.phase === 'playing' || C.phase === 'countdown';
      if (isBoostKey(e.code)) {
        if (active) e.preventDefault();
        if (!C.boostKey) { C.boostKey = true; setBoostUi(true); maybeSendInput(api, C, true); }
      } else if (keyMap[e.code]) {
        if (active) e.preventDefault();
        C.keys[keyMap[e.code]] = true; maybeSendInput(api, C, false);
      }
    });
    api.listen(window, 'keyup', (e) => {
      if (isBoostKey(e.code)) { C.boostKey = false; setBoostUi(C.boostTouch); maybeSendInput(api, C, true); }
      else if (keyMap[e.code]) { C.keys[keyMap[e.code]] = false; maybeSendInput(api, C, false); }
    });
    api.listen(window, 'blur', () => {
      C.keys = {}; C.boostTouch = false; C.boostKey = false; C.boostPtr = null;
      setBoostUi(false); maybeSendInput(api, C, true);
    });
    api.interval(() => maybeSendInput(api, C, false), 50);
  }

  function computeInput(C) {
    let x = C.joyVec.x, y = C.joyVec.y;
    if (Math.hypot(x, y) < 0.16) {
      x = (C.keys.r ? 1 : 0) - (C.keys.l ? 1 : 0);
      y = (C.keys.d ? 1 : 0) - (C.keys.u ? 1 : 0);
    }
    return { ang: Math.hypot(x, y) >= 0.16 ? r2(Math.atan2(y, x)) : null, boost: !!(C.boostTouch || C.boostKey) };
  }

  function maybeSendInput(api, C, force) {
    if (C.phase !== 'playing' && C.phase !== 'countdown') return;
    const now = performance.now(), { ang, boost } = computeInput(C);
    const boostChanged = boost !== C.lastSentBoost;
    const angChanged = (ang === null) !== (C.lastSentAng === null) ||
      (ang !== null && C.lastSentAng !== null && Math.abs(angleDiff(C.lastSentAng, ang)) > 0.045);
    if (!force && !boostChanged && !angChanged) return;
    if (!force && !boostChanged && now - C.lastSendAt < 45) return;
    C.lastSentAng = ang; C.lastSentBoost = boost; C.lastSendAt = now;
    api.send({ t: 'in', a: ang, b: boost ? 1 : 0 });
  }

  function renderLobbyOverlay(api, C) {
    C.phase = 'idle'; C.lastChipsHtml = ''; C.lastTimerTxt = '';
    C.el.controls.classList.add('hidden'); C.el.result.classList.add('hidden'); C.el.spec.classList.add('hidden');
    C.el.timer.textContent = `${ROUND_SEC}.0초`; C.el.chips.innerHTML = '';

    const ov = C.el.overlay;
    ov.className = 'snake-overlay';
    ov.innerHTML = `
      <div style="font-size:2.5rem;margin-bottom:4px;">🐍</div>
      <div style="font-size:1.25rem;font-weight:900;">지렁이 대전</div>
      <div class="snake-rules">조이스틱으로 방향을 꺾고 먹이를 먹어 커지세요!<br />벽이나 다른 지렁이 몸에 닿으면 탈락합니다.<br />⚡ 부스트는 빠르지만 길이가 조금씩 줄어요.</div>
      ${api.isHost
        ? '<button type="button" class="btn btn-primary btn-lg" id="snake-start-btn" style="max-width:240px;">🐍 라운드 시작!</button>'
        : '<p class="status-text">방장이 시작하면 시작돼요</p>'}
    `;
    const btn = ov.querySelector('#snake-start-btn');
    if (btn) btn.onclick = () => { btn.disabled = true; api.tone(560, 0.08, 'sine', 0.12); api.send({ t: 'start' }); };
  }

  function renderResults(api, C, msg) {
    C.phase = 'result'; C.boostTouch = false; C.boostKey = false;
    C.el.boost.classList.remove('boosting');
    C.el.controls.classList.add('hidden'); C.el.spec.classList.add('hidden');
    C.el.overlay.className = 'snake-overlay hidden';

    const top = msg.ranks && msg.ranks[0];
    let title = '🏁 라운드 종료!', sub = '';
    if (top) {
      const who = `${api.escape(top.avatar)} ${api.escape(top.name)}`;
      if (msg.solo) { title = top.alive ? '🎉 90초 완주 성공!' : '🐍 연습 종료!'; sub = `최종 길이 ${top.len} · ${top.survived}초 생존`; }
      else if (msg.reason === 'last') { title = `🏆 ${who} 최후의 생존!`; sub = `최종 길이 ${top.len}`; }
      else if (msg.reason === 'time') { title = `⏱ 시간 종료! ${who} 1등!`; sub = `생존 + 최고 길이 ${top.len}`; }
      else { title = `💥 전원 탈락! ${who} 1등!`; sub = `길이 ${top.len}`; }
    }

    const medals = ['🥇', '🥈', '🥉'];
    const itemsHtml = (msg.ranks || []).map((r, i) => {
      const stat = r.alive ? '생존' : `${r.survived}초`, killTxt = r.kills > 0 ? ` · 💥${r.kills}` : '';
      return `<li class="rank-item"><span>${medals[i] || `${i + 1}위`} <span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${api.escape(r.color)};margin:0 3px;"></span>${api.escape(r.avatar)} ${api.escape(r.name)}<span class="snake-rank-meta">(${stat} · 길이 ${r.len}${killTxt})</span></span><span class="rank-val">${r.pts > 0 ? `+${r.pts}점` : ''}</span></li>`;
    }).join('');

    const res = C.el.result;
    res.classList.remove('hidden');
    res.innerHTML = `
      <div class="snake-result-head"><h3>${title}</h3><div class="hint-text" style="margin:0;">${sub}</div></div>
      <ul class="rank-list">${itemsHtml}</ul>
      ${api.isHost
        ? '<button type="button" class="btn btn-primary btn-lg mt-12" id="snake-again-btn">🔄 다음 라운드 시작</button>'
        : '<p class="hint-text mt-12">방장이 다음 라운드를 시작할 때까지 기다려 주세요</p>'}
    `;
    const again = res.querySelector('#snake-again-btn');
    if (again) again.onclick = () => { again.disabled = true; api.tone(560, 0.08, 'sine', 0.12); api.send({ t: 'start' }); };
    api.fanfare();
  }

  function updateHud(api, C, snap) {
    if (!snap) return;
    const tTxt = `${Number(snap.tm || 0).toFixed(1)}초`;
    if (tTxt !== C.lastTimerTxt) { C.lastTimerTxt = tTxt; C.el.timer.textContent = tTxt; }

    let me = null;
    const html = (snap.s || []).map((sn) => {
      const p = api.player(sn.id), isMe = sn.id === api.myId;
      if (isMe) me = sn;
      return `<span class="snake-chip${sn.a ? '' : ' dead'}${isMe ? ' me' : ''}" style="border-color:${api.colorOf(sn.id)};">${api.escape(p ? p.avatar : '🐍')} ${sn.len}</span>`;
    }).join('');
    if (html !== C.lastChipsHtml) { C.lastChipsHtml = html; C.el.chips.innerHTML = html; }

    if (me) {
      C.el.myLen.textContent = `🐍 ${me.len}`;
      C.el.meter.style.width = `${api.clamp(((me.len - MIN_BOOST_LEN) / (100 - MIN_BOOST_LEN)) * 100, 0, 100)}%`;
      C.el.boost.classList.toggle('low', me.len <= MIN_BOOST_LEN || !me.a);
      if (!me.a && C.phase === 'playing') {
        C.el.spec.textContent = '💀 탈락! 관전 중...';
        C.el.spec.classList.remove('hidden');
      } else { C.el.spec.classList.add('hidden'); }
    } else if (C.phase === 'playing') {
      C.el.spec.textContent = '👀 관전 중... 다음 라운드에 참여해요!';
      C.el.spec.classList.remove('hidden');
    }
  }

  function spawnParticles(C, x, y, color, count, speedScale) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2, spd = (25 + Math.random() * 85) * (speedScale || 1);
      C.particles.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, r: 2 + Math.random() * 3, color, life: 0.35 + Math.random() * 0.35, age: 0 });
    }
    if (C.particles.length > 140) C.particles.splice(0, C.particles.length - 140);
  }

  function handleEvents(api, C, events) {
    if (!events || events.length === 0) return;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i], col = api.colorOf(ev.id);
      if (ev.e === 'eat') {
        spawnParticles(C, ev.x, ev.y, ev.big ? '#fde047' : col, ev.big ? 8 : 4, ev.big ? 1.1 : 0.7);
        if (ev.id === api.myId) {
          if (ev.big) api.tone(820, 0.08, 'triangle', 0.1);
          else api.tone(600 + Math.random() * 140, 0.045, 'sine', 0.065);
        }
      } else if (ev.e === 'die') {
        spawnParticles(C, ev.x, ev.y, col, 22, 1.4);
        spawnParticles(C, ev.x, ev.y, '#ffffff', 8, 1.0);
        C.rings.push({ x: ev.x, y: ev.y, r: 8, maxR: 54, color: col, age: 0, life: 0.45 });
        const p = api.player(ev.id);
        C.popups.push({ x: ev.x, y: ev.y - 10, text: p ? `${p.avatar} 탈락!` : '💀 탈락!', color: '#fca5a5', age: 0, life: 1.1 });
        if (ev.id === api.myId) { C.shake = 10; api.buzzer(); }
        else { C.shake = Math.max(C.shake, 4.5); api.tone(240, 0.14, 'sawtooth', 0.07); }
      }
    }
  }

  function dot(ctx, x, y, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSmoothBody(ctx, pts, rad, color, boosting) {
    if (pts.length < 2) return;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const strokeBody = (style, width) => {
      ctx.strokeStyle = style; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      if (pts.length === 2) ctx.lineTo(pts[1].x, pts[1].y);
      else {
        for (let i = 1; i < pts.length - 1; i++) {
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) * 0.5, (pts[i].y + pts[i + 1].y) * 0.5);
        }
        ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      }
      ctx.stroke();
    };
    if (boosting) strokeBody('rgba(253,224,71,0.36)', rad * 2 + 8);
    strokeBody('rgba(2,6,23,0.65)', rad * 2 + 3);
    strokeBody(color, rad * 2);
    strokeBody(boosting ? 'rgba(254,249,195,0.45)' : 'rgba(255,255,255,0.22)', rad * 0.78);
    for (let i = 2; i < pts.length - 1; i += 2) dot(ctx, pts[i].x, pts[i].y, rad * 0.28, 'rgba(255,255,255,0.18)');
  }

  function renderFrame(api, C, now) {
    const ctx = C.ctx;
    if (!ctx) return;
    const dt = C.lastRaf ? Math.min(0.05, (now - C.lastRaf) / 1000) : 0.016;
    C.lastRaf = now;
    ctx.setTransform(C.dpr, 0, 0, C.dpr, 0, 0);

    // Background, screen shake & grid
    ctx.fillStyle = '#09101f';
    ctx.fillRect(0, 0, ARENA_W, ARENA_H);
    if (C.shake > 0.1) {
      ctx.translate((Math.random() - 0.5) * C.shake, (Math.random() - 0.5) * C.shake);
      C.shake *= Math.pow(0.02, dt);
    } else { C.shake = 0; }

    ctx.strokeStyle = 'rgba(148,163,184,0.07)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = 25; x < ARENA_W; x += 25) { ctx.moveTo(x, 0); ctx.lineTo(x, ARENA_H); }
    for (let y = 25; y < ARENA_H; y += 25) { ctx.moveTo(0, y); ctx.lineTo(ARENA_W, y); }
    ctx.stroke();

    const snap = C.currSnap, prev = C.prevSnap;
    const alpha = snap ? api.clamp((now - C.snapAt) / TICK_MS, 0, 1) : 1;

    // Arena wall border (pulses red when my snake approaches a wall)
    let nearWall = false;
    if (snap && snap.s && C.phase === 'playing') {
      const mySn = snap.s.find((s) => s.id === api.myId && s.a && s.p && s.p.length >= 2);
      if (mySn && (mySn.p[0] < 34 || mySn.p[0] > ARENA_W - 34 || mySn.p[1] < 34 || mySn.p[1] > ARENA_H - 34)) nearWall = true;
    }
    ctx.strokeStyle = nearWall ? `rgba(244,63,94,${0.55 + 0.35 * Math.sin(now * 0.018)})` : 'rgba(56,189,248,0.38)';
    ctx.lineWidth = nearWall ? 5 : 3;
    ctx.strokeRect(1.5, 1.5, ARENA_W - 3, ARENA_H - 3);

    // Food pellets
    if (snap && snap.f) {
      const f = snap.f;
      for (let i = 0; i < f.length; i += 4) {
        const fx = f[i], fy = f[i + 1], fk = f[i + 2], fc = f[i + 3];
        const col = fk === 1 || fk === 2 ? PLAYER_COLORS[fc % PLAYER_COLORS.length] : FOOD_COLORS[fc % FOOD_COLORS.length];
        const rad = (fk === 1 ? 6.2 : fk === 2 ? 3.2 : 4.4) * (1 + 0.14 * Math.sin(now * 0.006 + fx * 0.1 + fy * 0.1));
        if (fk === 1) dot(ctx, fx, fy, rad + 3.5, 'rgba(253,224,71,0.28)');
        dot(ctx, fx, fy, rad, col);
        dot(ctx, fx - rad * 0.3, fy - rad * 0.3, rad * 0.32, 'rgba(255,255,255,0.65)');
      }
    }

    // Current longest alive snake (for crown)
    let leaderId = null, maxLen = -1;
    if (snap && snap.s && snap.s.length >= 2) {
      for (let i = 0; i < snap.s.length; i++) {
        if (snap.s[i].a && snap.s[i].len > maxLen) { maxLen = snap.s[i].len; leaderId = snap.s[i].id; }
      }
    }

    // Snakes (my snake drawn last on top)
    if (snap && snap.s) {
      const prevMap = {};
      if (prev && prev.s) for (let i = 0; i < prev.s.length; i++) prevMap[prev.s[i].id] = prev.s[i];
      const ordered = snap.s.slice().sort((a, b) => (a.id === api.myId ? 1 : b.id === api.myId ? -1 : 0));

      for (let i = 0; i < ordered.length; i++) {
        const sn = ordered[i];
        if (!sn.a || !sn.p || sn.p.length < 2) continue;
        const psn = prevMap[sn.id], pts = [];
        const pCount = Math.floor(sn.p.length / 2);
        const prevCount = psn && psn.a && psn.p ? Math.floor(psn.p.length / 2) : 0;
        for (let k = 0; k < pCount; k++) {
          const cx = sn.p[k * 2], cy = sn.p[k * 2 + 1];
          if (k < prevCount && Math.hypot(cx - psn.p[k * 2], cy - psn.p[k * 2 + 1]) < 42) {
            pts.push({ x: psn.p[k * 2] + (cx - psn.p[k * 2]) * alpha, y: psn.p[k * 2 + 1] + (cy - psn.p[k * 2 + 1]) * alpha });
          } else { pts.push({ x: cx, y: cy }); }
        }

        const col = api.colorOf(sn.id), rad = snakeRadius(sn.len), head = pts[0];
        const isMe = sn.id === api.myId, p = api.player(sn.id);
        const avatar = p ? p.avatar : '🐍', name = p ? p.name : '';
        if (sn.b && Math.random() < 0.35 && pts.length > 1) {
          const tail = pts[pts.length - 1];
          spawnParticles(C, tail.x, tail.y, '#fde047', 1, 0.35);
        }
        drawSmoothBody(ctx, pts, rad, col, !!sn.b);

        if (C.phase === 'countdown' && isMe) {
          const localAng = computeInput(C).ang, aim = localAng !== null ? localAng : sn.ang;
          const ax = head.x + Math.cos(aim) * (rad + 20), ay = head.y + Math.sin(aim) * (rad + 20);
          ctx.save(); ctx.strokeStyle = '#fde047'; ctx.lineWidth = 2.5; ctx.setLineDash([4, 3]);
          ctx.beginPath(); ctx.moveTo(head.x + Math.cos(aim) * (rad + 4), head.y + Math.sin(aim) * (rad + 4));
          ctx.lineTo(ax, ay); ctx.stroke(); ctx.setLineDash([]);
          dot(ctx, ax, ay, 3.5, '#fde047'); ctx.restore();
        }

        const headR = rad * 1.24;
        dot(ctx, head.x + Math.cos(sn.ang) * (headR + 3.5), head.y + Math.sin(sn.ang) * (headR + 3.5), 2.8, isMe ? '#fde047' : '#ffffff');
        dot(ctx, head.x, head.y, headR, col);
        ctx.lineWidth = isMe ? 2.6 : 1.8;
        ctx.strokeStyle = isMe ? '#fde047' : 'rgba(255,255,255,0.85)';
        ctx.stroke();

        ctx.font = `${Math.round(headR * 1.45)}px sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(avatar, head.x, head.y + 0.5);
        if (sn.id === leaderId && C.phase === 'playing') {
          ctx.font = '12px sans-serif'; ctx.fillText('👑', head.x, head.y - headR - 8);
        }
        if (name) {
          ctx.font = '700 10px sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(2,6,23,0.85)';
          ctx.strokeText(name, head.x, head.y + headR + 10);
          ctx.fillStyle = isMe ? '#fef08a' : '#e2e8f0';
          ctx.fillText(name, head.x, head.y + headR + 10);
        }
      }
    }

    // Effects: shockwave rings, particles, floating popups
    for (let i = C.rings.length - 1; i >= 0; i--) {
      const rg = C.rings[i]; rg.age += dt;
      if (rg.age >= rg.life) { C.rings.splice(i, 1); continue; }
      const t = rg.age / rg.life;
      ctx.save(); ctx.globalAlpha = 1 - t; ctx.strokeStyle = rg.color; ctx.lineWidth = 3 * (1 - t) + 1;
      ctx.beginPath(); ctx.arc(rg.x, rg.y, rg.r + (rg.maxR - rg.r) * t, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    for (let i = C.particles.length - 1; i >= 0; i--) {
      const pt = C.particles[i]; pt.age += dt;
      if (pt.age >= pt.life) { C.particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 0.94; pt.vy *= 0.94;
      ctx.save(); ctx.globalAlpha = 1 - pt.age / pt.life;
      dot(ctx, pt.x, pt.y, pt.r * (1 - pt.age / pt.life * 0.5), pt.color); ctx.restore();
    }
    for (let i = C.popups.length - 1; i >= 0; i--) {
      const pp = C.popups[i]; pp.age += dt;
      if (pp.age >= pp.life) { C.popups.splice(i, 1); continue; }
      const t = pp.age / pp.life;
      ctx.save(); ctx.globalAlpha = 1 - t; ctx.font = '800 13px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(2,6,23,0.9)'; ctx.strokeText(pp.text, pp.x, pp.y - t * 24);
      ctx.fillStyle = pp.color; ctx.fillText(pp.text, pp.x, pp.y - t * 24); ctx.restore();
    }
  }

  // ==================== PLUGIN REGISTRATION ====================
  window.registerGame({
    id: 'snake', title: '지렁이 대전', emoji: '🐍', desc: '먹고 커지는 생존전', minPlayers: 1,

    hostStart(api, H) {
      H.phase = 'idle'; H.snakes = []; H.foods = []; H.inputs = {}; H.elapsed = 0; H.lastEndMsg = null;
      api.broadcast({ t: 'lobby' });
    },

    hostInput(api, H, senderId, data) {
      if (!data || !data.t) return;
      if (data.t === 'start') {
        if (senderId === api.myId && (H.phase === 'idle' || H.phase === 'result')) hostStartRound(api, H);
      } else if (data.t === 'in') {
        if (!H.inputs) H.inputs = {};
        const ang = typeof data.a === 'number' && Number.isFinite(data.a) ? normAngle(data.a) : null;
        H.inputs[senderId] = { ang, boost: !!data.b };
      }
    },

    hostPlayerJoined(api, H, playerId) {
      if (H.phase === 'idle') api.sendTo(playerId, { t: 'lobby' });
      else if (H.phase === 'result' && H.lastEndMsg) api.sendTo(playerId, H.lastEndMsg);
      else if (H.phase === 'countdown' || H.phase === 'playing') api.sendTo(playerId, buildSnapshot(H, null));
    },

    hostPlayerLeft(api, H, playerId) {
      if (H.inputs) delete H.inputs[playerId];
      if (!H.snakes || H.phase !== 'playing' || H.ending) return;
      const sn = H.snakes.find((s) => s.id === playerId);
      if (sn && sn.alive) {
        sn.alive = false; sn.boosting = false; sn.diedAt = H.elapsed; sn.deathLen = sn.len;
        dropBodyAsFood(H, sn, api);
      }
    },

    hostStop(api, H) { clearHostTimers(H); },

    clientEnter(api, C) {
      C.phase = 'idle'; C.prevSnap = null; C.currSnap = null; C.snapAt = 0;
      C.particles = []; C.rings = []; C.popups = []; C.shake = 0; C.lastRaf = 0;
      C.goHideTimer = null; C.lastChipsHtml = ''; C.lastTimerTxt = '';
      buildClientUI(api, C);
      api.raf((t) => renderFrame(api, C, t));
    },

    clientMessage(api, C, data) {
      if (!data || !data.t) return;
      if (data.t === 'lobby') { C.prevSnap = null; C.currSnap = null; renderLobbyOverlay(api, C); return; }

      if (data.t === 'cd' || data.t === 'go') {
        if (C.goHideTimer) { clearTimeout(C.goHideTimer); C.goHideTimer = null; }
        const isCd = data.t === 'cd', prevPhase = C.phase;
        const inRound = !!(data.snap && data.snap.s && data.snap.s.some((s) => s.id === api.myId));
        C.phase = isCd ? 'countdown' : 'playing';
        if (prevPhase !== 'countdown') { C.lastSentAng = null; C.lastSentBoost = false; }
        C.el.result.classList.add('hidden');
        C.el.controls.classList.toggle('hidden', !inRound);
        C.el.spec.classList.add('hidden');
        C.prevSnap = isCd ? data.snap : (C.currSnap || data.snap);
        C.currSnap = data.snap; C.snapAt = performance.now();
        updateHud(api, C, data.snap);
        maybeSendInput(api, C, false);
        C.el.overlay.className = 'snake-overlay passthrough';
        if (isCd) {
          C.el.overlay.innerHTML = `<div class="snake-cd-num">${api.escape(String(data.n))}</div>`;
          api.tone(440, 0.09, 'sine', 0.12);
        } else {
          C.el.overlay.innerHTML = '<div class="snake-cd-num" style="color:#4ade80;font-size:3.4rem;">시작!</div>';
          api.tone(880, 0.18, 'triangle', 0.16);
          C.goHideTimer = api.timeout(() => { if (C.phase === 'playing') C.el.overlay.className = 'snake-overlay hidden'; }, 650);
        }
        return;
      }

      if (data.t === 'st') {
        if (C.phase === 'idle') {
          C.phase = 'playing';
          C.el.overlay.className = 'snake-overlay hidden';
          C.el.result.classList.add('hidden');
          C.el.controls.classList.add('hidden');
        }
        C.prevSnap = C.currSnap || data; C.currSnap = data; C.snapAt = performance.now();
        updateHud(api, C, data);
        handleEvents(api, C, data.ev);
      } else if (data.t === 'end') {
        if (C.goHideTimer) { clearTimeout(C.goHideTimer); C.goHideTimer = null; }
        renderResults(api, C, data);
      }
    },

    clientLeave(api, C) {
      if (C.goHideTimer) { clearTimeout(C.goHideTimer); C.goHideTimer = null; }
    }
  });
})();
