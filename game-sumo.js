(() => {
  'use strict';

  // ==================== CONSTANTS ====================
  const SIZE = 400, CX = 200, CY = 200;
  const RING_START_R = 172, RING_MIN_R = 54, SHRINK_DELAY = 20, SHRINK_RATE = 4.2;
  const TICK_MS = 33, DT = 1 / 30;
  const ACCEL = 425, FRICTION = 0.922, MAX_SPEED = 520;
  const DASH_CD = 2.0, DASH_IMPULSE = 315, DASH_ACTIVE = 0.30;
  const COUNTDOWN_SEC = 3.0, ENDING_SEC = 0.85, FALL_DUR = 0.75, HIT_ATTRIB_SEC = 2.6;

  const r1 = (n) => Math.round(n * 10) / 10;

  // ==================== HOST LOGIC ====================
  function createBall(api, p, idx, total, offset) {
    const ang = offset + (Math.PI * 2 * idx) / Math.max(1, total);
    const spawnR = total <= 2 ? 78 : Math.min(108, RING_START_R * 0.56);
    return {
      id: p.id, name: p.name || '가족', avatar: p.avatar || '🙂', color: api.colorOf(p.id),
      x: CX + Math.cos(ang) * spawnR, y: CY + Math.sin(ang) * spawnR, vx: 0, vy: 0,
      r: total >= 6 ? 19 : 22, fx: -Math.cos(ang), fy: -Math.sin(ang), ix: 0, iy: 0,
      alive: true, dashCd: 0, dashTimer: 0, lastHitBy: null, lastHitTime: 0
    };
  }

  function setupRoundBalls(api, H) {
    const players = api.players;
    const offset = Math.random() * Math.PI * 2;
    H.balls = {}; H.order = []; H.elimOrder = []; H.kos = {};
    H.ringR = RING_START_R; H.elapsed = 0; H.tickCount = 0;
    H.shrinkingNotified = false; H.pendingEvents = [];
    players.forEach((p, i) => {
      H.balls[p.id] = createBall(api, p, i, players.length, offset);
      H.order.push(p.id);
      H.kos[p.id] = 0;
    });
  }

  function buildSnapshot(H, events, includeMeta) {
    const ps = [];
    for (let i = 0; i < H.order.length; i++) {
      const b = H.balls[H.order[i]];
      if (!b) continue;
      ps.push([
        b.id, r1(b.x), r1(b.y), r1(b.vx), r1(b.vy),
        b.alive ? 1 : 0, r1(b.dashCd), b.dashTimer > 0 ? 1 : 0, r1(b.r), r1(b.fx), r1(b.fy)
      ]);
    }
    const msg = {
      t: 's', ph: H.phase, rn: H.round, r: r1(H.ringR),
      el: r1(H.elapsed), cd: r1(Math.max(0, H.countdown)), ps
    };
    if (includeMeta) {
      const meta = {};
      H.order.forEach((id) => { const b = H.balls[id]; if (b) meta[id] = [b.name, b.avatar, b.color]; });
      msg.m = meta;
    }
    if (events && events.length > 0) msg.ev = events;
    return msg;
  }

  function startCountdown(api, H) {
    if (api.players.length < 2) { api.toast('최소 2명이 필요해요!'); return; }
    H.round = (H.round || 0) + 1;
    H.phase = 'countdown';
    H.countdown = COUNTDOWN_SEC;
    H.lastCdInt = Math.ceil(COUNTDOWN_SEC);
    H.result = null;
    setupRoundBalls(api, H);
    api.broadcast(buildSnapshot(H, [{ k: 'cd', n: H.lastCdInt }], true));
  }

  function clampSpeed(b) {
    const spd = Math.hypot(b.vx, b.vy);
    if (spd > MAX_SPEED) { b.vx = (b.vx / spd) * MAX_SPEED; b.vy = (b.vy / spd) * MAX_SPEED; }
  }

  function triggerDash(H, b) {
    if (!b || !b.alive || b.dashCd > 0) return;
    let dx = b.ix, dy = b.iy;
    const mag = Math.hypot(dx, dy);
    if (mag > 0.15) {
      dx /= mag; dy /= mag;
    } else {
      const spd = Math.hypot(b.vx, b.vy);
      if (spd > 15) { dx = b.vx / spd; dy = b.vy / spd; }
      else { const fm = Math.hypot(b.fx, b.fy) || 1; dx = b.fx / fm; dy = b.fy / fm; }
    }
    b.vx += dx * DASH_IMPULSE; b.vy += dy * DASH_IMPULSE;
    clampSpeed(b);
    b.fx = dx; b.fy = dy; b.dashCd = DASH_CD; b.dashTimer = DASH_ACTIVE;
    H.pendingEvents.push({ k: 'dash', id: b.id, x: r1(b.x), y: r1(b.y), dx: r1(dx), dy: r1(dy) });
  }

  function resolveCollisions(H, events) {
    const alive = H.order.map((id) => H.balls[id]).filter((b) => b && b.alive);
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        const a = alive[i], b = alive[j];
        let dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
        const minDist = a.r + b.r;
        if (dist >= minDist) continue;
        if (dist < 0.001) { dx = 1; dy = 0; dist = 1; }
        const nx = dx / dist, ny = dy / dist;
        const overlap = (minDist - dist) * 0.5;
        a.x -= nx * overlap; a.y -= ny * overlap;
        b.x += nx * overlap; b.y += ny * overlap;

        const rvn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        const aDash = a.dashTimer > 0 && (a.vx * nx + a.vy * ny) > 30;
        const bDash = b.dashTimer > 0 && (b.vx * -nx + b.vy * -ny) > 30;
        if (rvn < 0 || aDash || bDash) {
          const jImp = rvn < 0 ? -(1 + 0.96) * rvn * 0.5 : 0;
          const baseKick = rvn < -25 ? 24 : 0;
          let pushA = jImp + baseKick, pushB = jImp + baseKick;
          if (aDash && !bDash) { pushB += 190; pushA *= 0.42; a.dashTimer = 0; }
          else if (bDash && !aDash) { pushA += 190; pushB *= 0.42; b.dashTimer = 0; }
          else if (aDash && bDash) { pushA += 155; pushB += 155; a.dashTimer = 0; b.dashTimer = 0; }

          a.vx -= nx * pushA; a.vy -= ny * pushA;
          b.vx += nx * pushB; b.vy += ny * pushB;
          clampSpeed(a); clampSpeed(b);
          a.lastHitBy = b.id; a.lastHitTime = H.elapsed;
          b.lastHitBy = a.id; b.lastHitTime = H.elapsed;

          const power = Math.min(1, (Math.abs(rvn) + (aDash || bDash ? 190 : 0)) / 320);
          if (power > 0.14 || aDash || bDash) {
            events.push({ k: 'hit', x: r1((a.x + b.x) * 0.5), y: r1((a.y + b.y) * 0.5), p: r1(power), c: aDash && bDash ? 1 : 0 });
          }
        }
      }
    }
  }

  function finishRound(api, H) {
    H.phase = 'result';
    const aliveIds = H.order.filter((id) => H.balls[id] && H.balls[id].alive);
    const ranked = aliveIds.concat(H.elimOrder.slice().reverse());
    const seen = new Set(), finalOrder = [];
    ranked.forEach((id) => { if (!seen.has(id) && H.balls[id]) { seen.add(id); finalOrder.push(id); } });

    const rows = finalOrder.map((id, idx) => {
      const b = H.balls[id];
      const pts = idx === 0 ? 3 : idx === 1 ? 1 : 0;
      if (pts > 0 && api.player(id)) api.addScore(id, pts);
      return { id, name: b.name, avatar: b.avatar, color: b.color, pts, ko: H.kos[id] || 0 };
    });
    api.syncScores();

    H.result = { t: 'res', rn: H.round, rows };
    api.broadcast(buildSnapshot(H, [], true));
    api.broadcast(H.result);
  }

  function hostTick(api, H) {
    if (H.phase === 'ready' || H.phase === 'result') return;
    H.tickCount = (H.tickCount || 0) + 1;
    const sendMeta = H.tickCount % 30 === 1;
    const events = H.pendingEvents.length ? H.pendingEvents.splice(0) : [];

    if (H.phase === 'countdown') {
      H.countdown -= DT;
      H.order.forEach((id) => {
        const b = H.balls[id];
        if (!b || !b.alive) return;
        const m = Math.hypot(b.ix, b.iy);
        if (m > 0.15) { b.fx = b.ix / m; b.fy = b.iy / m; }
      });
      const curInt = Math.ceil(H.countdown);
      if (curInt < H.lastCdInt && curInt > 0) { H.lastCdInt = curInt; events.push({ k: 'cd', n: curInt }); }
      if (H.countdown <= 0) { H.phase = 'play'; H.countdown = 0; events.push({ k: 'go' }); }
      api.broadcast(buildSnapshot(H, events, sendMeta));
      return;
    }

    if (H.phase === 'ending') {
      H.endingTimer -= DT;
      H.order.forEach((id) => {
        const b = H.balls[id];
        if (!b) return;
        b.vx *= 0.9; b.vy *= 0.9; b.x += b.vx * DT; b.y += b.vy * DT;
      });
      api.broadcast(buildSnapshot(H, events, false));
      if (H.endingTimer <= 0) finishRound(api, H);
      return;
    }

    H.elapsed += DT;
    if (H.elapsed >= SHRINK_DELAY) {
      if (!H.shrinkingNotified) { H.shrinkingNotified = true; events.push({ k: 'shrink' }); }
      H.ringR = Math.max(RING_MIN_R, H.ringR - SHRINK_RATE * DT);
    }

    H.order.forEach((id) => {
      const b = H.balls[id];
      if (!b) return;
      if (b.dashCd > 0) b.dashCd = Math.max(0, b.dashCd - DT);
      if (b.dashTimer > 0) b.dashTimer = Math.max(0, b.dashTimer - DT);
      if (b.alive) {
        const mag = Math.hypot(b.ix, b.iy);
        let ax = b.ix, ay = b.iy;
        if (mag > 1) { ax /= mag; ay /= mag; }
        if (mag > 0.15) { const n = mag > 1 ? 1 : mag; b.fx = ax / n; b.fy = ay / n; }
        b.vx = (b.vx + ax * ACCEL * DT) * FRICTION;
        b.vy = (b.vy + ay * ACCEL * DT) * FRICTION;
        clampSpeed(b);
      } else {
        b.vx *= 0.92; b.vy *= 0.92;
      }
      b.x += b.vx * DT; b.y += b.vy * DT;
    });

    resolveCollisions(H, events);

    const newlyOut = [];
    H.order.forEach((id) => {
      const b = H.balls[id];
      if (!b || !b.alive) return;
      const dist = Math.hypot(b.x - CX, b.y - CY);
      if (dist > H.ringR) newlyOut.push({ b, dist });
    });
    newlyOut.sort((a, b) => b.dist - a.dist);
    newlyOut.forEach(({ b }) => {
      b.alive = false;
      H.elimOrder.push(b.id);
      let killerName = '';
      if (b.lastHitBy && H.balls[b.lastHitBy] && (H.elapsed - b.lastHitTime) <= HIT_ATTRIB_SEC) {
        H.kos[b.lastHitBy] = (H.kos[b.lastHitBy] || 0) + 1;
        killerName = H.balls[b.lastHitBy].name;
      }
      events.push({ k: 'out', id: b.id, name: b.name, avatar: b.avatar, by: killerName, x: r1(b.x), y: r1(b.y) });
    });

    const aliveCount = H.order.reduce((n, id) => n + (H.balls[id] && H.balls[id].alive ? 1 : 0), 0);
    if (aliveCount <= 1 && H.order.length >= 2) { H.phase = 'ending'; H.endingTimer = ENDING_SEC; }
    api.broadcast(buildSnapshot(H, events, sendMeta));
  }

  // ==================== CLIENT STYLES & EFFECTS ====================
  const STYLE_CSS = [
    '.sumo-hud{display:flex;align-items:center;justify-content:space-between;gap:6px}',
    '.sumo-hud-left{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
    '.sumo-tilt-btn{font-size:.78rem;padding:6px 10px;border-radius:999px;border:1px solid rgba(148,163,184,.28);background:rgba(15,23,42,.65);color:#cbd5e1;font-weight:700;cursor:pointer}',
    '.sumo-tilt-btn.active{border-color:#34d399;background:rgba(16,185,129,.22);color:#6ee7b7}',
    '.sumo-stage{position:relative;width:100%;max-width:344px;margin:0 auto;aspect-ratio:1/1}',
    '.sumo-canvas{width:100%;height:100%;display:block}',
    '.sumo-overlay{position:absolute;inset:8px;border-radius:14px;background:rgba(11,18,32,.88);backdrop-filter:blur(8px);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;text-align:center;gap:10px;overflow-y:auto;border:1px solid rgba(148,163,184,.22)}',
    '.sumo-overlay h3{margin:0;font-size:1.22rem;font-weight:900}',
    '.sumo-overlay-sub{margin:0;font-size:.86rem;color:#cbd5e1;line-height:1.45}',
    '.sumo-rank-list{width:100%;margin:2px 0;gap:6px}',
    '.sumo-rank-list .rank-item{padding:7px 10px;font-size:.88rem}',
    '.sumo-controls{display:flex;align-items:center;justify-content:space-between;padding:4px 10px 0;gap:12px}',
    '.sumo-ctrl-col{display:flex;flex-direction:column;align-items:center;gap:4px}',
    '.sumo-dash-btn{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1.1;transition:transform .08s ease}',
    '.sumo-dash-btn.cooling{background:linear-gradient(135deg,#334155,#1e293b);box-shadow:0 4px 12px rgba(0,0,0,.35);color:#cbd5e1}',
    '.sumo-dash-btn.ready{box-shadow:0 0 22px rgba(245,158,11,.55)}',
    '.sumo-dash-sub{font-size:.72rem;font-weight:700;opacity:.9;margin-top:2px}',
    '.sumo-ctrl-label{font-size:.74rem;color:#94a3b8;font-weight:600}',
    '.sumo-spec-pill{position:absolute;top:10px;left:50%;transform:translateX(-50%);padding:4px 12px;border-radius:999px;background:rgba(15,23,42,.84);border:1px solid rgba(251,191,36,.45);color:#fde68a;font-size:.78rem;font-weight:700;pointer-events:none;white-space:nowrap}'
  ].join('');

  function fillPill(ctx, x, y, w, h, rad) {
    const r = Math.min(rad, h * 0.5, w * 0.5);
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
    ctx.fill();
  }

  function spawnParticles(C, x, y, color, count, sMin, sMax, szMin, szMax) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = sMin + Math.random() * (sMax - sMin);
      const life = 0.28 + Math.random() * 0.32;
      C.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life, maxLife: life, color, size: szMin + Math.random() * (szMax - szMin) });
    }
  }

  function addCallout(C, text, color) {
    C.callouts.push({ text, color: color || '#fde68a', y: 66, life: 1.5, maxLife: 1.5 });
    if (C.callouts.length > 3) C.callouts.shift();
  }

  function handleEvents(api, C, events) {
    if (!events || !events.length) return;
    events.forEach((ev) => {
      if (ev.k === 'cd') {
        api.tone(440, 0.09, 'sine', 0.12);
        C.cdPop = 1.0; C.cdText = String(ev.n);
      } else if (ev.k === 'go') {
        api.tone(880, 0.2, 'triangle', 0.16);
        C.cdPop = 1.0; C.cdText = '시작!'; C.goFlash = 0.8; C.shake = Math.max(C.shake, 5);
      } else if (ev.k === 'dash') {
        const col = (C.meta[ev.id] && C.meta[ev.id][2]) || api.colorOf(ev.id);
        api.tone(ev.id === api.myId ? 520 : 380, 0.09, 'sawtooth', 0.08);
        spawnParticles(C, ev.x - ev.dx * 12, ev.y - ev.dy * 12, col, 10, 40, 145, 3, 6);
        C.rings.push({ x: ev.x, y: ev.y, r: 16, maxR: 46, color: '#fbbf24', life: 0.26, maxLife: 0.26 });
      } else if (ev.k === 'hit') {
        const p = ev.p || 0.4;
        api.tone(130 + p * 140, 0.08 + p * 0.06, ev.c ? 'square' : 'triangle', 0.1 + p * 0.08);
        spawnParticles(C, ev.x, ev.y, ev.c ? '#fde047' : '#ffffff', ev.c ? 18 : 10, 55, 195 * (0.6 + p), 2.5, 5.5);
        C.rings.push({ x: ev.x, y: ev.y, r: 8, maxR: 32 + p * 36, color: ev.c ? '#f59e0b' : '#e2e8f0', life: 0.25, maxLife: 0.25 });
        C.shake = Math.max(C.shake, ev.c ? 11 : 3 + p * 7);
      } else if (ev.k === 'out') {
        api.buzzer();
        const col = (C.meta[ev.id] && C.meta[ev.id][2]) || '#f87171';
        spawnParticles(C, ev.x, ev.y, col, 20, 60, 190, 3, 7);
        C.rings.push({ x: ev.x, y: ev.y, r: 12, maxR: 62, color: '#ef4444', life: 0.4, maxLife: 0.4 });
        C.shake = Math.max(C.shake, 9);
        addCallout(C, ev.by ? `💥 ${ev.by} ➔ ${ev.avatar || ''}${ev.name} 아웃!` : `💥 ${ev.avatar || ''}${ev.name} 링 아웃!`, '#fca5a5');
      } else if (ev.k === 'shrink') {
        api.tone(320, 0.14, 'sawtooth', 0.1);
        addCallout(C, '🔥 링이 줄어들고 있어요!', '#fbbf24');
      }
    });
  }

  function renderOverlay(api, C) {
    const ov = C.el.overlay;
    if (C.phase === 'ready') {
      ov.classList.remove('hidden');
      ov.innerHTML = `<h3>🥋 스모 아레나</h3>
        <p class="sumo-overlay-sub">상대를 원 밖으로 밀어내세요!<br/>20초 뒤부터 링이 점점 좁아져요.</p>
        ${api.isHost ? '<button type="button" class="btn btn-primary btn-lg sumo-start-btn">라운드 시작! 🥋</button>'
          : '<p class="hint-text">방장이 시작하면 시작돼요</p>'}`;
      const btn = ov.querySelector('.sumo-start-btn');
      if (btn) btn.onclick = () => api.send({ t: 'start' });
    } else if (C.phase === 'result' && C.result) {
      ov.classList.remove('hidden');
      const rows = C.result.rows || [];
      const w = rows[0];
      const title = w ? `🏆 ${api.escape(w.avatar)} ${api.escape(w.name)} 승리!` : '🏁 라운드 종료!';
      const listHtml = rows.map((row, idx) => {
        const badge = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}위`;
        const koTxt = row.ko > 0 ? ` · 🔥${row.ko}KO` : '';
        return `<li class="rank-item"><span>${badge} ${api.escape(row.avatar)} ${api.escape(row.name)}${koTxt}</span><span class="rank-val">${row.pts > 0 ? `+${row.pts}점` : '0점'}</span></li>`;
      }).join('');
      ov.innerHTML = `<h3>${title}</h3><ul class="rank-list sumo-rank-list">${listHtml}</ul>
        ${api.isHost ? '<button type="button" class="btn btn-primary btn-lg sumo-start-btn">다음 라운드 🥋</button>'
          : '<p class="hint-text">방장이 다음 라운드를 시작할 거예요</p>'}`;
      const btn = ov.querySelector('.sumo-start-btn');
      if (btn) btn.onclick = () => api.send({ t: 'start' });
    } else {
      ov.classList.add('hidden');
    }
  }

  function updateHud(api, C) {
    C.el.roundPill.textContent = C.round > 0 ? `${C.round}라운드` : '대기 중';
    const tb = C.el.timerBadge;
    if (C.phase === 'play') {
      if (C.elapsed >= SHRINK_DELAY) {
        tb.textContent = `🔥 축소 중 ${Math.floor(C.elapsed)}초`;
        tb.style.background = 'rgba(239,68,68,0.28)'; tb.style.color = '#fca5a5';
      } else {
        tb.textContent = `축소까지 ${Math.max(0, Math.ceil(SHRINK_DELAY - C.elapsed))}초`;
        tb.style.background = 'rgba(245,158,11,0.2)'; tb.style.color = '#fcd34d';
      }
    } else if (C.phase === 'countdown') {
      tb.textContent = '준비!';
      tb.style.background = 'rgba(99,102,241,0.25)'; tb.style.color = '#c7d2fe';
    } else {
      tb.textContent = `${api.players.length}명 참여`;
      tb.style.background = 'rgba(148,163,184,0.2)'; tb.style.color = '#e2e8f0';
    }

    const me = C.vis[api.myId];
    if (C.phase === 'play' && !me) {
      C.el.specPill.textContent = '👀 관전 중 · 다음 라운드부터 참여!';
      C.el.specPill.classList.remove('hidden');
    } else if (C.phase === 'play' && me && !me.alive) {
      C.el.specPill.textContent = '💀 탈락! 다른 선수를 응원하세요';
      C.el.specPill.classList.remove('hidden');
    } else {
      C.el.specPill.classList.add('hidden');
    }

    const cd = me ? me.dashCd : 0;
    const canDash = C.phase === 'play' && me && me.alive && cd <= 0.05;
    C.el.dashBtn.classList.toggle('cooling', !canDash);
    C.el.dashBtn.classList.toggle('ready', !!canDash);
    if (C.phase === 'play' && me && me.alive && cd > 0.05) {
      C.el.dashMain.textContent = `${cd.toFixed(1)}s`;
      C.el.dashSub.textContent = '충전 중';
    } else {
      C.el.dashMain.textContent = '⚡ 대시';
      C.el.dashSub.textContent = canDash ? '준비 완료' : '대기';
    }
  }

  function getCombinedInput(C) {
    const km = Math.hypot(C.keyVec.x, C.keyVec.y);
    if (km > 0.05) return { x: C.keyVec.x / Math.max(1, km), y: C.keyVec.y / Math.max(1, km) };
    if (C.joyActive) return { x: C.joyVec.x, y: C.joyVec.y };
    if (C.tiltEnabled) {
      const tm = Math.hypot(C.tiltVec.x, C.tiltVec.y);
      if (tm < 0.12) return { x: 0, y: 0 };
      const sc = Math.min(1, (tm - 0.12) / 0.88);
      return { x: (C.tiltVec.x / tm) * sc, y: (C.tiltVec.y / tm) * sc };
    }
    return { x: 0, y: 0 };
  }

  function drawDohyo(ctx, ringR, isShrinking, nowSec) {
    const bg = ctx.createRadialGradient(CX, CY, 30, CX, CY, 230);
    bg.addColorStop(0, '#1e293b'); bg.addColorStop(0.65, '#0f172a'); bg.addColorStop(1, '#060a14');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, SIZE, SIZE);

    ctx.strokeStyle = 'rgba(148,163,184,0.06)'; ctx.lineWidth = 1;
    for (let rr = 48; rr <= 220; rr += 44) { ctx.beginPath(); ctx.arc(CX, CY, rr, 0, Math.PI * 2); ctx.stroke(); }

    if (ringR < RING_START_R - 1) {
      ctx.save(); ctx.setLineDash([6, 6]);
      ctx.strokeStyle = 'rgba(239,68,68,0.25)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(CX, CY, RING_START_R, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    ctx.beginPath(); ctx.arc(CX, CY + 6, ringR + 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.48)'; ctx.fill();

    const dohyo = ctx.createRadialGradient(CX - 25, CY - 30, 12, CX, CY, ringR);
    dohyo.addColorStop(0, '#f3d5a5'); dohyo.addColorStop(0.72, '#d8b077'); dohyo.addColorStop(1, '#b68952');
    ctx.beginPath(); ctx.arc(CX, CY, ringR, 0, Math.PI * 2); ctx.fillStyle = dohyo; ctx.fill();

    ctx.strokeStyle = 'rgba(120,74,30,0.26)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(CX, CY, ringR * 0.42, 0, Math.PI * 2); ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    const lo = Math.min(26, ringR * 0.24), lh = Math.min(22, ringR * 0.22);
    ctx.beginPath();
    ctx.moveTo(CX - lo, CY - lh); ctx.lineTo(CX - lo, CY + lh);
    ctx.moveTo(CX + lo, CY - lh); ctx.lineTo(CX + lo, CY + lh);
    ctx.stroke();

    if (isShrinking) {
      const pulse = 0.35 + 0.3 * Math.sin(nowSec * 9);
      ctx.beginPath(); ctx.arc(CX, CY, ringR - 6, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(239,68,68,${pulse.toFixed(2)})`; ctx.lineWidth = 12; ctx.stroke();
    }

    ctx.beginPath(); ctx.arc(CX, CY, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = isShrinking ? '#ef4444' : '#7c2d12'; ctx.lineWidth = 7; ctx.stroke();
    ctx.save(); ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.arc(CX, CY, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = isShrinking ? '#fde047' : '#fef3c7'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.restore();
  }

  function drawBall(api, C, ctx, v, ringR, nowSec) {
    if (!v.alive && v.fallT >= FALL_DUR) return;
    const fp = v.alive ? 0 : v.fallT / FALL_DUR;
    const sc = v.alive ? 1 : Math.max(0.12, 1 - fp * 0.88);
    const isMe = v.id === api.myId;
    const meta = C.meta[v.id], pInfo = api.player(v.id);
    const name = (meta && meta[0]) || (pInfo && pInfo.name) || '가족';
    const avatar = (meta && meta[1]) || (pInfo && pInfo.avatar) || '🙂';
    const color = (meta && meta[2]) || api.colorOf(v.id);

    if (v.alive && v.trail.length) {
      v.trail.forEach((pt, idx) => {
        const frac = (idx + 1) / (v.trail.length + 1);
        ctx.save(); ctx.globalAlpha = frac * 0.32; ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, v.r * (0.65 + frac * 0.3), 0, Math.PI * 2); ctx.fill(); ctx.restore();
      });
    }

    ctx.save();
    ctx.globalAlpha = v.alive ? 1 : Math.max(0, 1 - fp);
    ctx.translate(v.x, v.y);
    if (!v.alive) ctx.rotate(fp * Math.PI * 3.2);
    ctx.scale(sc, sc);

    if (v.alive) { ctx.beginPath(); ctx.arc(0, 5, v.r * 0.96, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.34)'; ctx.fill(); }
    if (isMe && v.alive && (C.phase === 'play' || C.phase === 'countdown')) {
      ctx.save(); ctx.rotate(Math.atan2(v.fy, v.fx));
      ctx.fillStyle = v.dashCd <= 0.05 ? '#fde047' : 'rgba(255,255,255,0.65)';
      ctx.beginPath(); ctx.moveTo(v.r + 10, 0); ctx.lineTo(v.r + 3, -5); ctx.lineTo(v.r + 3, 5); ctx.closePath(); ctx.fill(); ctx.restore();
    }
    if (v.dashing && v.alive) { ctx.beginPath(); ctx.arc(0, 0, v.r + 5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(251,191,36,0.42)'; ctx.fill(); }

    ctx.beginPath(); ctx.arc(0, 0, v.r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    const hl = ctx.createRadialGradient(-v.r * 0.32, -v.r * 0.34, 2, 0, 0, v.r);
    hl.addColorStop(0, 'rgba(255,255,255,0.48)'); hl.addColorStop(0.5, 'rgba(255,255,255,0.08)'); hl.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = hl; ctx.fill();

    const nearEdge = v.alive && Math.hypot(v.x - CX, v.y - CY) > ringR - v.r * 0.9;
    ctx.lineWidth = isMe ? 3.5 : 2.5;
    ctx.strokeStyle = nearEdge ? (Math.sin(nowSec * 18) > 0 ? '#ef4444' : '#ffffff') : (isMe ? '#fde047' : '#ffffff');
    ctx.stroke();

    ctx.font = `${Math.round(v.r * 1.15)}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(avatar, 0, 1);

    if (v.alive) {
      const label = isMe ? `${name}(나)` : name;
      ctx.font = '700 11px sans-serif';
      const pw = ctx.measureText(label).width + 10, py = v.r + 12;
      ctx.fillStyle = isMe ? 'rgba(245,158,11,0.88)' : 'rgba(15,23,42,0.78)';
      fillPill(ctx, -pw / 2, py - 8, pw, 16, 8);
      ctx.fillStyle = isMe ? '#0f172a' : '#f8fafc';
      ctx.fillText(label, 0, py + 0.5);
    }
    ctx.restore();
  }

  function drawArena(api, C, dt, nowSec) {
    const ctx = C.ctx;
    ctx.save();
    if (C.shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * C.shake * 2, (Math.random() - 0.5) * C.shake * 2);
      C.shake *= Math.exp(-14 * dt);
    } else C.shake = 0;

    C.visRingR += (C.targetRingR - C.visRingR) * Math.min(1, 12 * dt);
    const ringR = C.visRingR;
    drawDohyo(ctx, ringR, C.phase === 'play' && C.elapsed >= SHRINK_DELAY, nowSec);

    for (let i = C.rings.length - 1; i >= 0; i--) {
      const rg = C.rings[i]; rg.life -= dt;
      if (rg.life <= 0) { C.rings.splice(i, 1); continue; }
      const p = 1 - rg.life / rg.maxLife;
      ctx.save(); ctx.globalAlpha = (1 - p) * 0.8; ctx.strokeStyle = rg.color; ctx.lineWidth = 4 * (1 - p) + 1;
      ctx.beginPath(); ctx.arc(rg.x, rg.y, rg.r + (rg.maxR - rg.r) * p, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }

    const lerp = 1 - Math.exp(-18 * dt);
    const list = Object.values(C.vis);
    list.forEach((v) => {
      v.x += (v.tx - v.x) * lerp; v.y += (v.ty - v.y) * lerp;
      v.fallT = v.alive ? 0 : Math.min(FALL_DUR, v.fallT + dt);
      if (v.dashing && v.alive) { v.trail.push({ x: v.x, y: v.y }); if (v.trail.length > 7) v.trail.shift(); }
      else if (v.trail.length) v.trail.shift();
    });
    list.sort((a, b) => (a.alive === b.alive ? 0 : a.alive ? 1 : -1));
    list.forEach((v) => drawBall(api, C, ctx, v, ringR, nowSec));

    for (let i = C.particles.length - 1; i >= 0; i--) {
      const pt = C.particles[i]; pt.life -= dt;
      if (pt.life <= 0) { C.particles.splice(i, 1); continue; }
      pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 0.92; pt.vy *= 0.92;
      ctx.save(); ctx.globalAlpha = pt.life / pt.maxLife; ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size * (pt.life / pt.maxLife), 0, Math.PI * 2); ctx.fill(); ctx.restore();
    }

    for (let i = C.callouts.length - 1; i >= 0; i--) {
      const co = C.callouts[i]; co.life -= dt; co.y -= 14 * dt;
      if (co.life <= 0) { C.callouts.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = Math.min(1, co.life * 2);
      ctx.font = '800 15px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(15,23,42,0.85)'; ctx.lineWidth = 4; ctx.strokeText(co.text, CX, co.y);
      ctx.fillStyle = co.color; ctx.fillText(co.text, CX, co.y); ctx.restore();
    }

    if (C.phase === 'countdown' || C.goFlash > 0) {
      if (C.goFlash > 0) C.goFlash = Math.max(0, C.goFlash - dt);
      if (C.cdPop > 0) C.cdPop = Math.max(0, C.cdPop - dt * 2.5);
      const label = C.phase === 'countdown' ? (C.cdText || String(Math.max(1, Math.ceil(C.countdown)))) : '시작!';
      const sc = 1 + C.cdPop * 0.45;
      ctx.save(); ctx.translate(CX, CY); ctx.scale(sc, sc);
      ctx.globalAlpha = C.phase === 'countdown' ? 1 : Math.min(1, C.goFlash * 2);
      ctx.font = '900 72px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(15,23,42,0.9)'; ctx.lineWidth = 10; ctx.strokeText(label, 0, 0);
      ctx.fillStyle = label === '시작!' ? '#34d399' : '#fde047'; ctx.fillText(label, 0, 0); ctx.restore();
    }
    ctx.restore();
  }

  // ==================== REGISTER GAME ====================
  window.registerGame({
    id: 'sumo',
    title: '스모 아레나',
    emoji: '🥋',
    desc: '밀어내기 대결 (2인+)',
    minPlayers: 2,

    hostStart(api, H) {
      H.phase = 'ready'; H.round = 0; H.countdown = 0; H.lastCdInt = 0; H.endingTimer = 0; H.result = null;
      setupRoundBalls(api, H);
      api.broadcast(buildSnapshot(H, [], true));
      api.interval(() => hostTick(api, H), TICK_MS);
    },

    hostInput(api, H, senderId, data) {
      if (!data || typeof data !== 'object') return;
      if (data.t === 'start') {
        if (senderId === api.myId && (H.phase === 'ready' || H.phase === 'result')) startCountdown(api, H);
        return;
      }
      const b = H.balls && H.balls[senderId];
      if (!b) return;
      if (data.t === 'in') {
        b.ix = api.clamp(Number(data.x) || 0, -1, 1);
        b.iy = api.clamp(Number(data.y) || 0, -1, 1);
      } else if (data.t === 'dash' && H.phase === 'play') {
        triggerDash(H, b);
      }
    },

    hostPlayerJoined(api, H, playerId) {
      if (H.phase === 'ready') {
        setupRoundBalls(api, H);
        api.broadcast(buildSnapshot(H, [], true));
      } else {
        api.sendTo(playerId, buildSnapshot(H, [], true));
        if (H.phase === 'result' && H.result) api.sendTo(playerId, H.result);
      }
    },

    hostPlayerLeft(api, H, playerId) {
      if (!H.balls || !H.balls[playerId]) return;
      if (H.phase === 'ready') {
        setupRoundBalls(api, H);
        api.broadcast(buildSnapshot(H, [], true));
        return;
      }
      const b = H.balls[playerId];
      if (H.phase === 'countdown') {
        delete H.balls[playerId];
        H.order = H.order.filter((id) => id !== playerId);
        if (H.order.length < 2) {
          H.phase = 'ready';
          setupRoundBalls(api, H);
          api.toast('참가자가 부족해 대기 화면으로 돌아왔어요');
        }
        api.broadcast(buildSnapshot(H, [], true));
        return;
      }
      if (b.alive && H.phase === 'play') {
        b.alive = false; H.elimOrder.push(playerId);
        const aliveCount = H.order.reduce((n, id) => n + (H.balls[id] && H.balls[id].alive ? 1 : 0), 0);
        if (aliveCount <= 1 && H.order.length >= 2) { H.phase = 'ending'; H.endingTimer = 0.3; }
      }
    },

    clientEnter(api, C) {
      Object.assign(C, {
        phase: 'ready', round: 0, elapsed: 0, countdown: 0, cdText: '', cdPop: 0, goFlash: 0,
        visRingR: RING_START_R, targetRingR: RING_START_R,
        vis: {}, meta: {}, particles: [], rings: [], callouts: [], shake: 0, result: null,
        joyVec: { x: 0, y: 0 }, joyActive: false,
        tiltVec: { x: 0, y: 0 }, tiltEnabled: false, tiltBound: false, tiltPending: false,
        keyVec: { x: 0, y: 0 }, keys: {}, lastSent: { x: 0, y: 0 }
      });

      api.root.innerHTML = `<style>${STYLE_CSS}</style><div class="sumo-hud"><div class="sumo-hud-left"><span class="pill sumo-round-pill">대기 중</span><span class="timer-badge sumo-timer-badge">준비</span></div><button type="button" class="sumo-tilt-btn">📱 기울기 조작</button></div><div class="sumo-stage"><canvas class="fg-canvas sumo-canvas"></canvas><div class="sumo-spec-pill hidden"></div><div class="sumo-overlay"></div></div><div class="sumo-controls fg-noselect"><div class="sumo-ctrl-col"><div class="sumo-joy"></div><span class="sumo-ctrl-label">이동 (조이스틱 / WASD)</span></div><div class="sumo-ctrl-col"><button type="button" class="fg-big-btn sumo-dash-btn cooling"><span class="sumo-dash-main">⚡ 대시</span><span class="sumo-dash-sub">대기</span></button><span class="sumo-ctrl-label">쿨타임 2초 (Space)</span></div></div>`;

      const root = api.root;
      const canvas = root.querySelector('.sumo-canvas');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = SIZE * dpr; canvas.height = SIZE * dpr;
      C.ctx = canvas.getContext('2d');
      C.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const q = (s) => root.querySelector(s);
      C.el = {
        roundPill: q('.sumo-round-pill'), timerBadge: q('.sumo-timer-badge'),
        tiltBtn: q('.sumo-tilt-btn'), specPill: q('.sumo-spec-pill'), overlay: q('.sumo-overlay'),
        joy: q('.sumo-joy'), dashBtn: q('.sumo-dash-btn'), dashMain: q('.sumo-dash-main'), dashSub: q('.sumo-dash-sub')
      };

      api.joystick(C.el.joy, ({ x, y }) => {
        C.joyVec.x = x; C.joyVec.y = y;
        const was = C.joyActive;
        C.joyActive = Math.hypot(x, y) > 0.01;
        if (was && !C.joyActive && (C.phase === 'play' || C.phase === 'countdown')) {
          const cur = getCombinedInput(C);
          const rx = Math.round(cur.x * 20) / 20, ry = Math.round(cur.y * 20) / 20;
          C.lastSent.x = rx; C.lastSent.y = ry;
          api.send({ t: 'in', x: rx, y: ry });
        }
      });

      C.el.tiltBtn.onclick = async () => {
        if (C.tiltPending) return;
        if (!C.tiltEnabled) {
          if (!C.tiltBound) {
            C.tiltPending = true;
            const ok = await api.tilt(({ x, y }) => { C.tiltVec.x = x; C.tiltVec.y = y; });
            C.tiltPending = false;
            if (!ok) { api.toast('기울기 센서를 사용할 수 없어요 (조이스틱을 사용해 주세요)'); return; }
            C.tiltBound = true;
          }
          C.tiltEnabled = true;
          C.el.tiltBtn.classList.add('active'); C.el.tiltBtn.textContent = '📱 기울기 ON';
          api.toast('기울기 조작 켜짐! 폰을 기울여 움직이세요', 1800);
        } else {
          C.tiltEnabled = false; C.tiltVec.x = 0; C.tiltVec.y = 0;
          C.el.tiltBtn.classList.remove('active'); C.el.tiltBtn.textContent = '📱 기울기 조작';
          api.send({ t: 'in', x: 0, y: 0 });
          api.toast('조이스틱 조작으로 돌아왔어요', 1400);
        }
      };

      const fireDash = () => {
        if (C.phase !== 'play') return;
        const me = C.vis[api.myId];
        if (!me || !me.alive || me.dashCd > 0.05) return;
        api.send({ t: 'dash' });
      };
      api.listen(C.el.dashBtn, 'pointerdown', (e) => { e.preventDefault(); fireDash(); });

      const syncKeys = () => {
        C.keyVec.x = (C.keys.ArrowRight || C.keys.KeyD ? 1 : 0) - (C.keys.ArrowLeft || C.keys.KeyA ? 1 : 0);
        C.keyVec.y = (C.keys.ArrowDown || C.keys.KeyS ? 1 : 0) - (C.keys.ArrowUp || C.keys.KeyW ? 1 : 0);
      };
      api.listen(window, 'keydown', (e) => {
        if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
        if (e.code === 'Space' && !e.repeat) { fireDash(); return; }
        if (!C.keys[e.code]) { C.keys[e.code] = true; syncKeys(); }
      });
      api.listen(window, 'keyup', (e) => { if (C.keys[e.code]) { C.keys[e.code] = false; syncKeys(); } });

      api.interval(() => {
        if (C.phase !== 'play' && C.phase !== 'countdown') return;
        const cur = getCombinedInput(C);
        const rx = Math.round(cur.x * 20) / 20, ry = Math.round(cur.y * 20) / 20;
        if (rx !== C.lastSent.x || ry !== C.lastSent.y) {
          C.lastSent.x = rx; C.lastSent.y = ry;
          api.send({ t: 'in', x: rx, y: ry });
        }
      }, 50);

      renderOverlay(api, C);
      updateHud(api, C);

      let lastT = performance.now();
      api.raf((now) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
        lastT = now;
        drawArena(api, C, dt, now / 1000);
      });
    },

    clientMessage(api, C, data) {
      if (!data || typeof data !== 'object') return;
      if (data.t === 'res') {
        C.result = data; C.phase = 'result';
        api.fanfare();
        renderOverlay(api, C); updateHud(api, C);
        return;
      }
      if (data.t !== 's') return;

      const prevPhase = C.phase;
      C.phase = data.ph; C.round = data.rn || 0;
      C.targetRingR = data.r || RING_START_R;
      C.elapsed = data.el || 0; C.countdown = data.cd || 0;
      if (data.m) Object.keys(data.m).forEach((id) => { C.meta[id] = data.m[id]; });

      const freshCountdown = prevPhase !== 'countdown' && C.phase === 'countdown';
      if (freshCountdown) {
        C.visRingR = C.targetRingR; C.result = null;
        C.particles = []; C.rings = []; C.callouts = [];
        C.lastSent = { x: 99, y: 99 };
      }

      const activeIds = new Set();
      (data.ps || []).forEach((row) => {
        const [id, x, y, vx, vy, st, dashCd, dashing, r, fx, fy] = row;
        activeIds.add(id);
        const ex = C.vis[id];
        if (!ex || freshCountdown) {
          C.vis[id] = {
            id, x, y, tx: x, ty: y, vx, vy,
            alive: st === 1, dashCd, dashing: dashing === 1,
            r: r || 22, fx: fx || 0, fy: fy || -1,
            fallT: st === 1 ? 0 : FALL_DUR, trail: []
          };
        } else {
          ex.tx = x; ex.ty = y; ex.vx = vx; ex.vy = vy;
          ex.alive = st === 1; ex.dashCd = dashCd; ex.dashing = dashing === 1;
          ex.r = r || ex.r; ex.fx = fx; ex.fy = fy;
        }
      });
      Object.keys(C.vis).forEach((id) => { if (!activeIds.has(id)) delete C.vis[id]; });

      handleEvents(api, C, data.ev);
      if (prevPhase !== C.phase) renderOverlay(api, C);
      updateHud(api, C);
    }
  });
})();
