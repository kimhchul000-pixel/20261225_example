(() => {
  'use strict';

  const EMOJI_PAIRS = [
    ['🍎', '🍅'], ['🍊', '🍑'], ['🐶', '🦊'], ['🐱', '🐯'],
    ['🐻', '🐨'], ['🐸', '🐢'], ['😀', '😎'], ['😆', '😜'],
    ['😍', '🤩'], ['⭐', '☀️'], ['🌙', '🍌'], ['⚽', '🏀'],
    ['🚗', '🚕'], ['❤️', '💔'], ['🍕', '🍔'], ['🍩', '🍪'],
    ['🌸', '🌻'], ['🎈', '🎀'], ['👻', '💀'], ['🐧', '🐥'],
    ['🍓', '🍒'], ['🍦', '🧁'], ['🍉', '🥝'], ['🐙', '🦀']
  ];

  const TASK_KINDS = ['numbers', 'emoji', 'math'];
  const CANVAS_W = 360;
  const CANVAS_H = 215;

  function randInt(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function pickOtherPlayer(players, excludeId) {
    const others = players.filter((p) => p.id !== excludeId);
    return others.length ? others[Math.floor(Math.random() * others.length)] : null;
  }

  function drawRoundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function generateTask(taskId, prevKind) {
    let pool = TASK_KINDS;
    if (prevKind && Math.random() < 0.72) {
      pool = TASK_KINDS.filter((k) => k !== prevKind);
    }
    const kind = pool[Math.floor(Math.random() * pool.length)];

    if (kind === 'numbers') {
      return { id: taskId, kind: 'numbers', slots: shuffle([1, 2, 3, 4, 5, null]) };
    }

    if (kind === 'emoji') {
      const pair = EMOJI_PAIRS[Math.floor(Math.random() * EMOJI_PAIRS.length)];
      const flip = Math.random() < 0.5;
      const common = flip ? pair[0] : pair[1];
      const odd = flip ? pair[1] : pair[0];
      const oddIndex = randInt(0, 8);
      const items = Array.from({ length: 9 }, (_, i) => (i === oddIndex ? odd : common));
      return { id: taskId, kind: 'emoji', items, oddIndex };
    }

    // Simple arithmetic with 4 distinct positive choices
    const opRoll = Math.random();
    let a, b, answer, expr;
    if (opRoll < 0.4) {
      a = randInt(7, 26);
      b = randInt(4, 19);
      answer = a + b;
      expr = `${a} + ${b} = ?`;
    } else if (opRoll < 0.75) {
      a = randInt(14, 38);
      b = randInt(4, a - 3);
      answer = a - b;
      expr = `${a} - ${b} = ?`;
    } else {
      a = randInt(2, 9);
      b = randInt(3, 9);
      answer = a * b;
      expr = `${a} × ${b} = ?`;
    }

    const wrongSet = new Set();
    const offsets = shuffle([-10, -4, -3, -2, -1, 1, 2, 3, 4, 10]);
    for (let i = 0; i < offsets.length && wrongSet.size < 3; i++) {
      const cand = answer + offsets[i];
      if (cand > 0 && cand !== answer) wrongSet.add(cand);
    }
    for (let pad = 1; wrongSet.size < 3; pad++) {
      wrongSet.add(answer + pad);
    }
    return { id: taskId, kind: 'math', expr, choices: shuffle([answer, ...Array.from(wrongSet)]), answer };
  }

  // ==================== HOST LOGIC ====================
  function clearHostTimers(H) {
    if (H.loopId) { clearInterval(H.loopId); H.loopId = null; }
    if (H.cdTimer) { clearTimeout(H.cdTimer); H.cdTimer = null; }
  }

  function hostStartRound(api, H) {
    if (api.players.length < 2) {
      api.toast('최소 2명이 필요해요!');
      return;
    }
    clearHostTimers(H);
    H.gen += 1;
    const myGen = H.gen;
    H.round += 1;
    H.phase = 'countdown';
    H.lastSummary = null;
    H.passes = 0;
    H.holderId = null;
    H.lastPasserId = null;
    H.task = null;
    H.taskSolved = false;

    const stepCountdown = (n) => {
      if (H.gen !== myGen) return;
      if (api.players.length < 2) {
        H.phase = 'idle';
        api.broadcast({ t: 'idle', round: H.round, msg: '인원이 부족해 대기 중이에요' });
        return;
      }
      if (n > 0) {
        api.broadcast({ t: 'countdown', round: H.round, n });
        H.cdTimer = api.timeout(() => stepCountdown(n - 1), 720);
      } else {
        hostBeginPlay(api, H, myGen);
      }
    };
    stepCountdown(3);
  }

  function hostBeginPlay(api, H, myGen) {
    if (H.gen !== myGen) return;
    const players = api.players;
    if (players.length < 2) {
      H.phase = 'idle';
      api.broadcast({ t: 'idle', round: H.round });
      return;
    }
    const starter = players[Math.floor(Math.random() * players.length)];
    H.phase = 'play';
    H.holderId = starter.id;
    H.lastPasserId = null;
    H.passes = 0;
    H.taskId += 1;
    H.taskSolved = false;
    H.task = generateTask(H.taskId, null);
    // Secret fuse duration: 20s to 45s (never revealed until explosion)
    H.fuseMs = Math.round((20 + Math.random() * 25) * 1000);
    H.startTime = Date.now();
    H.nextTickAt = H.startTime + 620;

    api.broadcast({
      t: 'play', round: H.round, holderId: H.holderId,
      lastPasserId: null, passes: 0, task: H.task, urgency: 0, viaShake: false
    });
    H.loopId = api.interval(() => hostTick(api, H, myGen), 50);
  }

  function hostTick(api, H, myGen) {
    if (H.gen !== myGen || H.phase !== 'play') return;
    const now = Date.now();
    const elapsed = now - H.startTime;
    if (elapsed >= H.fuseMs) {
      hostExplode(api, H);
      return;
    }
    if (now >= H.nextTickAt) {
      const progress = api.clamp(elapsed / H.fuseMs, 0, 0.99);
      const delay = api.clamp(Math.round(780 - 655 * Math.pow(progress, 1.35)), 125, 780);
      H.nextTickAt = now + delay;
      api.broadcast({ t: 'tick', u: Math.round(progress * 100) / 100 });
    }
  }

  function hostExplode(api, H) {
    clearHostTimers(H);
    H.phase = 'exploded';
    const players = api.players;
    const victimId = H.holderId;
    const victim = api.player(victimId);
    const closerId = (H.lastPasserId && H.lastPasserId !== victimId && api.player(H.lastPasserId))
      ? H.lastPasserId
      : null;

    const awards = players.map((p) => {
      let pts = 2;
      let role = 'survivor';
      if (p.id === victimId) { pts = 0; role = 'victim'; }
      else if (p.id === closerId) { pts = 3; role = 'closer'; }
      if (pts > 0) api.addScore(p.id, pts);
      return { id: p.id, name: p.name, avatar: p.avatar, pts, role };
    });
    api.syncScores();

    H.lastSummary = {
      t: 'explode',
      round: H.round,
      victimId,
      victimName: victim ? victim.name : '탈락자',
      victimAvatar: victim ? victim.avatar : '💣',
      lastPasserId: closerId,
      passes: H.passes,
      fuseSec: Math.round(H.fuseMs / 100) / 10,
      awards
    };
    api.broadcast(H.lastSummary);
  }

  // ==================== CLIENT STYLES ====================
  const GAME_CSS = `
    .bomb-red-vignette { position:fixed; inset:0; pointer-events:none; z-index:40; opacity:0;
      transition:opacity 0.15s ease; box-shadow:inset 0 0 70px 18px rgba(239,68,68,0.85);
      background:radial-gradient(circle at center, transparent 48%, rgba(220,38,38,0.35) 100%); }
    .bomb-red-vignette.active { opacity:1; animation:bombPulseRed var(--bomb-pulse-dur,0.9s) ease-in-out infinite; }
    @keyframes bombPulseRed { 0%,100%{opacity:0.32} 50%{opacity:0.96} }
    @keyframes bombShakeBtn { 0%,100%{transform:translateX(0)} 25%{transform:translateX(-6px)} 75%{transform:translateX(6px)} }
    .bomb-hud { display:flex; align-items:center; justify-content:space-between; gap:6px; }
    .bomb-hud-left { display:flex; align-items:center; gap:6px; }
    .bomb-shake-btn { font-size:0.78rem; padding:6px 10px; white-space:nowrap; border:1px solid rgba(148,163,184,0.25); }
    .bomb-shake-btn.on { background:rgba(16,185,129,0.24); border-color:rgba(16,185,129,0.65); color:#6ee7b7; }
    .bomb-panel { padding:14px; transition:border-color 0.2s ease, box-shadow 0.2s ease; }
    .bomb-panel.danger { border-color:rgba(239,68,68,0.85); box-shadow:0 0 22px rgba(239,68,68,0.32); background:rgba(69,10,10,0.62); }
    .bomb-panel.ready { border-color:rgba(16,185,129,0.85); box-shadow:0 0 22px rgba(16,185,129,0.28); background:rgba(6,78,59,0.45); }
    .bomb-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:10px; gap:8px; }
    .bomb-head-title { font-size:1rem; font-weight:800; }
    .bomb-head-sub { font-size:0.82rem; color:#cbd5e1; font-weight:600; }
    .bomb-num-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:10px; }
    .bomb-num-btn { height:66px; border-radius:16px; border:2px solid rgba(255,255,255,0.22);
      background:linear-gradient(145deg,#334155,#1e293b); color:#fff; font-size:1.75rem; font-weight:900;
      cursor:pointer; touch-action:manipulation; transition:transform 0.08s ease, background 0.12s ease; }
    .bomb-num-btn:active { transform:scale(0.93); }
    .bomb-num-btn.done { background:linear-gradient(145deg,#059669,#10b981); border-color:#6ee7b7; opacity:0.55; transform:scale(0.94); }
    .bomb-num-blank { height:66px; border-radius:16px; border:1px dashed rgba(148,163,184,0.16);
      background:rgba(15,23,42,0.22); display:flex; align-items:center; justify-content:center; font-size:1.2rem; opacity:0.35; }
    .bomb-emoji-grid { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; }
    .bomb-emoji-btn { height:58px; border-radius:14px; border:2px solid rgba(255,255,255,0.16);
      background:rgba(15,23,42,0.65); font-size:2rem; cursor:pointer; display:flex; align-items:center; justify-content:center; touch-action:manipulation; }
    .bomb-emoji-btn:active { transform:scale(0.92); }
    .bomb-math-expr { text-align:center; font-size:2rem; font-weight:900; letter-spacing:0.04em; color:#fde68a; padding:6px 0 12px; }
    .bomb-math-grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
    .bomb-math-btn { height:60px; border-radius:14px; border:2px solid rgba(255,255,255,0.2);
      background:linear-gradient(145deg,#334155,#1e293b); color:#fff; font-size:1.45rem; font-weight:900; cursor:pointer; touch-action:manipulation; }
    .bomb-math-btn:active { transform:scale(0.94); }
    .bomb-num-btn.wrong,.bomb-emoji-btn.wrong,.bomb-math-btn.wrong {
      background:#dc2626 !important; border-color:#fca5a5 !important; animation:bombShakeBtn 0.28s ease; }
    .bomb-target-grid { display:grid; grid-template-columns:repeat(2,1fr); gap:10px; }
    .bomb-target-grid.single { grid-template-columns:1fr; }
    .bomb-target-btn { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:14px;
      border-radius:16px; border:2px solid var(--p-col,#f59e0b); background:rgba(15,23,42,0.78); color:#fff;
      font-size:1.05rem; font-weight:800; cursor:pointer; touch-action:manipulation; box-shadow:0 4px 14px rgba(0,0,0,0.3); }
    .bomb-target-btn:active { transform:scale(0.95); }
    .bomb-target-left { display:flex; align-items:center; gap:8px; min-width:0; }
    .bomb-target-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .bomb-throw-tag { font-size:0.78rem; padding:4px 8px; border-radius:999px; background:rgba(245,158,11,0.25); color:#fde68a; flex:0 0 auto; }
    .bomb-strip { display:flex; flex-wrap:wrap; gap:6px; justify-content:center; margin-top:10px; }
    .bomb-pchip { display:inline-flex; align-items:center; gap:5px; padding:5px 10px; border-radius:999px;
      background:rgba(15,23,42,0.62); border:1.5px solid rgba(148,163,184,0.2); font-size:0.84rem; font-weight:700; }
    .bomb-pchip.holding { background:rgba(239,68,68,0.28); border-color:#ef4444; color:#fecaca; }
    .bomb-pchip.lastpass { border-color:rgba(245,158,11,0.65); }
    .bomb-spec-box { text-align:center; padding:8px 4px 2px; }
    .bomb-spec-status { font-size:1.05rem; font-weight:800; margin-bottom:4px; }
    .bomb-rules { font-size:0.88rem; line-height:1.55; color:#cbd5e1; text-align:center; margin:4px 0 12px; }
    .bomb-res-head { text-align:center; margin-bottom:10px; }
    .bomb-res-title { font-size:1.25rem; font-weight:900; color:#fca5a5; }
    .bomb-res-meta { font-size:0.84rem; color:#cbd5e1; margin-top:4px; }
  `;

  // ==================== CLIENT AUDIO, HAPTICS & VFX ====================
  function vibrate(pattern) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch (_) {}
  }

  function clearLockTimer(C) {
    if (C.lockTimer) { clearTimeout(C.lockTimer); C.lockTimer = null; }
    C.inputLocked = false;
  }

  function playTickSound(api, C, urgency) {
    C.tickAlt = !C.tickAlt;
    const base = 520 + urgency * 540;
    const freq = C.tickAlt ? base : base * 0.85;
    api.tone(freq, 0.045, 'triangle', 0.07 + urgency * 0.09);
    if (C.holderId === api.myId && urgency > 0.72) vibrate(25);
  }

  function playPassSound(api) {
    api.tone(420, 0.07, 'sine', 0.12);
    api.timeout(() => api.tone(680, 0.09, 'triangle', 0.14), 55);
  }

  function playExplodeSound(api) {
    api.buzzer();
    api.tone(110, 0.42, 'sawtooth', 0.18);
    api.timeout(() => api.tone(72, 0.48, 'square', 0.14), 90);
    api.timeout(() => api.tone(55, 0.45, 'sawtooth', 0.12), 200);
  }

  function spawnFuseSparks(C, x, y, count, urgency) {
    const colors = ['#ffffff', '#fef08a', '#fb923c', '#ef4444'];
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * 0.8 + (Math.random() - 0.5) * 2.4;
      const spd = 45 + Math.random() * (95 + urgency * 90);
      C.particles.push({
        x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 20,
        life: 0.25 + Math.random() * 0.35, maxLife: 0.6,
        size: 1.8 + Math.random() * 2.6,
        color: colors[Math.floor(Math.random() * colors.length)],
        gravity: 220
      });
    }
  }

  function spawnPassBurst(C, x, y) {
    const colors = ['#fde047', '#38bdf8', '#a78bfa', '#ffffff'];
    for (let i = 0; i < 22; i++) {
      const ang = (Math.PI * 2 * i) / 22 + Math.random() * 0.2;
      const spd = 70 + Math.random() * 110;
      C.particles.push({
        x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd,
        life: 0.35 + Math.random() * 0.25, maxLife: 0.6,
        size: 2.5 + Math.random() * 2.5,
        color: colors[Math.floor(Math.random() * colors.length)],
        gravity: 90
      });
    }
  }

  function spawnExplosion(C, cx, cy) {
    const fireCols = ['#ffffff', '#fef08a', '#fb923c', '#ef4444', '#dc2626'];
    for (let i = 0; i < 78; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 50 + Math.random() * 280;
      const isSmoke = i > 58;
      C.particles.push({
        x: cx + (Math.random() - 0.5) * 14,
        y: cy + (Math.random() - 0.5) * 14,
        vx: Math.cos(ang) * spd * (isSmoke ? 0.45 : 1),
        vy: Math.sin(ang) * spd * (isSmoke ? 0.45 : 1) - (isSmoke ? 30 : 10),
        life: isSmoke ? 0.9 + Math.random() * 0.7 : 0.45 + Math.random() * 0.65,
        maxLife: 1.4,
        size: isSmoke ? 8 + Math.random() * 12 : 3 + Math.random() * 6,
        color: isSmoke ? '#64748b' : fireCols[Math.floor(Math.random() * fireCols.length)],
        gravity: isSmoke ? -25 : 240
      });
    }
    C.rings.push({ x: cx, y: cy, r: 10, maxR: 170, life: 0.55, maxLife: 0.55, color: '#fef08a' });
    C.rings.push({ x: cx, y: cy, r: 6, maxR: 130, life: 0.42, maxLife: 0.42, color: '#ef4444' });
    C.flash = 1.0;
    C.shakeAmt = 14;
  }

  function fusePointAt(t, bx, by, r) {
    const x0 = bx + r * 0.28, y0 = by - r * 0.96;
    const x1 = bx + r * 1.15, y1 = by - r * 1.65;
    const x2 = bx + r * 1.65, y2 = by - r * 0.55;
    const u = 1 - t;
    return {
      x: u * u * x0 + 2 * u * t * x1 + t * t * x2,
      y: u * u * y0 + 2 * u * t * y1 + t * t * y2
    };
  }

  function renderCanvas(api, C, dt, now) {
    const ctx = C.ctx;
    if (!ctx) return;

    const isMine = C.phase === 'play' && C.holderId === api.myId;
    const urgency = C.urgency || 0;

    C.tickPulse = Math.max(0, C.tickPulse - dt * 4.5);
    C.flash = Math.max(0, C.flash - dt * 2.4);
    C.shakeAmt = Math.max(0, C.shakeAmt - dt * 22);
    C.passAnim = Math.max(0, C.passAnim - dt * 2.6);
    C.cdPop = Math.max(0, C.cdPop - dt * 2.5);
    C.goPop = Math.max(0, C.goPop - dt * 1.7);

    ctx.save();
    let sx = 0, sy = 0;
    if (C.shakeAmt > 0.2) {
      sx = (Math.random() - 0.5) * C.shakeAmt * 2;
      sy = (Math.random() - 0.5) * C.shakeAmt * 2;
    } else if (C.phase === 'play' && urgency > 0.55) {
      const micro = (urgency - 0.55) * 4.5;
      sx = (Math.random() - 0.5) * micro;
      sy = (Math.random() - 0.5) * micro;
    }
    ctx.translate(sx, sy);

    // Stage background
    const bgGrad = ctx.createRadialGradient(CANVAS_W / 2, CANVAS_H * 0.54, 15, CANVAS_W / 2, CANVAS_H * 0.54, 210);
    if (C.phase === 'exploded') {
      bgGrad.addColorStop(0, '#450a0a');
      bgGrad.addColorStop(1, '#0b1220');
    } else if (isMine) {
      const redGlow = 0.28 + 0.28 * Math.sin(now * (0.006 + urgency * 0.015)) + urgency * 0.22;
      bgGrad.addColorStop(0, `rgba(220,38,38,${api.clamp(redGlow, 0.2, 0.72)})`);
      bgGrad.addColorStop(1, '#140914');
    } else if (C.phase === 'play') {
      const ambGlow = 0.14 + urgency * 0.22 + C.tickPulse * 0.15;
      bgGrad.addColorStop(0, `rgba(245,158,11,${api.clamp(ambGlow, 0.12, 0.52)})`);
      bgGrad.addColorStop(1, '#0b1220');
    } else {
      bgGrad.addColorStop(0, '#1e293b');
      bgGrad.addColorStop(1, '#0b1220');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(-20, -20, CANVAS_W + 40, CANVAS_H + 40);

    // Radar rings
    ctx.strokeStyle = isMine ? 'rgba(248,113,113,0.14)' : 'rgba(148,163,184,0.08)';
    ctx.lineWidth = 1.5;
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(CANVAS_W / 2, CANVAS_H * 0.56, 40 * i, 0, Math.PI * 2);
      ctx.stroke();
    }

    const bx = CANVAS_W / 2 - 8;
    const by = CANVAS_H * 0.62;

    if (C.phase !== 'exploded') {
      const idleBob = Math.sin(now * 0.004) * 3;
      const arcY = C.passAnim > 0 ? -Math.sin(C.passAnim * Math.PI) * 34 : 0;
      const arcX = C.passAnim > 0 ? Math.sin(C.passAnim * Math.PI * 2) * 14 : 0;
      const r = 42 * (1 + C.tickPulse * (0.07 + urgency * 0.09));
      const cx = bx + arcX;
      const cy = by + idleBob + arcY;

      // Shadow
      ctx.fillStyle = 'rgba(0,0,0,0.42)';
      ctx.beginPath();
      ctx.ellipse(cx, by + 48, 36 * (1 - Math.abs(arcY) * 0.01), 9, 0, 0, Math.PI * 2);
      ctx.fill();

      // Fuse rope (burns shorter with urgency + subtle wobble)
      const wobble = C.phase === 'play' ? Math.sin(now * 0.003) * 0.04 : 0;
      const fuseLen = C.phase === 'play' ? api.clamp(1 - urgency * 0.84 + wobble, 0.12, 1.0) : 1.0;

      ctx.strokeStyle = '#d6b37c';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i <= 16; i++) {
        const pt = fusePointAt((i / 16) * fuseLen, cx, cy, r);
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Burning flame & continuous sparks
      const tip = fusePointAt(fuseLen, cx, cy, r);
      if (C.phase === 'play') {
        C.sparkAccum += dt * (22 + urgency * 45);
        if (C.sparkAccum >= 1) {
          const n = Math.floor(C.sparkAccum);
          C.sparkAccum -= n;
          spawnFuseSparks(C, tip.x, tip.y, Math.min(n, 4), urgency);
        }
        const flR = 9 + urgency * 7 + Math.sin(now * 0.04) * 3;
        const fGrad = ctx.createRadialGradient(tip.x, tip.y, 1, tip.x, tip.y, flR * 1.9);
        fGrad.addColorStop(0, '#ffffff');
        fGrad.addColorStop(0.35, '#fef08a');
        fGrad.addColorStop(0.7, '#f97316');
        fGrad.addColorStop(1, 'rgba(239,68,68,0)');
        ctx.fillStyle = fGrad;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, flR * 1.9, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Metal cap
      ctx.save();
      ctx.translate(cx + r * 0.2, cy - r * 0.92);
      ctx.rotate(0.28);
      ctx.fillStyle = '#64748b';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      drawRoundRect(ctx, -13, -7, 26, 14, 4);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Bomb sphere
      const bodyGrad = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
      if (C.phase === 'play' && (urgency > 0.65 || C.tickPulse > 0.45)) {
        const hot = api.clamp(urgency * 0.7 + C.tickPulse * 0.5, 0, 1);
        bodyGrad.addColorStop(0, '#64748b');
        bodyGrad.addColorStop(0.45, `rgb(${Math.round(40 + hot * 120)},${Math.round(35 - hot * 15)},${Math.round(52 - hot * 25)})`);
        bodyGrad.addColorStop(1, '#090d16');
      } else {
        bodyGrad.addColorStop(0, '#475569');
        bodyGrad.addColorStop(0.5, '#1e293b');
        bodyGrad.addColorStop(1, '#090d16');
      }
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isMine ? 'rgba(248,113,113,0.78)' : 'rgba(148,163,184,0.35)';
      ctx.lineWidth = isMine ? 2.5 : 1.5;
      ctx.stroke();

      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.ellipse(cx - r * 0.34, cy - r * 0.32, r * 0.24, r * 0.13, -0.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${Math.round(r * 0.64)}px sans-serif`;
      const face = C.phase !== 'play' ? '💣' : urgency > 0.75 ? '🥵' : urgency > 0.4 ? '😬' : '🔥';
      ctx.fillText(face, cx, cy + 3);
    } else {
      ctx.fillStyle = 'rgba(239,68,68,0.22)';
      ctx.beginPath();
      ctx.arc(CANVAS_W / 2, CANVAS_H * 0.54, 62, 0, Math.PI * 2);
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '54px sans-serif';
      ctx.fillText('💥', CANVAS_W / 2, CANVAS_H * 0.48);
      if (C.summary) {
        ctx.font = 'bold 18px sans-serif';
        ctx.fillStyle = '#fef2f2';
        ctx.fillText(`${C.summary.victimAvatar} ${C.summary.victimName} 펑!!`, CANVAS_W / 2, CANVAS_H * 0.8, CANVAS_W - 36);
      }
    }

    // Shockwave rings
    for (let i = C.rings.length - 1; i >= 0; i--) {
      const rg = C.rings[i];
      rg.life -= dt;
      if (rg.life <= 0) { C.rings.splice(i, 1); continue; }
      const p = 1 - rg.life / rg.maxLife;
      ctx.strokeStyle = rg.color;
      ctx.globalAlpha = 1 - p;
      ctx.lineWidth = 6 * (1 - p) + 1;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, rg.r + (rg.maxR - rg.r) * p, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Particles
    for (let i = C.particles.length - 1; i >= 0; i--) {
      const pt = C.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) { C.particles.splice(i, 1); continue; }
      pt.vy += pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      ctx.globalAlpha = api.clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Top holder banner
    if (C.phase === 'play' && C.holderId) {
      const holder = api.player(C.holderId);
      const label = holder
        ? (isMine ? `🚨 내가 들고 있어요! (${holder.avatar} ${holder.name})` : `💣 ${holder.avatar} ${holder.name} 보유 중!`)
        : '💣 폭탄 진행 중!';
      ctx.fillStyle = isMine ? 'rgba(220,38,38,0.88)' : 'rgba(15,23,42,0.84)';
      ctx.strokeStyle = isMine ? '#fca5a5' : api.colorOf(C.holderId);
      ctx.lineWidth = 2;
      drawRoundRect(ctx, 22, 10, CANVAS_W - 44, 34, 17);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, CANVAS_W / 2, 27, CANVAS_W - 64);
    }

    // Floating pass label
    if (C.passAnim > 0 && C.passLabel) {
      ctx.globalAlpha = api.clamp(C.passAnim * 1.4, 0, 1);
      ctx.font = 'bold 15px sans-serif';
      ctx.fillStyle = '#fde047';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(C.passLabel, CANVAS_W / 2, CANVAS_H - 15 - (1 - C.passAnim) * 14, CANVAS_W - 30);
      ctx.globalAlpha = 1;
    }

    // Countdown "3, 2, 1" & "시작!" pop
    if (C.phase === 'countdown' && C.countdownNum > 0) {
      ctx.fillStyle = 'rgba(2,6,23,0.52)';
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
      const s = 1 + C.cdPop * 0.45;
      ctx.save();
      ctx.translate(CANVAS_W / 2, CANVAS_H / 2);
      ctx.scale(s, s);
      ctx.font = '900 72px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fde047';
      ctx.fillText(String(C.countdownNum), 0, 0);
      ctx.restore();
    } else if (C.goPop > 0) {
      ctx.save();
      ctx.globalAlpha = api.clamp(C.goPop * 1.4, 0, 1);
      const s = 0.9 + (1 - C.goPop) * 0.35;
      ctx.translate(CANVAS_W / 2, CANVAS_H * 0.56);
      ctx.scale(s, s);
      ctx.font = '900 44px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 6;
      ctx.strokeText('시작!', 0, 0);
      ctx.fillStyle = '#fde047';
      ctx.fillText('시작!', 0, 0);
      ctx.restore();
    }

    if (C.flash > 0) {
      ctx.fillStyle = `rgba(255,240,200,${C.flash * 0.78})`;
      ctx.fillRect(-20, -20, CANVAS_W + 40, CANVAS_H + 40);
    }
    ctx.restore();
  }

  // ==================== CLIENT UI ====================
  function updateHud(api, C) {
    if (!C.el) return;
    C.el.roundPill.textContent = C.round > 0 ? `라운드 ${C.round}` : '준비';
    C.el.passesPill.textContent = `패스 ${C.passes}회`;

    const isMine = C.phase === 'play' && C.holderId === api.myId;
    const pulseDur = api.clamp(1.05 - (C.urgency || 0) * 0.72, 0.28, 1.05);
    C.el.vignette.style.setProperty('--bomb-pulse-dur', `${pulseDur.toFixed(2)}s`);
    C.el.vignette.classList.toggle('active', isMine);

    C.el.shakeBtn.classList.toggle('on', !!C.shakeEnabled);
    C.el.shakeBtn.textContent = C.shakeEnabled ? '📳 흔들기 ON' : '📳 흔들기 OFF';
  }

  function renderPlayerChipsHtml(api, C) {
    return api.players.map((p) => {
      const isHolder = C.phase === 'play' && p.id === C.holderId;
      const isLast = C.phase === 'play' && p.id === C.lastPasserId;
      const cls = 'bomb-pchip' + (isHolder ? ' holding' : isLast ? ' lastpass' : '');
      return `<span class="${cls}">${api.escape(p.avatar)} ${api.escape(p.name)}${isHolder ? ' 💣' : ''}</span>`;
    }).join('');
  }

  function triggerWrongFeedback(api, btn, C, lockMs) {
    api.tone(170, 0.16, 'sawtooth', 0.12);
    vibrate(60);
    btn.classList.remove('wrong');
    void btn.offsetWidth;
    btn.classList.add('wrong');
    if (lockMs > 0) {
      clearLockTimer(C);
      C.inputLocked = true;
      C.lockTimer = api.timeout(() => { C.inputLocked = false; C.lockTimer = null; }, lockMs);
    }
  }

  function onTaskSolved(api, C) {
    clearLockTimer(C);
    C.localSolved = true;
    C.holderSolved = true;
    api.tone(660, 0.08, 'triangle', 0.15);
    api.timeout(() => api.tone(880, 0.12, 'triangle', 0.16), 70);
    vibrate(40);
    api.send({ t: 'solved', taskId: C.task ? C.task.id : 0 });
    renderPanel(api, C);
  }

  function sendPass(api, C, targetId, viaShake) {
    if (C.phase !== 'play' || C.holderId !== api.myId || !C.localSolved) return;
    const taskId = C.task ? C.task.id : 0;
    if (C.passSentTaskId === taskId) return;
    if (!api.player(targetId)) {
      renderPanel(api, C);
      return;
    }
    C.passSentTaskId = taskId;
    api.send({ t: 'pass', targetId, taskId, viaShake: !!viaShake });
  }

  function renderPanel(api, C) {
    const panel = C.el.panel;
    panel.className = 'card bomb-panel fg-noselect';

    if (C.phase === 'idle') {
      panel.innerHTML = `
        <div class="bomb-rules">
          💣 도화선 시간(20~45초)은 <strong>아무도 몰라요!</strong><br />
          폭탄을 받으면 <strong>미션을 풀고</strong> 다른 가족에게 던지세요.<br />
          폭발 시 나머지 전원 <strong>+2점</strong>, 마지막 패스 <strong>+1점 보너스!</strong>
        </div>
        ${api.isHost
          ? '<button type="button" class="btn btn-primary btn-lg" data-act="start">폭탄 돌리기 시작! 💣</button>'
          : '<p class="status-text">방장이 시작하면 시작돼요 ⏳</p>'}
        <div class="bomb-strip">${renderPlayerChipsHtml(api, C)}</div>
      `;
      const btn = panel.querySelector('[data-act="start"]');
      if (btn) btn.addEventListener('click', () => api.send({ t: 'start' }));
      return;
    }

    if (C.phase === 'countdown') {
      panel.innerHTML = `
        <div class="bomb-spec-box">
          <div class="bomb-spec-status">💣 곧 시작합니다! 긴장하세요...</div>
          <p class="hint-text">누구에게 첫 폭탄이 떨어질까요?</p>
          <div class="bomb-strip">${renderPlayerChipsHtml(api, C)}</div>
        </div>
      `;
      return;
    }

    if (C.phase === 'exploded' && C.summary) {
      const s = C.summary;
      const rows = (s.awards || []).map((a) => {
        const badge = a.role === 'victim' ? '💥 폭발!' : a.role === 'closer' ? '🎯 막타 패스!' : '🛡️ 생존';
        const ptStr = a.role === 'victim' ? '+0점' : a.role === 'closer' ? `+${a.pts}점 (+1 보너스)` : `+${a.pts}점`;
        return `<li class="rank-item"><span>${api.escape(a.avatar)} ${api.escape(a.name)} <small style="color:#94a3b8;">${badge}</small></span><span class="rank-val">${ptStr}</span></li>`;
      }).join('');

      panel.innerHTML = `
        <div class="bomb-res-head">
          <div class="bomb-res-title">💥 ${api.escape(s.victimAvatar)} ${api.escape(s.victimName)} 폭발!</div>
          <div class="bomb-res-meta">총 <strong>${s.passes}회</strong> 패스 · 비밀 도화선 <strong>${s.fuseSec}초</strong></div>
        </div>
        <ul class="rank-list">${rows}</ul>
        <div class="mt-12">
          ${api.isHost
            ? '<button type="button" class="btn btn-primary btn-lg" data-act="next">다음 라운드 시작! 💣</button>'
            : '<p class="status-text">방장이 다음 라운드를 시작하면 계속돼요</p>'}
        </div>
      `;
      const btn = panel.querySelector('[data-act="next"]');
      if (btn) btn.addEventListener('click', () => api.send({ t: 'start' }));
      return;
    }

    // Playing - spectator
    if (C.holderId !== api.myId) {
      const holder = api.player(C.holderId);
      const hName = holder ? `${api.escape(holder.avatar)} ${api.escape(holder.name)}` : '누군가';
      const subText = C.holderSolved
        ? '🎯 미션 완료! 던질 사람을 고르는 중!!'
        : '⚡ 폭탄 해체 미션을 푸는 중이에요...';
      panel.innerHTML = `
        <div class="bomb-spec-box">
          <div class="bomb-spec-status">${hName} 님이 폭탄을 들고 있어요!</div>
          <p class="hint-text">${subText}</p>
          <div class="bomb-strip">${renderPlayerChipsHtml(api, C)}</div>
        </div>
      `;
      return;
    }

    // Playing - holder ready to pass
    if (C.localSolved) {
      panel.classList.add('ready');
      const targets = api.players.filter((p) => p.id !== api.myId);
      const gridCls = targets.length <= 1 ? 'bomb-target-grid single' : 'bomb-target-grid';
      const btnsHtml = targets.map((p) => `
        <button type="button" class="bomb-target-btn" data-target="${api.escape(p.id)}" style="--p-col:${api.colorOf(p.id)}">
          <span class="bomb-target-left">
            <span style="font-size:1.45rem;">${api.escape(p.avatar)}</span>
            <span class="bomb-target-name">${api.escape(p.name)}</span>
          </span>
          <span class="bomb-throw-tag">던지기 💣</span>
        </button>
      `).join('');

      panel.innerHTML = `
        <div class="bomb-head">
          <span class="bomb-head-title">✅ 미션 성공! 빨리 던지세요!</span>
          <span class="bomb-head-sub">${C.shakeEnabled ? '📳 흔들어도 랜덤 패스!' : '대상 선택'}</span>
        </div>
        <div class="${gridCls}">${btnsHtml}</div>
      `;
      panel.querySelectorAll('[data-target]').forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          sendPass(api, C, btn.getAttribute('data-target'), false);
        });
      });
      return;
    }

    // Playing - holder mini-task
    panel.classList.add('danger');
    const task = C.task;
    if (!task) return;

    if (task.kind === 'numbers') {
      const cells = task.slots.map((val) => (
        val == null
          ? '<div class="bomb-num-blank">💣</div>'
          : `<button type="button" class="bomb-num-btn${val < C.nextNum ? ' done' : ''}" data-num="${val}">${val}</button>`
      )).join('');
      panel.innerHTML = `
        <div class="bomb-head">
          <span class="bomb-head-title">🔢 1부터 5까지 순서대로!</span>
          <span class="bomb-head-sub">다음: <strong data-role="nextnum">${C.nextNum}</strong></span>
        </div>
        <div class="bomb-num-grid">${cells}</div>
      `;
      const nextEl = panel.querySelector('[data-role="nextnum"]');
      panel.querySelectorAll('[data-num]').forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          if (C.phase !== 'play' || C.holderId !== api.myId || C.localSolved) return;
          const num = Number(btn.getAttribute('data-num'));
          if (num === C.nextNum) {
            api.tone(420 + num * 95, 0.08, 'triangle', 0.14);
            btn.classList.add('done');
            C.nextNum += 1;
            if (C.nextNum > 5) onTaskSolved(api, C);
            else if (nextEl) nextEl.textContent = String(C.nextNum);
          } else if (num > C.nextNum) {
            triggerWrongFeedback(api, btn, C, 0);
          }
        });
      });
      return;
    }

    if (task.kind === 'emoji') {
      const cells = task.items.map((em, idx) => `<button type="button" class="bomb-emoji-btn" data-idx="${idx}">${em}</button>`).join('');
      panel.innerHTML = `
        <div class="bomb-head">
          <span class="bomb-head-title">👀 다른 그림 1개 찾기!</span>
          <span class="bomb-head-sub">빠르게 터치!</span>
        </div>
        <div class="bomb-emoji-grid">${cells}</div>
      `;
      panel.querySelectorAll('[data-idx]').forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          if (C.phase !== 'play' || C.holderId !== api.myId || C.localSolved || C.inputLocked) return;
          if (Number(btn.getAttribute('data-idx')) === task.oddIndex) onTaskSolved(api, C);
          else triggerWrongFeedback(api, btn, C, 380);
        });
      });
      return;
    }

    const choiceBtns = task.choices.map((val) => `<button type="button" class="bomb-math-btn" data-ans="${val}">${val}</button>`).join('');
    panel.innerHTML = `
      <div class="bomb-head">
        <span class="bomb-head-title">🧮 암산 풀고 던지기!</span>
        <span class="bomb-head-sub">정답을 누르세요</span>
      </div>
      <div class="bomb-math-expr">${api.escape(task.expr)}</div>
      <div class="bomb-math-grid">${choiceBtns}</div>
    `;
    panel.querySelectorAll('[data-ans]').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (C.phase !== 'play' || C.holderId !== api.myId || C.localSolved || C.inputLocked) return;
        if (Number(btn.getAttribute('data-ans')) === task.answer) onTaskSolved(api, C);
        else triggerWrongFeedback(api, btn, C, 420);
      });
    });
  }

  function applyHolderState(api, C, data, isPass) {
    clearLockTimer(C);
    C.phase = 'play';
    C.holderId = data.holderId;
    C.lastPasserId = data.lastPasserId || null;
    C.passes = data.passes || 0;
    C.task = data.task || null;
    C.urgency = typeof data.urgency === 'number' ? data.urgency : C.urgency;
    C.nextNum = 1;
    C.localSolved = false;
    C.holderSolved = !!data.taskSolved;
    C.passSentTaskId = 0;
    if (typeof data.round === 'number') C.round = data.round;

    if (isPass) {
      playPassSound(api);
      C.passAnim = 1.0;
      const toP = api.player(data.holderId);
      const prefix = data.viaShake ? '📳 흔들어 패스! → ' : '💨 패스! → ';
      C.passLabel = toP ? `${prefix}${toP.avatar} ${toP.name}` : '💨 패스!';
      spawnPassBurst(C, CANVAS_W / 2 - 8, CANVAS_H * 0.56);
    } else if (!data.lateJoin) {
      api.tone(880, 0.15, 'triangle', 0.16);
      C.goPop = 1.0;
      C.passAnim = 0.85;
      C.passLabel = '🔥 폭탄이 떨어졌어요!';
    }

    if (C.holderId === api.myId) vibrate(80);
    updateHud(api, C);
    renderPanel(api, C);
  }

  // ==================== PLUGIN REGISTRATION ====================
  window.registerGame({
    id: 'bomb',
    title: '폭탄 돌리기',
    emoji: '💣',
    desc: '미션 풀고 폭탄 패스!',
    minPlayers: 2,

    hostStart(api, H) {
      Object.assign(H, {
        phase: 'idle', round: 0, gen: 0, taskId: 0,
        holderId: null, lastPasserId: null, passes: 0,
        task: null, taskSolved: false, fuseMs: 30000,
        startTime: 0, nextTickAt: 0, loopId: null, cdTimer: null, lastSummary: null
      });
      api.broadcast({ t: 'idle', round: 0 });
    },

    hostInput(api, H, senderId, data) {
      if (!data || typeof data.t !== 'string') return;

      if (data.t === 'start') {
        if (senderId === api.myId && (H.phase === 'idle' || H.phase === 'exploded')) {
          hostStartRound(api, H);
        }
        return;
      }

      if (data.t === 'solved') {
        if (H.phase === 'play' && senderId === H.holderId && data.taskId === H.taskId && !H.taskSolved) {
          H.taskSolved = true;
          api.broadcast({ t: 'solved', holderId: H.holderId, taskId: H.taskId });
        }
        return;
      }

      if (data.t === 'pass') {
        if (H.phase !== 'play' || senderId !== H.holderId || data.taskId !== H.taskId) return;
        let target = data.targetId && data.targetId !== senderId ? api.player(data.targetId) : null;
        if (!target && data.viaShake) target = pickOtherPlayer(api.players, senderId);
        if (!target) return;

        const prevKind = H.task ? H.task.kind : null;
        H.lastPasserId = H.holderId;
        H.holderId = target.id;
        H.passes += 1;
        H.taskId += 1;
        H.taskSolved = false;
        H.task = generateTask(H.taskId, prevKind);
        const u = Math.round(api.clamp((Date.now() - H.startTime) / H.fuseMs, 0, 0.99) * 100) / 100;

        api.broadcast({
          t: 'pass', round: H.round, holderId: H.holderId,
          lastPasserId: H.lastPasserId, passes: H.passes,
          task: H.task, urgency: u, viaShake: !!data.viaShake
        });
      }
    },

    hostStop(api, H) {
      H.gen += 1;
      clearHostTimers(H);
    },

    hostPlayerJoined(api, H, playerId) {
      if (H.phase === 'play') {
        const u = Math.round(api.clamp((Date.now() - H.startTime) / H.fuseMs, 0, 0.99) * 100) / 100;
        api.sendTo(playerId, {
          t: 'play', round: H.round, holderId: H.holderId,
          lastPasserId: H.lastPasserId, passes: H.passes,
          task: H.task, taskSolved: H.taskSolved, urgency: u, lateJoin: true
        });
      } else if (H.phase === 'exploded' && H.lastSummary) {
        api.sendTo(playerId, H.lastSummary);
      } else if (H.phase === 'countdown') {
        api.sendTo(playerId, { t: 'countdown', round: H.round, n: 1 });
      } else {
        api.sendTo(playerId, { t: 'idle', round: H.round });
      }
      api.broadcast({ t: 'players_changed' });
    },

    hostPlayerLeft(api, H, playerId) {
      const players = api.players;
      if (H.lastPasserId === playerId) H.lastPasserId = null;

      if (H.phase === 'play' || H.phase === 'countdown') {
        if (players.length < 2) {
          clearHostTimers(H);
          H.gen += 1;
          H.phase = 'idle';
          api.broadcast({ t: 'idle', round: H.round, msg: '플레이어가 나가 라운드가 중단됐어요' });
          return;
        }
        if (H.phase === 'play' && H.holderId === playerId) {
          const next = players[Math.floor(Math.random() * players.length)];
          H.holderId = next.id;
          H.lastPasserId = null;
          H.taskId += 1;
          H.taskSolved = false;
          H.task = generateTask(H.taskId, H.task ? H.task.kind : null);
          const u = Math.round(api.clamp((Date.now() - H.startTime) / H.fuseMs, 0, 0.99) * 100) / 100;
          api.broadcast({
            t: 'pass', round: H.round, holderId: H.holderId,
            lastPasserId: null, passes: H.passes,
            task: H.task, urgency: u, viaShake: false
          });
          return;
        }
      }
      api.broadcast({ t: 'players_changed' });
    },

    clientEnter(api, C) {
      Object.assign(C, {
        phase: 'idle', round: 0, passes: 0, holderId: null, lastPasserId: null,
        task: null, nextNum: 1, localSolved: false, holderSolved: false,
        inputLocked: false, lockTimer: null, passSentTaskId: 0,
        urgency: 0, tickPulse: 0, tickAlt: false, passAnim: 0, passLabel: '',
        countdownNum: 0, cdPop: 0, goPop: 0, flash: 0, shakeAmt: 0, sparkAccum: 0,
        particles: [], rings: [], summary: null, shakeEnabled: false, shakeBound: false
      });

      const styleEl = document.createElement('style');
      styleEl.textContent = GAME_CSS;
      api.root.appendChild(styleEl);

      const vignette = document.createElement('div');
      vignette.className = 'bomb-red-vignette';
      api.root.appendChild(vignette);

      const hud = document.createElement('div');
      hud.className = 'bomb-hud';
      hud.innerHTML = `
        <div class="bomb-hud-left">
          <span class="pill" data-role="round">준비</span>
          <span class="timer-badge" data-role="passes">패스 0회</span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm bomb-shake-btn" data-role="shake">📳 흔들기 OFF</button>
      `;
      api.root.appendChild(hud);

      const canvas = document.createElement('canvas');
      canvas.className = 'fg-canvas';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = CANVAS_W * dpr;
      canvas.height = CANVAS_H * dpr;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      api.root.appendChild(canvas);

      const panel = document.createElement('div');
      panel.className = 'card bomb-panel fg-noselect';
      api.root.appendChild(panel);

      C.ctx = ctx;
      C.el = {
        vignette,
        roundPill: hud.querySelector('[data-role="round"]'),
        passesPill: hud.querySelector('[data-role="passes"]'),
        shakeBtn: hud.querySelector('[data-role="shake"]'),
        panel
      };

      C.el.shakeBtn.addEventListener('click', async () => {
        if (C.shakeEnabled) {
          C.shakeEnabled = false;
          updateHud(api, C);
          api.toast('흔들어 던지기 꺼짐', 1400);
          if (C.phase === 'play' && C.holderId === api.myId && C.localSolved) renderPanel(api, C);
          return;
        }
        if (!C.shakeBound) {
          const ok = await api.shake(() => {
            if (!C.shakeEnabled) return;
            if (C.phase !== 'play' || C.holderId !== api.myId || !C.localSolved) return;
            const target = pickOtherPlayer(api.players, api.myId);
            if (target) sendPass(api, C, target.id, true);
          });
          if (!ok) {
            api.toast('흔들기 센서를 사용할 수 없어요', 2000);
            return;
          }
          C.shakeBound = true;
        }
        C.shakeEnabled = true;
        updateHud(api, C);
        api.toast('미션 후 폰을 흔들면 랜덤 패스! 📳', 1800);
        if (C.phase === 'play' && C.holderId === api.myId && C.localSolved) renderPanel(api, C);
      });

      updateHud(api, C);
      renderPanel(api, C);

      let lastTs = performance.now();
      api.raf((ts) => {
        const dt = Math.min((ts - lastTs) / 1000, 0.05);
        lastTs = ts;
        renderCanvas(api, C, dt, ts);
      });
    },

    clientMessage(api, C, data) {
      if (!data || typeof data.t !== 'string') return;

      if (data.t === 'players_changed') {
        C.passSentTaskId = 0;
        if (C.phase === 'idle' || C.phase === 'countdown' || (C.phase === 'play' && (C.holderId !== api.myId || C.localSolved))) {
          renderPanel(api, C);
        }
        return;
      }

      if (data.t === 'idle') {
        clearLockTimer(C);
        C.phase = 'idle';
        C.round = data.round || 0;
        C.passes = 0;
        C.holderId = null;
        C.lastPasserId = null;
        C.urgency = 0;
        C.localSolved = false;
        C.holderSolved = false;
        C.passSentTaskId = 0;
        if (data.msg) api.toast(data.msg, 2200);
        updateHud(api, C);
        renderPanel(api, C);
        return;
      }

      if (data.t === 'countdown') {
        clearLockTimer(C);
        C.phase = 'countdown';
        C.round = data.round || C.round;
        C.passes = 0;
        C.holderId = null;
        C.lastPasserId = null;
        C.urgency = 0;
        C.countdownNum = data.n;
        C.cdPop = 1.0;
        api.tone(data.n === 1 ? 660 : 480, 0.11, 'triangle', 0.14);
        updateHud(api, C);
        renderPanel(api, C);
        return;
      }

      if (data.t === 'play') { applyHolderState(api, C, data, false); return; }
      if (data.t === 'pass') { applyHolderState(api, C, data, true); return; }

      if (data.t === 'solved') {
        if (C.phase !== 'play' || C.holderId !== data.holderId) return;
        C.holderSolved = true;
        if (C.holderId !== api.myId) renderPanel(api, C);
        return;
      }

      if (data.t === 'tick') {
        if (C.phase !== 'play') return;
        C.urgency = typeof data.u === 'number' ? data.u : C.urgency;
        C.tickPulse = 1.0;
        playTickSound(api, C, C.urgency);
        updateHud(api, C);
        return;
      }

      if (data.t === 'explode') {
        clearLockTimer(C);
        C.phase = 'exploded';
        C.round = data.round || C.round;
        C.passes = data.passes || C.passes;
        C.holderId = null;
        C.localSolved = false;
        C.holderSolved = false;
        C.passSentTaskId = 0;
        C.summary = data;
        spawnExplosion(C, CANVAS_W / 2 - 8, CANVAS_H * 0.56);
        playExplodeSound(api);
        vibrate(data.victimId === api.myId ? [180, 60, 220, 60, 420] : [140, 60, 180]);
        if (data.victimId !== api.myId) api.timeout(() => api.fanfare(), 620);
        updateHud(api, C);
        renderPanel(api, C);
      }
    },

    clientLeave(api, C) {
      clearLockTimer(C);
      if (C.el && C.el.vignette) C.el.vignette.classList.remove('active');
    }
  });
})();
