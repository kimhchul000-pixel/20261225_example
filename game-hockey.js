(() => {
  'use strict';

  // ==================== CONSTANTS ====================
  const W = 360, H = 520, GOAL_W = 128;
  const GOAL_L = (W - GOAL_W) / 2, GOAL_R = (W + GOAL_W) / 2;
  const POST_R = 5, PUCK_R = 15, MALLET_R = 26, WIN_SCORE = 5;
  const TICK_MS = 33, SUBSTEPS = 2, SUB_DT = 1 / 60;
  const MALLET_MAX_SPEED = 820, PUCK_MAX_SPEED = 780;
  const PUCK_FRICTION = 0.996, WALL_REST = 0.90, MALLET_REST = 0.86;
  const INPUT_MIN_MS = 32;
  const POSTS = [
    { x: GOAL_L, y: 0 }, { x: GOAL_R, y: 0 },
    { x: GOAL_L, y: H }, { x: GOAL_R, y: H }
  ];

  // ==================== PURE HELPERS ====================
  function r1(v) { return Math.round(v * 10) / 10; }

  function clampMalletPos(x, y, isBottom, clamp, pad) {
    const p = pad || 0;
    return {
      x: clamp(x, MALLET_R, W - MALLET_R),
      y: isBottom ? clamp(y, H / 2 + MALLET_R + p, H - MALLET_R) : clamp(y, MALLET_R, H / 2 - MALLET_R - p)
    };
  }

  function capSpeed(obj, maxSpd) {
    const spd = Math.hypot(obj.vx, obj.vy);
    if (spd > maxSpd && spd > 0.0001) { const k = maxSpd / spd; obj.vx *= k; obj.vy *= k; }
  }

  function playerInfo(api, id) {
    const p = id ? api.player(id) : null;
    return p ? { id: p.id, name: p.name, avatar: p.avatar, color: api.colorOf(p.id) }
      : { id: id || '', name: '대기 중', avatar: '❓', color: '#64748b' };
  }

  function fillCircle(ctx, x, y, r, color) {
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  function strokeCircle(ctx, x, y, r, color, lw) {
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // ==================== HOST LOGIC ====================
  function resetTablePositions(HState, serveTo) {
    HState.m0 = { x: W / 2, y: H * 0.82, vx: 0, vy: 0, tx: W / 2, ty: H * 0.82 };
    HState.m1 = { x: W / 2, y: H * 0.18, vx: 0, vy: 0, tx: W / 2, ty: H * 0.18 };
    HState.puck = { x: W / 2, y: serveTo === 0 ? H * 0.64 : serveTo === 1 ? H * 0.36 : H / 2, vx: 0, vy: 0 };
  }

  function sanitizeRoster(api, HState) {
    const alive = new Set(api.players.map((p) => p.id));
    if (HState.p0 && !alive.has(HState.p0)) HState.p0 = null;
    if (HState.p1 && !alive.has(HState.p1)) HState.p1 = null;
    if (HState.p0 && HState.p0 === HState.p1) HState.p1 = null;

    const seen = new Set();
    if (HState.p0) seen.add(HState.p0);
    if (HState.p1) seen.add(HState.p1);

    const nextQ = [];
    for (let i = 0; i < HState.queue.length; i++) {
      const qid = HState.queue[i];
      if (alive.has(qid) && !seen.has(qid)) { seen.add(qid); nextQ.push(qid); }
    }
    for (let i = 0; i < api.players.length; i++) {
      const pid = api.players[i].id;
      if (!seen.has(pid)) { seen.add(pid); nextQ.push(pid); }
    }
    if (!HState.p0 && nextQ.length > 0) HState.p0 = nextQ.shift();
    if (!HState.p1 && nextQ.length > 0) HState.p1 = nextQ.shift();
    HState.queue = nextQ;
  }

  function broadcastMeta(api, HState, notice) {
    api.broadcast({
      t: 'm', phase: HState.phase, p0: HState.p0, p1: HState.p1,
      q: HState.queue.slice(), s0: HState.s0, s1: HState.s1,
      cd: HState.cd, goalBy: HState.goalBy, win: HState.winnerId,
      lose: HState.loserId, stId: HState.streakId, st: HState.streak, notice: notice || ''
    });
  }

  function broadcastSnap(api, HState, hit, snapImmediate) {
    const msg = {
      t: 's', px: r1(HState.puck.x), py: r1(HState.puck.y),
      pvx: r1(HState.puck.vx), pvy: r1(HState.puck.vy),
      m0x: r1(HState.m0.x), m0y: r1(HState.m0.y), m1x: r1(HState.m1.x), m1y: r1(HState.m1.y)
    };
    if (hit) { msg.hk = hit.k; msg.hx = r1(hit.x); msg.hy = r1(hit.y); msg.hv = Math.round(hit.v); }
    if (snapImmediate) msg.snap = 1;
    api.broadcast(msg);
  }

  function startMatch(api, HState, notice) {
    Object.assign(HState, {
      s0: 0, s1: 0, winnerId: null, loserId: null, goalBy: -1,
      serveTo: -1, phase: 'countdown', cd: 3, phaseTimer: 22
    });
    resetTablePositions(HState, -1);
    broadcastMeta(api, HState, notice || '');
    broadcastSnap(api, HState, null, true);
  }

  function stepMallet(m, isBottom, clamp, pad) {
    const target = clampMalletPos(m.tx, m.ty, isBottom, clamp, pad);
    const dx = target.x - m.x, dy = target.y - m.y, dist = Math.hypot(dx, dy);
    const maxStep = MALLET_MAX_SPEED * SUB_DT;
    const nx = dist > maxStep && dist > 0.0001 ? m.x + (dx / dist) * maxStep : target.x;
    const ny = dist > maxStep && dist > 0.0001 ? m.y + (dy / dist) * maxStep : target.y;
    const c = clampMalletPos(nx, ny, isBottom, clamp, pad);
    m.vx = (c.x - m.x) / SUB_DT; m.vy = (c.y - m.y) / SUB_DT;
    m.x = c.x; m.y = c.y;
  }

  function recordHit(bestHit, k, x, y, v) {
    return (v >= 35 && (!bestHit || v > bestHit.v)) ? { k, x, y, v } : bestHit;
  }

  function resolveWallCollisions(p, bestHit) {
    let hit = bestHit;
    if (p.x < PUCK_R) {
      const s = Math.abs(p.vx); p.x = PUCK_R; p.vx = s * WALL_REST; hit = recordHit(hit, 'w', PUCK_R, p.y, s);
    } else if (p.x > W - PUCK_R) {
      const s = Math.abs(p.vx); p.x = W - PUCK_R; p.vx = -s * WALL_REST; hit = recordHit(hit, 'w', W - PUCK_R, p.y, s);
    }

    const postMinD = PUCK_R + POST_R;
    for (let i = 0; i < POSTS.length; i++) {
      const post = POSTS[i], dx = p.x - post.x, dy = p.y - post.y, dist = Math.hypot(dx, dy);
      if (dist < postMinD && dist > 0.0001) {
        const nx = dx / dist, ny = dy / dist;
        p.x = post.x + nx * postMinD; p.y = post.y + ny * postMinD;
        const vn = p.vx * nx + p.vy * ny;
        if (vn < 0) {
          p.vx -= (1 + WALL_REST) * vn * nx; p.vy -= (1 + WALL_REST) * vn * ny;
          hit = recordHit(hit, 'p', post.x, post.y, -vn);
        }
      }
    }

    if (p.x <= GOAL_L || p.x >= GOAL_R) {
      if (p.y < PUCK_R) {
        const s = Math.abs(p.vy); p.y = PUCK_R; p.vy = s * WALL_REST; hit = recordHit(hit, 'w', p.x, PUCK_R, s);
      } else if (p.y > H - PUCK_R) {
        const s = Math.abs(p.vy); p.y = H - PUCK_R; p.vy = -s * WALL_REST; hit = recordHit(hit, 'w', p.x, H - PUCK_R, s);
      }
    }
    return hit;
  }

  function resolveMalletPuck(p, m, isBottom, bestHit) {
    let hit = bestHit;
    const dx = p.x - m.x, dy = p.y - m.y, dist = Math.hypot(dx, dy), minD = MALLET_R + PUCK_R;
    if (dist >= minD) return hit;

    const nx = dist > 0.0001 ? dx / dist : 0;
    const ny = dist > 0.0001 ? dy / dist : (isBottom ? -1 : 1);
    p.x = m.x + nx * minD; p.y = m.y + ny * minD;

    const rvn = (p.vx - m.vx) * nx + (p.vy - m.vy) * ny;
    if (rvn < 0) {
      const imp = -(1 + MALLET_REST) * rvn;
      p.vx += nx * imp; p.vy += ny * imp;
      const mTan = m.vx * (-ny) + m.vy * nx;
      p.vx += (-ny) * mTan * 0.16; p.vy += nx * mTan * 0.16;
      hit = recordHit(hit, 'm', m.x + nx * MALLET_R, m.y + ny * MALLET_R, -rvn);
    } else {
      const mNorm = m.vx * nx + m.vy * ny;
      if (mNorm > 0) { p.vx += nx * mNorm * 0.6; p.vy += ny * mNorm * 0.6; }
    }

    capSpeed(p, PUCK_MAX_SPEED);
    hit = resolveWallCollisions(p, hit);

    if (Math.hypot(p.x - m.x, p.y - m.y) < minD - 2) {
      const cx = W / 2 - p.x, cy = H / 2 - p.y, cm = Math.hypot(cx, cy) || 1;
      p.vx += (cx / cm) * 190; p.vy += (cy / cm) * 190;
      capSpeed(p, PUCK_MAX_SPEED);
    }
    return hit;
  }

  function hostTick(api, HState) {
    if (HState.phase === 'waiting' || HState.phase === 'ready' || HState.phase === 'over') return;

    if (HState.phase === 'countdown') {
      for (let s = 0; s < SUBSTEPS; s++) {
        stepMallet(HState.m0, true, api.clamp, PUCK_R + 6);
        stepMallet(HState.m1, false, api.clamp, PUCK_R + 6);
      }
      if (--HState.phaseTimer <= 0) {
        if (HState.cd > 1) { HState.cd--; HState.phaseTimer = 22; }
        else { HState.cd = 0; HState.phase = 'play'; }
        broadcastMeta(api, HState);
      }
      broadcastSnap(api, HState, null, false);
      return;
    }

    if (HState.phase === 'goal') {
      for (let s = 0; s < SUBSTEPS; s++) {
        stepMallet(HState.m0, true, api.clamp, 0);
        stepMallet(HState.m1, false, api.clamp, 0);
      }
      if (--HState.phaseTimer <= 0) {
        const serveY = HState.serveTo === 0 ? H * 0.64 : H * 0.36;
        HState.puck = { x: W / 2, y: serveY, vx: 0, vy: 0 };
        const servM = HState.serveTo === 0 ? HState.m0 : HState.m1;
        if (Math.hypot(servM.x - W / 2, servM.y - serveY) < MALLET_R + PUCK_R + 10) {
          servM.x = W / 2; servM.y = HState.serveTo === 0 ? H * 0.84 : H * 0.16;
          servM.tx = servM.x; servM.ty = servM.y; servM.vx = 0; servM.vy = 0;
        }
        HState.phase = 'play'; HState.goalBy = -1;
        broadcastMeta(api, HState); broadcastSnap(api, HState, null, true);
        return;
      }
      broadcastSnap(api, HState, null, false);
      return;
    }

    // Active play: 60Hz internal physics (2 substeps per 30Hz tick)
    let bestHit = null, scorer = -1;
    const p = HState.puck;
    for (let s = 0; s < SUBSTEPS; s++) {
      stepMallet(HState.m0, true, api.clamp, 0);
      stepMallet(HState.m1, false, api.clamp, 0);
      p.x += p.vx * SUB_DT; p.y += p.vy * SUB_DT;
      p.vx *= PUCK_FRICTION; p.vy *= PUCK_FRICTION;
      if (Math.hypot(p.vx, p.vy) < 4) { p.vx = 0; p.vy = 0; }

      bestHit = resolveWallCollisions(p, bestHit);
      bestHit = resolveMalletPuck(p, HState.m0, true, bestHit);
      bestHit = resolveMalletPuck(p, HState.m1, false, bestHit);
      capSpeed(p, PUCK_MAX_SPEED);

      if (p.x > GOAL_L && p.x < GOAL_R) {
        if (p.y < -PUCK_R * 0.45) { scorer = 0; break; }
        if (p.y > H + PUCK_R * 0.45) { scorer = 1; break; }
      }
    }

    if (scorer !== -1) {
      if (scorer === 0) HState.s0++; else HState.s1++;
      HState.goalBy = scorer;
      p.vx = 0; p.vy = 0; p.y = scorer === 0 ? -PUCK_R * 1.6 : H + PUCK_R * 1.6;

      if (HState.s0 >= WIN_SCORE || HState.s1 >= WIN_SCORE) {
        HState.phase = 'over';
        HState.winnerId = scorer === 0 ? HState.p0 : HState.p1;
        HState.loserId = scorer === 0 ? HState.p1 : HState.p0;
        if (HState.streakId === HState.winnerId) HState.streak++;
        else { HState.streakId = HState.winnerId; HState.streak = 1; }
        if (HState.winnerId) { api.addScore(HState.winnerId, 3); api.syncScores(); }
      } else {
        HState.phase = 'goal'; HState.phaseTimer = 42; HState.serveTo = scorer === 0 ? 1 : 0;
      }
      broadcastMeta(api, HState); broadcastSnap(api, HState, null, true);
      return;
    }
    broadcastSnap(api, HState, bestHit, false);
  }

  // ==================== CLIENT VISUALS & FX ====================
  function spawnParticles(C, x, y, color, count, speedScale) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2, spd = (60 + Math.random() * 190) * (speedScale || 1);
      C.particles.push({
        x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        r: 2 + Math.random() * 3.2, life: 0.35 + Math.random() * 0.35, maxLife: 0.7, color
      });
    }
    if (C.particles.length > 90) C.particles.splice(0, C.particles.length - 90);
  }

  function playHitSound(api, kind, v) {
    const n = api.clamp((v || 100) / 600, 0.15, 1);
    if (kind === 'm') api.tone(420 + n * 280, 0.055, 'sine', 0.08 + n * 0.07);
    else if (kind === 'p') api.tone(860, 0.08, 'square', 0.06 + n * 0.04);
    else api.tone(260 + n * 180, 0.04, 'triangle', 0.05 + n * 0.05);
  }

  function playGoalSound(api, isMyGoal, isMyLoss) {
    if (isMyLoss) { api.buzzer(); return; }
    api.tone(523.25, 0.09, 'triangle', 0.13);
    api.timeout(() => api.tone(659.25, 0.09, 'triangle', 0.13), 85);
    api.timeout(() => api.tone(isMyGoal ? 1046.5 : 783.99, 0.22, 'triangle', 0.15), 170);
  }

  function drawTable(api, C, ctx, now, dt) {
    const flipped = C.myRole === 1, toY = (wy) => (flipped ? H - wy : wy);
    const p0Info = playerInfo(api, C.meta.p0), p1Info = playerInfo(api, C.meta.p1);
    const topInfo = flipped ? p0Info : p1Info, botInfo = flipped ? p1Info : p0Info;
    const topScore = flipped ? C.meta.s0 : C.meta.s1, botScore = flipped ? C.meta.s1 : C.meta.s0;

    // Interpolate puck & mallets
    const a = api.clamp((now - C.snapTime) / 34, 0, 1);
    const px = C.prev.px + (C.curr.px - C.prev.px) * a, py = C.prev.py + (C.curr.py - C.prev.py) * a;
    const m0x = C.prev.m0x + (C.curr.m0x - C.prev.m0x) * a, m0y = C.prev.m0y + (C.curr.m0y - C.prev.m0y) * a;
    const m1x = C.prev.m1x + (C.curr.m1x - C.prev.m1x) * a, m1y = C.prev.m1y + (C.curr.m1y - C.prev.m1y) * a;
    const dispPy = toY(py);

    if (C.meta.phase === 'play' && py > -10 && py < H + 10) {
      C.trail.push({ x: px, y: dispPy }); if (C.trail.length > 9) C.trail.shift();
    } else if (C.trail.length) C.trail.length = 0;

    let sx = 0, sy = 0;
    if (C.shake > 0.2) {
      sx = (Math.random() - 0.5) * C.shake * 2; sy = (Math.random() - 0.5) * C.shake * 2;
      C.shake = Math.max(0, C.shake - dt * 28);
    } else C.shake = 0;

    ctx.save();
    ctx.setTransform(C.dpr, 0, 0, C.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.translate(sx, sy);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

    // Ice surface & air dots
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0a1628'); bg.addColorStop(0.5, '#0f203c'); bg.addColorStop(1, '#0a1628');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
    for (let gy = 30; gy < H; gy += 32) for (let gx = 24; gx < W; gx += 32) ctx.fillRect(gx, gy, 2, 2);

    if (C.myRole === 0 || C.myRole === 1) {
      const g = ctx.createLinearGradient(0, H / 2, 0, H);
      g.addColorStop(0, 'rgba(99, 102, 241, 0)'); g.addColorStop(1, 'rgba(99, 102, 241, 0.09)');
      ctx.fillStyle = g; ctx.fillRect(0, H / 2, W, H / 2);
    }

    // Rink markings, creases & watermark scores
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    strokeCircle(ctx, W / 2, H / 2, 54, 'rgba(148, 163, 184, 0.28)', 2);
    fillCircle(ctx, W / 2, H / 2, 5, 'rgba(148, 163, 184, 0.35)');

    ctx.globalAlpha = 0.38; ctx.lineWidth = 2.5;
    ctx.strokeStyle = topInfo.color; ctx.beginPath(); ctx.arc(W / 2, 0, GOAL_W * 0.56, 0, Math.PI); ctx.stroke();
    ctx.strokeStyle = botInfo.color; ctx.beginPath(); ctx.arc(W / 2, H, GOAL_W * 0.56, Math.PI, Math.PI * 2); ctx.stroke();

    ctx.font = '900 72px system-ui, sans-serif'; ctx.globalAlpha = 0.14;
    ctx.fillStyle = topInfo.color; ctx.fillText(String(topScore), W / 2, H * 0.31);
    ctx.fillStyle = botInfo.color; ctx.fillText(String(botScore), W / 2, H * 0.69);
    ctx.globalAlpha = 1;

    // Neon rails, goals & posts
    ctx.lineWidth = 6; ctx.strokeStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(3, 0); ctx.lineTo(3, H); ctx.moveTo(W - 3, 0); ctx.lineTo(W - 3, H);
    ctx.moveTo(0, 3); ctx.lineTo(GOAL_L, 3); ctx.moveTo(GOAL_R, 3); ctx.lineTo(W, 3);
    ctx.moveTo(0, H - 3); ctx.lineTo(GOAL_L, H - 3); ctx.moveTo(GOAL_R, H - 3); ctx.lineTo(W, H - 3);
    ctx.stroke();

    ctx.globalAlpha = 0.32;
    ctx.fillStyle = topInfo.color; ctx.fillRect(GOAL_L, 0, GOAL_W, 8);
    ctx.fillStyle = botInfo.color; ctx.fillRect(GOAL_L, H - 8, GOAL_W, 8);
    ctx.globalAlpha = 1;
    for (let i = 0; i < POSTS.length; i++) fillCircle(ctx, POSTS[i].x, toY(POSTS[i].y), POST_R + 1, '#e2e8f0');

    if ((C.myRole === 0 || C.myRole === 1) && (C.meta.phase === 'countdown' || (C.meta.phase === 'play' && !C.hasDragged))) {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.45)'; ctx.font = '700 13px system-ui, sans-serif';
      ctx.fillText('▲ 내 진영 · 드래그해서 조작 ▲', W / 2, H - 24);
    }

    // Puck trail & puck
    for (let i = 0; i < C.trail.length; i++) {
      const tp = C.trail[i], f = (i + 1) / (C.trail.length + 1);
      fillCircle(ctx, tp.x, tp.y, PUCK_R * (0.45 + f * 0.45), `rgba(250, 204, 21, ${f * 0.28})`);
    }
    if (C.meta.phase !== 'goal' && py > -PUCK_R && py < H + PUCK_R) {
      const hot = api.clamp(Math.hypot(C.curr.pvx || 0, C.curr.pvy || 0) / PUCK_MAX_SPEED, 0, 1);
      ctx.save();
      ctx.shadowColor = hot > 0.55 ? '#f97316' : '#facc15'; ctx.shadowBlur = 10 + hot * 14;
      fillCircle(ctx, px, dispPy, PUCK_R, '#fef08a');
      ctx.restore();
      strokeCircle(ctx, px, dispPy, PUCK_R - 1.5, hot > 0.55 ? '#ea580c' : '#ca8a04', 3);
      fillCircle(ctx, px - 4, dispPy - 4, 4, 'rgba(255, 255, 255, 0.65)');
    }

    // Mallets
    const drawMallet = (wx, wy, info, isMine) => {
      const dy = toY(wy);
      if (isMine && C.meta.phase === 'countdown') {
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.012);
        ctx.globalAlpha = 0.35 + pulse * 0.45;
        strokeCircle(ctx, wx, dy, MALLET_R + 6 + pulse * 5, info.color, 3);
        ctx.globalAlpha = 1;
      }
      fillCircle(ctx, wx, dy + 4, MALLET_R, 'rgba(0, 0, 0, 0.38)');
      ctx.save(); ctx.shadowColor = info.color; ctx.shadowBlur = isMine ? 16 : 10;
      fillCircle(ctx, wx, dy, MALLET_R, info.color); ctx.restore();
      fillCircle(ctx, wx, dy, MALLET_R - 6, '#0f172a');
      strokeCircle(ctx, wx, dy, MALLET_R - 6, 'rgba(255, 255, 255, 0.45)', 2);
      ctx.font = '21px sans-serif'; ctx.fillText(info.avatar, wx, dy + 1);
    };
    if (C.meta.p0) drawMallet(m0x, m0y, p0Info, C.myRole === 0);
    if (C.meta.p1) drawMallet(m1x, m1y, p1Info, C.myRole === 1);

    // Particles & goal flash
    for (let i = C.particles.length - 1; i >= 0; i--) {
      const pt = C.particles[i];
      pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 0.94; pt.vy *= 0.94; pt.life -= dt;
      if (pt.life <= 0) { C.particles.splice(i, 1); continue; }
      ctx.globalAlpha = api.clamp(pt.life / pt.maxLife, 0, 1);
      fillCircle(ctx, pt.x, pt.y, pt.r, pt.color);
    }
    ctx.globalAlpha = 1;
    if (C.flashAlpha > 0.01) {
      ctx.fillStyle = C.flashColor || '#facc15'; ctx.globalAlpha = C.flashAlpha;
      ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
      C.flashAlpha = Math.max(0, C.flashAlpha - dt * 1.4);
    }

    // Countdown / GO / Goal banners
    if (C.meta.phase === 'countdown' && C.meta.cd > 0) {
      const sc = 1 + Math.max(0, 0.35 - ((now - C.bannerTime) / 1000) * 1.4);
      ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(sc, sc);
      ctx.font = '900 84px system-ui, sans-serif'; ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeText(String(C.meta.cd), 0, 0); ctx.fillStyle = '#fde047'; ctx.fillText(String(C.meta.cd), 0, 0);
      ctx.restore();
    } else if (C.goFlashUntil > now) {
      ctx.save(); ctx.globalAlpha = api.clamp(((C.goFlashUntil - now) / 650) * 1.6, 0, 1);
      ctx.translate(W / 2, H / 2); ctx.font = '900 52px system-ui, sans-serif';
      ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.strokeText('시작!', 0, 0); ctx.fillStyle = '#4ade80'; ctx.fillText('시작!', 0, 0);
      ctx.restore();
    } else if (C.meta.phase === 'goal' && C.meta.goalBy !== -1) {
      const sInfo = C.meta.goalBy === 0 ? p0Info : p1Info;
      const sc = 1 + Math.max(0, 0.3 - ((now - C.bannerTime) / 1000) * 1.2);
      ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(sc, sc);
      roundRectPath(ctx, -126, -46, 252, 92, 18);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)'; ctx.fill();
      ctx.strokeStyle = sInfo.color; ctx.lineWidth = 3; ctx.stroke();
      ctx.font = '900 34px system-ui, sans-serif'; ctx.fillStyle = '#fde047'; ctx.fillText('GOAL!! 🎉', 0, -14);
      ctx.font = '700 17px system-ui, sans-serif'; ctx.fillStyle = '#f8fafc';
      ctx.fillText(`${sInfo.avatar} ${sInfo.name} 득점!`, 0, 22);
      ctx.restore();
    }
    ctx.restore();
  }

  function updateClientHud(api, C) {
    const m = C.meta, flipped = C.myRole === 1;
    const p0Info = playerInfo(api, m.p0), p1Info = playerInfo(api, m.p1);
    const topInfo = flipped ? p0Info : p1Info, botInfo = flipped ? p1Info : p0Info;
    const topScore = flipped ? m.s0 : m.s1, botScore = flipped ? m.s1 : m.s0;
    const tag = (id) => (id === api.myId ? ' (나)' : '') + (m.stId && m.stId === id && m.st >= 2 ? ` 🔥${m.st}` : '');

    C.elHudTop.innerHTML = `<span class="hockey-dot" style="background:${topInfo.color}"></span><span class="hockey-pname">${api.escape(topInfo.avatar)} ${api.escape(topInfo.name)}${tag(topInfo.id)}</span>`;
    C.elHudBot.innerHTML = `<span class="hockey-pname">${api.escape(botInfo.avatar)} ${api.escape(botInfo.name)}${tag(botInfo.id)}</span><span class="hockey-dot" style="background:${botInfo.color}"></span>`;
    C.elScore.textContent = `${topScore} : ${botScore}`;

    const q = m.q || [];
    if (C.myRole === -1) {
      const qi = q.indexOf(api.myId);
      C.elStatus.textContent = qi === 0 ? '👀 관전 중 · 다음 판 바로 출전!'
        : qi > 0 ? `👀 관전 중 · 대기 ${qi + 1}번` : '👀 관전 중';
    } else if (m.phase === 'play') C.elStatus.textContent = `${WIN_SCORE}점 선승 · 손가락을 드래그해 퍽을 쳐보세요!`;
    else if (m.phase === 'countdown') C.elStatus.textContent = '곧 시작해요! 내 진영을 지켜보세요';
    else C.elStatus.textContent = `먼저 ${WIN_SCORE}점을 내면 승리 (+3점)`;

    if (q.length > 0) {
      C.elQueue.innerHTML = '<span class="hockey-qlabel">대기열</span>' + q.map((qid, i) => {
        const qi = playerInfo(api, qid);
        return `<span class="hockey-qchip">${i + 1}. ${api.escape(qi.avatar)} ${api.escape(qi.name)}${qid === api.myId ? ' (나)' : ''}</span>`;
      }).join('');
      C.elQueue.classList.remove('hidden');
    } else C.elQueue.classList.add('hidden');

    const showOv = m.phase === 'waiting' || m.phase === 'ready' || m.phase === 'over';
    C.elOverlay.classList.toggle('hidden', !showOv);
    if (!showOv) return;

    if (m.phase === 'waiting') {
      C.elOvTitle.textContent = '🏒 상대 대기 중';
      C.elOvDesc.innerHTML = '최소 2명이 모여야 경기를 시작할 수 있어요.';
      C.elOvNextInfo.classList.add('hidden'); C.elBtnNext.classList.add('hidden'); C.elGuestWait.classList.add('hidden');
    } else if (m.phase === 'ready') {
      C.elOvTitle.textContent = '🏒 경기 준비 완료!';
      C.elOvDesc.innerHTML = `<strong>${api.escape(p0Info.avatar)} ${api.escape(p0Info.name)}</strong> vs <strong>${api.escape(p1Info.avatar)} ${api.escape(p1Info.name)}</strong>`;
      C.elOvNextInfo.classList.add('hidden');
      C.elBtnNext.textContent = '경기 시작 🏒'; C.elBtnNext.classList.toggle('hidden', !api.isHost);
      C.elGuestWait.textContent = '방장이 시작하면 시작돼요'; C.elGuestWait.classList.toggle('hidden', api.isHost);
    } else {
      const wInfo = playerInfo(api, m.win);
      const wScore = m.win === m.p0 ? m.s0 : m.s1, lScore = m.win === m.p0 ? m.s1 : m.s0;
      const stTxt = m.st >= 2 ? ` · 🔥 ${m.st}연승!` : '';
      C.elOvTitle.textContent = `🏆 ${wInfo.avatar} ${wInfo.name} 승리!`;
      C.elOvDesc.innerHTML = `최종 스코어 <strong>${wScore} : ${lScore}</strong> (+3점${api.escape(stTxt)})`;
      if (q.length > 0) {
        const nc = playerInfo(api, q[0]);
        C.elOvNextInfo.innerHTML = `다음 도전자: <strong>${api.escape(nc.avatar)} ${api.escape(nc.name)}</strong>`;
        C.elOvNextInfo.classList.remove('hidden');
      } else C.elOvNextInfo.classList.add('hidden');
      C.elBtnNext.textContent = '다음 경기 시작 🏒'; C.elBtnNext.classList.toggle('hidden', !api.isHost);
      C.elGuestWait.textContent = '방장이 다음 경기를 시작하면 시작돼요'; C.elGuestWait.classList.toggle('hidden', api.isHost);
    }
  }

  // ==================== REGISTER GAME ====================
  window.registerGame({
    id: 'hockey',
    title: '에어하키',
    emoji: '🏒',
    desc: '1:1 실시간 에어하키',
    minPlayers: 2,

    hostStart(api, HState) {
      Object.assign(HState, {
        phase: 'waiting', p0: null, p1: null, queue: [], s0: 0, s1: 0,
        streakId: null, streak: 0, winnerId: null, loserId: null, goalBy: -1, cd: 0, phaseTimer: 0, serveTo: -1
      });
      resetTablePositions(HState, -1);
      sanitizeRoster(api, HState);
      if (HState.p0 && HState.p1) startMatch(api, HState);
      else { broadcastMeta(api, HState); broadcastSnap(api, HState, null, true); }
      api.interval(() => hostTick(api, HState), TICK_MS);
    },

    hostInput(api, HState, senderId, data) {
      if (!data || typeof data !== 'object') return;
      if (data.t === 'move') {
        const x = Number(data.x), y = Number(data.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        if (senderId === HState.p0) {
          const c = clampMalletPos(x, y, true, api.clamp, 0); HState.m0.tx = c.x; HState.m0.ty = c.y;
        } else if (senderId === HState.p1) {
          const c = clampMalletPos(x, y, false, api.clamp, 0); HState.m1.tx = c.x; HState.m1.ty = c.y;
        }
        return;
      }
      if (data.t === 'next') {
        const sender = api.player(senderId);
        if (!sender || !sender.isHost || (HState.phase !== 'over' && HState.phase !== 'ready')) return;
        if (HState.phase === 'over') {
          sanitizeRoster(api, HState);
          if (HState.queue.length > 0 && HState.loserId) {
            const nextId = HState.queue.shift();
            if (HState.loserId === HState.p0) HState.p0 = nextId;
            else if (HState.loserId === HState.p1) HState.p1 = nextId;
            if (api.player(HState.loserId)) HState.queue.push(HState.loserId);
          }
        }
        sanitizeRoster(api, HState);
        if (HState.p0 && HState.p1) startMatch(api, HState);
        else { HState.phase = 'waiting'; broadcastMeta(api, HState); broadcastSnap(api, HState, null, true); }
      }
    },

    hostPlayerJoined(api, HState) {
      sanitizeRoster(api, HState);
      if (HState.phase === 'waiting' && HState.p0 && HState.p1) {
        HState.phase = 'ready'; resetTablePositions(HState, -1);
      }
      broadcastMeta(api, HState); broadcastSnap(api, HState, null, true);
    },

    hostPlayerLeft(api, HState, playerId) {
      const wasActive = playerId === HState.p0 || playerId === HState.p1;
      if (playerId === HState.streakId) { HState.streakId = null; HState.streak = 0; }
      if (HState.p0 === playerId) HState.p0 = null;
      if (HState.p1 === playerId) HState.p1 = null;
      HState.queue = HState.queue.filter((id) => id !== playerId);
      sanitizeRoster(api, HState);

      if (wasActive) {
        Object.assign(HState, { s0: 0, s1: 0, winnerId: null, loserId: null, goalBy: -1 });
        resetTablePositions(HState, -1);
        HState.phase = (HState.p0 && HState.p1) ? 'ready' : 'waiting';
        broadcastMeta(api, HState, '참가자가 나가서 새 대진으로 준비됐어요');
        broadcastSnap(api, HState, null, true);
      } else broadcastMeta(api, HState);
    },

    clientEnter(api, C) {
      const initSnap = { px: W / 2, py: H / 2, pvx: 0, pvy: 0, m0x: W / 2, m0y: H * 0.82, m1x: W / 2, m1y: H * 0.18 };
      Object.assign(C, {
        dpr: Math.min(window.devicePixelRatio || 1, 2),
        meta: { phase: 'waiting', p0: null, p1: null, q: [], s0: 0, s1: 0, cd: 0, goalBy: -1, win: null, lose: null, stId: null, st: 0 },
        myRole: -1, prev: Object.assign({}, initSnap), curr: Object.assign({}, initSnap),
        snapTime: performance.now(), particles: [], trail: [], shake: 0, flashAlpha: 0, flashColor: '#facc15',
        bannerTime: 0, goFlashUntil: 0, hasDragged: false, lastSendTime: 0, lastSentX: -999, lastSentY: -999,
        pendingTarget: null, activePointer: null, keys: {}, keyTargetX: W / 2, keyTargetY: H * 0.82
      });

      api.root.innerHTML = `
        <style>
          .hockey-wrap{display:flex;flex-direction:column;gap:8px;align-items:center}
          .hockey-hud{width:100%;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;padding:8px 12px;background:rgba(15,23,42,.78);border:1px solid rgba(148,163,184,.22);border-radius:14px;font-size:.88rem;font-weight:700}
          .hockey-side{display:flex;align-items:center;gap:6px;min-width:0}
          .hockey-side.right{justify-content:flex-end;text-align:right}
          .hockey-pname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
          .hockey-dot{width:10px;height:10px;border-radius:50%;flex:0 0 auto}
          .hockey-score{font-size:1.25rem;font-weight:900;letter-spacing:.06em;color:#fde047;padding:2px 10px;border-radius:10px;background:rgba(30,41,59,.9)}
          .hockey-stage{position:relative;width:min(100%,calc(62vh * 360 / 520),360px);width:min(100%,calc(62dvh * 360 / 520),360px);aspect-ratio:360 / 520}
          .hockey-canvas{width:100%;height:100%;border-radius:16px;box-shadow:0 10px 28px rgba(0,0,0,.45)}
          .hockey-overlay{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.64);border-radius:16px;padding:16px;backdrop-filter:blur(4px)}
          .hockey-ov-card{width:100%;max-width:280px;text-align:center;background:rgba(15,23,42,.94);border:1px solid rgba(148,163,184,.28);border-radius:18px;padding:18px 16px;display:flex;flex-direction:column;gap:10px}
          .hockey-ov-title{font-size:1.28rem;font-weight:900;color:#fde047}
          .hockey-ov-desc{font-size:.94rem;color:#e2e8f0}
          .hockey-ov-next{font-size:.88rem;color:#93c5fd}
          .hockey-foot{width:100%;display:flex;flex-direction:column;gap:6px;align-items:center}
          .hockey-status{font-size:.84rem;color:#cbd5e1;text-align:center}
          .hockey-queue{width:100%;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px;padding:6px 10px;border-radius:12px;background:rgba(15,23,42,.6);border:1px solid rgba(148,163,184,.16)}
          .hockey-qlabel{font-size:.76rem;color:#94a3b8;font-weight:700;margin-right:2px}
          .hockey-qchip{font-size:.8rem;font-weight:600;color:#e2e8f0;background:rgba(30,41,59,.9);padding:3px 8px;border-radius:999px}
        </style>
        <div class="hockey-wrap fg-noselect">
          <div class="hockey-hud">
            <div class="hockey-side" id="hockey-hud-top"></div>
            <div class="hockey-score" id="hockey-score">0 : 0</div>
            <div class="hockey-side right" id="hockey-hud-bot"></div>
          </div>
          <div class="hockey-stage">
            <canvas class="fg-canvas hockey-canvas" id="hockey-canvas"></canvas>
            <div class="hockey-overlay hidden" id="hockey-overlay">
              <div class="hockey-ov-card">
                <div class="hockey-ov-title" id="hockey-ov-title"></div>
                <div class="hockey-ov-desc" id="hockey-ov-desc"></div>
                <div class="hockey-ov-next hidden" id="hockey-ov-next"></div>
                <button type="button" class="btn btn-primary btn-lg hidden" id="hockey-btn-next">다음 경기 시작 🏒</button>
                <div class="hint-text hidden" id="hockey-guest-wait">방장이 시작하면 시작돼요</div>
              </div>
            </div>
          </div>
          <div class="hockey-foot">
            <div class="hockey-status" id="hockey-status">준비 중...</div>
            <div class="hockey-queue hidden" id="hockey-queue"></div>
          </div>
        </div>`;

      const qs = (s) => api.root.querySelector(s);
      C.canvas = qs('#hockey-canvas');
      C.canvas.width = Math.round(W * C.dpr); C.canvas.height = Math.round(H * C.dpr);
      C.ctx = C.canvas.getContext('2d');
      C.elHudTop = qs('#hockey-hud-top'); C.elHudBot = qs('#hockey-hud-bot');
      C.elScore = qs('#hockey-score'); C.elStatus = qs('#hockey-status'); C.elQueue = qs('#hockey-queue');
      C.elOverlay = qs('#hockey-overlay'); C.elOvTitle = qs('#hockey-ov-title'); C.elOvDesc = qs('#hockey-ov-desc');
      C.elOvNextInfo = qs('#hockey-ov-next'); C.elBtnNext = qs('#hockey-btn-next'); C.elGuestWait = qs('#hockey-guest-wait');

      const sendTarget = (wx, wy, force) => {
        if (C.myRole !== 0 && C.myRole !== 1) return;
        const c = clampMalletPos(wx, wy, C.myRole === 0, api.clamp, 0);
        const rx = r1(c.x), ry = r1(c.y), now = performance.now();
        if (!force && Math.abs(rx - C.lastSentX) < 0.6 && Math.abs(ry - C.lastSentY) < 0.6) { C.pendingTarget = null; return; }
        if (!force && now - C.lastSendTime < INPUT_MIN_MS) { C.pendingTarget = { x: rx, y: ry }; return; }
        C.pendingTarget = null; C.lastSendTime = now;
        C.lastSentX = rx; C.lastSentY = ry; C.keyTargetX = rx; C.keyTargetY = ry;
        api.send({ t: 'move', x: rx, y: ry });
      };

      const pointerToWorld = (e) => {
        const rect = C.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const dispX = ((e.clientX - rect.left) / rect.width) * W;
        const dispY = ((e.clientY - rect.top) / rect.height) * H;
        return { x: dispX, y: C.myRole === 1 ? H - dispY : dispY };
      };

      api.listen(C.canvas, 'pointerdown', (e) => {
        if (C.myRole !== 0 && C.myRole !== 1) return;
        e.preventDefault(); C.activePointer = e.pointerId; C.hasDragged = true;
        try { C.canvas.setPointerCapture(e.pointerId); } catch (_) {}
        const pt = pointerToWorld(e); if (pt) sendTarget(pt.x, pt.y, true);
      });

      api.listen(C.canvas, 'pointermove', (e) => {
        if (e.pointerId !== C.activePointer || (C.myRole !== 0 && C.myRole !== 1)) return;
        e.preventDefault();
        const pt = pointerToWorld(e); if (pt) sendTarget(pt.x, pt.y, false);
      });

      const endPointer = (e) => {
        if (e.pointerId !== C.activePointer) return;
        C.activePointer = null;
        if (C.pendingTarget) sendTarget(C.pendingTarget.x, C.pendingTarget.y, true);
      };
      api.listen(C.canvas, 'pointerup', endPointer);
      api.listen(C.canvas, 'pointercancel', endPointer);

      const moveKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
      api.listen(window, 'keydown', (e) => { if (moveKeys.includes(e.code)) C.keys[e.code] = true; });
      api.listen(window, 'keyup', (e) => { if (C.keys[e.code]) C.keys[e.code] = false; });
      api.listen(C.elBtnNext, 'click', () => {
        if (!api.isHost) return;
        api.tone(580, 0.08, 'sine', 0.12);
        api.send({ t: 'next' });
      });

      updateClientHud(api, C);

      let lastFrame = performance.now();
      api.raf((now) => {
        const dt = Math.min((now - lastFrame) / 1000, 0.05);
        lastFrame = now;
        if (C.pendingTarget && now - C.lastSendTime >= INPUT_MIN_MS) sendTarget(C.pendingTarget.x, C.pendingTarget.y, true);
        if ((C.myRole === 0 || C.myRole === 1) && C.activePointer === null) {
          const kx = (C.keys.ArrowRight || C.keys.KeyD ? 1 : 0) - (C.keys.ArrowLeft || C.keys.KeyA ? 1 : 0);
          const ky = (C.keys.ArrowDown || C.keys.KeyS ? 1 : 0) - (C.keys.ArrowUp || C.keys.KeyW ? 1 : 0);
          if (kx !== 0 || ky !== 0) {
            C.hasDragged = true;
            const km = Math.hypot(kx, ky), step = 460 * dt, wyDir = C.myRole === 1 ? -ky : ky;
            sendTarget(C.keyTargetX + (kx / km) * step, C.keyTargetY + (wyDir / km) * step, false);
          }
        }
        drawTable(api, C, C.ctx, now, dt);
      });
    },

    clientMessage(api, C, data) {
      if (!data || typeof data !== 'object') return;
      if (data.t === 's') {
        const now = performance.now();
        if (data.snap) {
          C.prev = Object.assign({}, data); C.curr = Object.assign({}, data); C.trail.length = 0;
        } else {
          const a = api.clamp((now - C.snapTime) / 34, 0, 1);
          C.prev = {
            px: C.prev.px + (C.curr.px - C.prev.px) * a, py: C.prev.py + (C.curr.py - C.prev.py) * a,
            pvx: C.curr.pvx || 0, pvy: C.curr.pvy || 0,
            m0x: C.prev.m0x + (C.curr.m0x - C.prev.m0x) * a, m0y: C.prev.m0y + (C.curr.m0y - C.prev.m0y) * a,
            m1x: C.prev.m1x + (C.curr.m1x - C.prev.m1x) * a, m1y: C.prev.m1y + (C.curr.m1y - C.prev.m1y) * a
          };
          C.curr = Object.assign({}, data);
        }
        C.snapTime = now;
        if (data.hk) {
          const hy = C.myRole === 1 ? H - data.hy : data.hy;
          const col = data.hk === 'm' ? '#fde047' : data.hk === 'p' ? '#f8fafc' : '#38bdf8';
          spawnParticles(C, data.hx, hy, col, data.hk === 'm' ? 8 : 5, 0.7);
          if (data.hk === 'm' && (data.hv || 0) > 420) C.shake = Math.max(C.shake, 4);
          playHitSound(api, data.hk, data.hv);
        }
        return;
      }

      if (data.t === 'm') {
        const prevPhase = C.meta.phase, prevCd = C.meta.cd;
        C.meta = data;
        C.myRole = data.p0 === api.myId ? 0 : data.p1 === api.myId ? 1 : -1;
        if (C.myRole === 0 && (prevPhase !== data.phase || C.keyTargetY < H / 2)) { C.keyTargetX = W / 2; C.keyTargetY = H * 0.82; }
        else if (C.myRole === 1 && (prevPhase !== data.phase || C.keyTargetY > H / 2)) { C.keyTargetX = W / 2; C.keyTargetY = H * 0.18; }

        const now = performance.now();
        if (data.phase === 'countdown' && (prevPhase !== 'countdown' || prevCd !== data.cd)) {
          C.bannerTime = now; if (data.cd > 0) api.tone(440, 0.09, 'sine', 0.12);
        }
        if (data.phase === 'play' && prevPhase === 'countdown') {
          C.goFlashUntil = now + 650; api.tone(880, 0.15, 'triangle', 0.15);
        }
        if ((data.phase === 'goal' || data.phase === 'over') && prevPhase === 'play') {
          C.bannerTime = now;
          const sInfo = data.goalBy === 0 ? playerInfo(api, data.p0) : playerInfo(api, data.p1);
          C.flashColor = sInfo.color; C.flashAlpha = 0.42; C.shake = 10;
          const gy = data.goalBy === 0 ? 10 : H - 10;
          const dispGy = C.myRole === 1 ? H - gy : gy;
          spawnParticles(C, W / 2, dispGy, sInfo.color, 28, 1.35);
          spawnParticles(C, W / 2, dispGy, '#fde047', 16, 1.15);
          if (data.phase === 'over') api.fanfare();
          else playGoalSound(api, C.myRole !== -1 && data.goalBy === C.myRole, C.myRole !== -1 && data.goalBy !== C.myRole);
        }
        if (data.notice) api.toast(data.notice);
        updateClientHud(api, C);
      }
    }
  });
})();
