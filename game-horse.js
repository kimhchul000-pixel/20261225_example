(() => {
  'use strict';

  const TRACK_STEPS = 12, START_COINS = 100, CANVAS_W = 400, CANVAS_H = 236;
  const BET_AMOUNTS = [10, 20, 30], SCORE_AWARDS = [4, 2, 1];
  const HORSES = [
    { id: 0, name: '번개',   emoji: '🐎', color: '#ef4444', bg: 'rgba(239,68,68,0.22)' },
    { id: 1, name: '유니콘', emoji: '🦄', color: '#a855f7', bg: 'rgba(168,85,247,0.22)' },
    { id: 2, name: '공룡',   emoji: '🦖', color: '#22c55e', bg: 'rgba(34,197,94,0.22)' },
    { id: 3, name: '거북이', emoji: '🐢', color: '#3b82f6', bg: 'rgba(59,130,246,0.22)' },
    { id: 4, name: '토끼',   emoji: '🐇', color: '#eab308', bg: 'rgba(234,179,8,0.22)' }
  ];

  const rollDie = () => 1 + Math.floor(Math.random() * 3);
  const pickOf = (arr) => arr[Math.floor(Math.random() * arr.length)];

  function getOdds(pos) {
    const max = Math.max.apply(null, pos);
    return max < 4 ? 3.0 : max < 8 ? 2.0 : 1.5;
  }

  function pickTwoHorses() {
    const a = Math.floor(Math.random() * HORSES.length);
    let b = Math.floor(Math.random() * (HORSES.length - 1));
    if (b >= a) b += 1;
    return [a, b];
  }

  function pickEventCard(pos, dice, rollerId, rollerName) {
    const min = Math.min.apply(null, pos), max = Math.max.apply(null, pos);
    const leaders = [], trailers = [];
    for (let i = 0; i < pos.length; i++) {
      if (pos[i] === max) leaders.push(i);
      if (pos[i] === min) trailers.push(i);
    }
    const pool = ['storm', 'booster', 'carrot', 'bonus'];
    if (max >= 2) pool.push('banana');
    if (max >= 2 && max - min >= 2) pool.push('gust');

    const kind = pickOf(pool);
    if (kind === 'storm') {
      const t = pickOf(trailers), h = HORSES[t];
      return { icon: '⚡', title: '질풍노도!', negative: false, desc: `${h.emoji} ${h.name} 꼴찌 반격 +3칸!`, changes: [{ horse: t, delta: 3 }], coinBonus: null };
    }
    if (kind === 'banana') {
      const t = pickOf(leaders), h = HORSES[t];
      return { icon: '🍌', title: '바나나 밟음!', negative: true, desc: `선두 ${h.emoji} ${h.name} 미끄러져 -1칸!`, changes: [{ horse: t, delta: -1 }], coinBonus: null };
    }
    if (kind === 'booster') {
      const t = dice[0].horse, h = HORSES[t];
      return { icon: '🚀', title: '더블 부스터!', negative: false, desc: `${h.emoji} ${h.name} 로켓 점화 +2칸 추가!`, changes: [{ horse: t, delta: 2 }], coinBonus: null };
    }
    if (kind === 'gust') {
      const lead = pickOf(leaders), last = pickOf(trailers);
      return { icon: '🌪️', title: '역전 돌풍!', negative: false, desc: `${HORSES[lead].emoji} -1칸 · ${HORSES[last].emoji} +2칸!`, changes: [{ horse: lead, delta: -1 }, { horse: last, delta: 2 }], coinBonus: null };
    }
    if (kind === 'carrot') {
      const t = Math.floor(Math.random() * HORSES.length), h = HORSES[t];
      return { icon: '🥕', title: '황금 당근!', negative: false, desc: `${h.emoji} ${h.name} 기력 폭발 +2칸!`, changes: [{ horse: t, delta: 2 }], coinBonus: null };
    }
    return { icon: '🎁', title: '보너스 칩!', negative: false, desc: `${rollerName}님 행운의 +15 코인!`, changes: [], coinBonus: { id: rollerId, amount: 15 } };
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  // ==================== HOST SIDE ====================
  function currentRollerId(H) {
    return (H.order && H.order.length) ? H.order[H.rollerIdx % H.order.length] : '';
  }

  function syncAll(api, H) {
    const bets = {};
    (H.order || []).forEach((id) => {
      bets[id] = (H.bets[id] || []).map((b) => ({ horse: b.horse, amount: b.amount, odds: b.odds, turn: b.turn }));
    });
    api.broadcast({
      t: 'sync', raceNo: H.raceNo || 1, phase: H.phase, countdown: H.countdown || 0,
      turn: H.turn || 1, order: (H.order || []).slice(), rollerId: currentRollerId(H),
      pos: H.pos.slice(), prevPos: H.prevPos.slice(), odds: getOdds(H.pos),
      coins: Object.assign({}, H.coins), bets, lockedIds: Object.keys(H.pendingBets || {}),
      rollSeq: H.rollSeq || 0, lastRoll: H.lastRoll || null, result: H.result || null
    });
  }

  function ensurePlayer(H, id) {
    if (!id) return;
    if (!H.order.includes(id)) H.order.push(id);
    if (typeof H.coins[id] !== 'number') H.coins[id] = START_COINS;
    if (!H.bets[id]) H.bets[id] = [];
  }

  function startNewRace(api, H) {
    H.raceGen = (H.raceGen || 0) + 1;
    const gen = H.raceGen;
    Object.assign(H, {
      raceNo: (H.raceNo || 0) + 1, phase: 'countdown', countdown: 3, turn: 1,
      order: api.players.map((p) => p.id), rollerIdx: 0, pos: [0, 0, 0, 0, 0],
      prevPos: [0, 0, 0, 0, 0], coins: {}, bets: {}, pendingBets: {},
      rollingLock: false, lastRoll: null, result: null, rollSeq: H.rollSeq || 0
    });
    H.order.forEach((id) => { H.coins[id] = START_COINS; H.bets[id] = []; });
    syncAll(api, H);
    api.timeout(() => { if (H.raceGen === gen) { H.countdown = 2; syncAll(api, H); } }, 650);
    api.timeout(() => { if (H.raceGen === gen) { H.countdown = 1; syncAll(api, H); } }, 1300);
    api.timeout(() => { if (H.raceGen === gen) { H.countdown = 0; syncAll(api, H); } }, 1950);
    api.timeout(() => { if (H.raceGen === gen) { H.phase = 'betting'; syncAll(api, H); } }, 2400);
  }

  function closeBettingAndMoveToRoll(api, H) {
    if (H.phase !== 'betting') return;
    Object.keys(H.pendingBets).forEach((pid) => {
      const ch = H.pendingBets[pid];
      if (ch && ch.type === 'bet') {
        if (!H.bets[pid]) H.bets[pid] = [];
        H.bets[pid].push({ horse: ch.horse, amount: ch.amount, odds: ch.odds, turn: H.turn });
      }
    });
    H.pendingBets = {};
    H.phase = 'rolling';
    H.rollingLock = false;
    if (H.order.length) H.rollerIdx = H.rollerIdx % H.order.length;
    syncAll(api, H);
  }

  function finishRace(api, H) {
    const maxPos = Math.max.apply(null, H.pos);
    const winners = HORSES.filter((h) => H.pos[h.id] === maxPos).map((h) => h.id);
    let secondPos = -1;
    for (let i = 0; i < HORSES.length; i++) if (H.pos[i] < maxPos && H.pos[i] > secondPos) secondPos = H.pos[i];
    const runnersUp = secondPos >= 0 ? HORSES.filter((h) => H.pos[h.id] === secondPos).map((h) => h.id) : [];

    const rankings = H.order.map((pid) => {
      let payout = 0, refund = 0;
      (H.bets[pid] || []).forEach((b) => {
        if (winners.includes(b.horse)) payout += Math.round(b.amount * b.odds);
        else if (runnersUp.includes(b.horse)) refund += Math.round(b.amount * 0.5);
      });
      H.coins[pid] = (H.coins[pid] || 0) + payout + refund;
      return { id: pid, coins: H.coins[pid], payout, refund, award: 0 };
    });

    rankings.sort((a, b) => (b.coins - a.coins) || ((b.payout + b.refund) - (a.payout + a.refund)));
    let tier = 0;
    for (let i = 0; i < rankings.length; i++) {
      if (i > 0 && rankings[i].coins < rankings[i - 1].coins) tier = i;
      const pts = SCORE_AWARDS[tier] || 0;
      rankings[i].award = pts;
      if (pts > 0) api.addScore(rankings[i].id, pts);
    }
    api.syncScores();

    H.phase = 'finished';
    H.result = { winners, runnersUp, rankings };
    syncAll(api, H);
  }

  function executeRoll(api, H, rollerId) {
    if (H.phase !== 'rolling' || H.rollingLock) return;
    H.rollingLock = true;
    H.phase = 'animating';
    H.prevPos = H.pos.slice();

    const pair = pickTwoHorses();
    const dice = [{ horse: pair[0], steps: rollDie() }, { horse: pair[1], steps: rollDie() }];
    dice.forEach((d) => { H.pos[d.horse] += d.steps; });

    let event = null;
    if (Math.random() < 0.42) {
      const p = api.player(rollerId);
      const ev = pickEventCard(H.pos, dice, rollerId, p ? p.name : '선수');
      ev.changes.forEach((ch) => { H.pos[ch.horse] = Math.max(0, H.pos[ch.horse] + ch.delta); });
      if (ev.coinBonus && typeof H.coins[ev.coinBonus.id] === 'number') H.coins[ev.coinBonus.id] += ev.coinBonus.amount;
      event = { icon: ev.icon, title: ev.title, desc: ev.desc, negative: ev.negative };
    }

    H.rollSeq = (H.rollSeq || 0) + 1;
    H.lastRoll = { rollerId, dice, event };
    syncAll(api, H);

    const gen = H.raceGen;
    api.timeout(() => {
      if (H.raceGen !== gen) return;
      if (Math.max.apply(null, H.pos) >= TRACK_STEPS) {
        finishRace(api, H);
      } else {
        H.turn += 1;
        if (H.order.length) H.rollerIdx = (H.rollerIdx + 1) % H.order.length;
        H.pendingBets = {};
        H.phase = 'betting';
        H.rollingLock = false;
        syncAll(api, H);
      }
    }, event ? 2150 : 1650);
  }

  // ==================== CLIENT UI & CANVAS ====================
  const STYLE_CSS =
    '.horse-wrap{display:flex;flex-direction:column;gap:8px}' +
    '.horse-top{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:8px 11px;border-radius:14px;background:rgba(15,23,42,.74);border:1px solid rgba(148,163,184,.2)}' +
    '.horse-top-g{display:flex;align-items:center;gap:6px}' +
    '.horse-badge{padding:4px 9px;border-radius:999px;font-size:.78rem;font-weight:800;background:rgba(99,102,241,.22);color:#e0e7ff;white-space:nowrap}' +
    '.horse-odds{padding:4px 10px;border-radius:999px;font-size:.8rem;font-weight:900;white-space:nowrap}' +
    '.horse-odds.o3{background:rgba(245,158,11,.28);color:#fde047;border:1px solid rgba(250,204,21,.45)}' +
    '.horse-odds.o2{background:rgba(56,189,248,.24);color:#7dd3fc;border:1px solid rgba(56,189,248,.4)}' +
    '.horse-odds.o1{background:rgba(244,114,182,.22);color:#f9a8d4;border:1px solid rgba(244,114,182,.38)}' +
    '.horse-coins{padding:4px 10px;border-radius:999px;font-size:.82rem;font-weight:900;background:rgba(16,185,129,.2);color:#6ee7b7;border:1px solid rgba(16,185,129,.35);white-space:nowrap}' +
    '.horse-players{display:flex;flex-wrap:wrap;gap:5px}' +
    '.horse-pchip{display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border-radius:999px;font-size:.76rem;font-weight:700;background:rgba(30,41,59,.85);border:1px solid rgba(148,163,184,.2)}' +
    '.horse-pchip.me{border-color:rgba(250,204,21,.65)}' +
    '.horse-pchip.roller{background:rgba(245,158,11,.24);border-color:#f59e0b;box-shadow:0 0 10px rgba(245,158,11,.3)}' +
    '.horse-feed{min-height:36px;display:flex;align-items:center;justify-content:center;text-align:center;gap:6px;flex-wrap:wrap;padding:6px 10px;border-radius:12px;background:rgba(15,23,42,.62);border:1px solid rgba(148,163,184,.16);font-size:.82rem;font-weight:700;color:#e2e8f0}' +
    '.horse-feed.ev-good{background:rgba(16,185,129,.2);border-color:rgba(52,211,153,.5);color:#a7f3d0}' +
    '.horse-feed.ev-bad{background:rgba(239,68,68,.2);border-color:rgba(248,113,113,.5);color:#fecaca}' +
    '.horse-panel{padding:12px;border-radius:16px;background:rgba(30,41,59,.86);border:1px solid rgba(148,163,184,.2);display:flex;flex-direction:column;gap:10px}' +
    '.horse-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}' +
    '.horse-pick{display:flex;flex-direction:column;align-items:center;gap:2px;padding:7px 2px;border-radius:12px;border:2px solid rgba(148,163,184,.2);background:rgba(15,23,42,.65);color:#f8fafc;cursor:pointer;transition:transform .12s,border-color .12s}' +
    '.horse-pick:active{transform:scale(.95)}.horse-pick.sel{transform:translateY(-2px);box-shadow:0 4px 14px rgba(0,0,0,.35)}' +
    '.horse-pick-em{font-size:1.35rem;line-height:1.1}.horse-pick-nm{font-size:.7rem;font-weight:800}.horse-pick-st{font-size:.65rem;color:#94a3b8;font-weight:700}' +
    '.horse-bet-row{display:flex;align-items:center;gap:6px}.horse-amts{display:flex;gap:5px}' +
    '.horse-amt{padding:9px 10px;border-radius:11px;border:1px solid rgba(148,163,184,.28);background:rgba(15,23,42,.7);color:#e2e8f0;font-size:.84rem;font-weight:800;cursor:pointer}' +
    '.horse-amt.sel{background:rgba(245,158,11,.28);border-color:#f59e0b;color:#fde68a}.horse-amt:disabled,.horse-act-btn:disabled{opacity:.38;cursor:not-allowed}' +
    '.horse-act-btn{flex:1;padding:10px 8px;border:none;border-radius:12px;font-size:.88rem;font-weight:900;color:#fff;background:linear-gradient(135deg,#6366f1,#4f46e5);cursor:pointer}' +
    '.horse-pass-btn{padding:10px 12px;border-radius:12px;border:1px solid rgba(148,163,184,.3);background:rgba(15,23,42,.6);color:#cbd5e1;font-size:.84rem;font-weight:800;cursor:pointer}' +
    '.horse-locked{text-align:center;padding:8px;border-radius:12px;background:rgba(16,185,129,.14);border:1px solid rgba(16,185,129,.35);font-size:.88rem;font-weight:700;color:#a7f3d0}' +
    '.horse-roll-box{display:flex;align-items:center;gap:8px}' +
    '.horse-roll-btn{flex:1;padding:15px 12px;border:none;border-radius:16px;font-size:1.1rem;font-weight:900;color:#fff;background:linear-gradient(135deg,#f59e0b,#ea580c);box-shadow:0 6px 20px rgba(245,158,11,.38);cursor:pointer}' +
    '.horse-roll-btn:active{transform:scale(.96)}' +
    '.horse-shake-btn{padding:13px 10px;border-radius:14px;border:1px solid rgba(148,163,184,.3);background:rgba(15,23,42,.65);color:#cbd5e1;font-size:.78rem;font-weight:800;cursor:pointer;white-space:nowrap}' +
    '.horse-shake-btn.on{background:rgba(16,185,129,.24);border-color:#10b981;color:#6ee7b7}' +
    '.horse-wait{text-align:center;padding:12px 8px;font-size:.94rem;font-weight:800;color:#fde68a}' +
    '.horse-mybets{display:flex;flex-wrap:wrap;gap:5px;justify-content:center}' +
    '.horse-betpill{padding:3px 8px;border-radius:999px;font-size:.74rem;font-weight:800;background:rgba(15,23,42,.75);border:1px solid rgba(148,163,184,.25)}' +
    '.horse-podium{text-align:center;padding:8px;border-radius:12px;background:linear-gradient(135deg,rgba(245,158,11,.22),rgba(99,102,241,.22));border:1px solid rgba(250,204,21,.4);font-size:.92rem;font-weight:900;color:#fef08a}' +
    '.horse-host-bar{display:flex;justify-content:flex-end}';

  function drawTrack(ctx, C, api, now) {
    const W = CANVAS_W, H = CANVAS_H, laneTop = 26, laneBot = H - 10;
    const laneH = (laneBot - laneTop) / HORSES.length, startX = 46, finishX = W - 30;
    const stepW = (finishX - startX) / TRACK_STEPS;

    // Turf & odds-zone tint bands
    ctx.fillStyle = '#0f291e';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(245,158,11,0.09)';
    ctx.fillRect(startX, laneTop, stepW * 4, laneBot - laneTop);
    ctx.fillStyle = 'rgba(56,189,248,0.07)';
    ctx.fillRect(startX + stepW * 4, laneTop, stepW * 4, laneBot - laneTop);
    ctx.fillStyle = 'rgba(244,114,182,0.08)';
    ctx.fillRect(startX + stepW * 8, laneTop, stepW * 4, laneBot - laneTop);

    // Header strip
    ctx.fillStyle = '#0b1726';
    ctx.fillRect(0, 0, W, laneTop);
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde047'; ctx.fillText('🔥 3.0x 구간', startX + stepW * 2, 13);
    ctx.fillStyle = '#7dd3fc'; ctx.fillText('⚡ 2.0x 구간', startX + stepW * 6, 13);
    ctx.fillStyle = '#f9a8d4'; ctx.fillText('🏁 1.5x', startX + stepW * 10, 13);

    // Vertical step lines & markers
    for (let s = 0; s <= TRACK_STEPS; s++) {
      const x = startX + s * stepW;
      ctx.strokeStyle = (s === 4 || s === 8) ? 'rgba(255,255,255,0.26)' : 'rgba(255,255,255,0.09)';
      ctx.lineWidth = (s === 0 || s === 4 || s === 8) ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(x, laneTop); ctx.lineTo(x, laneBot); ctx.stroke();
      if (s === 0 || s === 4 || s === 8 || s === 12) {
        ctx.fillStyle = 'rgba(226,232,240,0.65)';
        ctx.font = 'bold 9px sans-serif';
        ctx.fillText(s === 0 ? 'S' : String(s), x, H - 4);
      }
    }

    // Checkered finish line + flag
    const sq = 6;
    for (let y = laneTop; y < laneBot; y += sq) {
      const even = Math.floor((y - laneTop) / sq) % 2 === 0;
      ctx.fillStyle = even ? '#fff' : '#111827'; ctx.fillRect(finishX - 3, y, sq, Math.min(sq, laneBot - y));
      ctx.fillStyle = even ? '#111827' : '#fff'; ctx.fillRect(finishX + 3, y, sq, Math.min(sq, laneBot - y));
    }
    ctx.font = '14px sans-serif';
    ctx.fillText('🏁', finishX + 12, 13);

    // Revealed bets per lane
    const laneBets = [[], [], [], [], []];
    const st = C.state;
    if (st && st.bets) {
      Object.keys(st.bets).forEach((pid) => {
        const col = api.colorOf(pid);
        (st.bets[pid] || []).forEach((b) => {
          if (laneBets[b.horse]) laneBets[b.horse].push({ color: col, amount: b.amount });
        });
      });
    }

    // 5 lanes & animated racers
    for (let i = 0; i < HORSES.length; i++) {
      const h = HORSES[i], y0 = laneTop + i * laneH, cy = y0 + laneH / 2;
      if (i % 2 === 1) { ctx.fillStyle = 'rgba(255,255,255,0.03)'; ctx.fillRect(0, y0, W, laneH); }
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(W, y0); ctx.stroke();

      // Left lane badge
      ctx.fillStyle = h.bg;
      roundRect(ctx, 4, y0 + 5, 38, laneH - 10, 7);
      ctx.fill();
      ctx.strokeStyle = h.color; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = '#f8fafc'; ctx.font = 'bold 9.5px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(h.name, 23, cy - 3);

      const lb = laneBets[i];
      if (lb.length) {
        const sum = lb.reduce((acc, x) => acc + x.amount, 0);
        ctx.fillStyle = '#fde047'; ctx.font = 'bold 8px sans-serif'; ctx.fillText('🪙' + sum, 23, cy + 8);
      } else {
        ctx.fillStyle = 'rgba(148,163,184,0.75)'; ctx.font = 'bold 8px sans-serif'; ctx.fillText((st ? st.pos[i] : 0) + '칸', 23, cy + 8);
      }

      // Lerp & dust particles
      const target = Math.min(C.targetPos[i], TRACK_STEPS + 0.55);
      const diff = target - C.visPos[i];
      if (Math.abs(diff) > 0.015) {
        C.visPos[i] += diff * 0.14;
        if (Math.random() < 0.35) {
          C.particles.push({
            x: startX + C.visPos[i] * stepW - 10, y: cy + (Math.random() - 0.5) * 10,
            vx: -0.7 - Math.random() * 0.9, vy: (Math.random() - 0.5) * 0.6,
            r: 2 + Math.random() * 2, color: diff > 0 ? h.color : '#f87171', life: 1
          });
        }
      } else {
        C.visPos[i] = target;
      }

      const moving = Math.abs(diff) > 0.04;
      const bounce = moving ? Math.abs(Math.sin(now * 0.022 + i)) * 6 : Math.sin(now * 0.005 + i * 1.4) * 1.2;
      const hx = startX + C.visPos[i] * stepW, hy = cy - bounce;

      if (C.visPos[i] > 0.05) {
        ctx.fillStyle = h.bg;
        roundRect(ctx, startX, cy - 6, Math.max(0, hx - startX - 8), 12, 6);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.ellipse(hx, cy + 12, 11, 3.5, 0, 0, Math.PI * 2); ctx.fill();

      // Flip emoji horizontally so all animals run RIGHT toward finish line
      ctx.save();
      ctx.translate(hx, hy + 1);
      ctx.scale(-1, 1);
      ctx.font = '24px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(h.emoji, 0, 0);
      ctx.restore();

      if (st && st.result && st.result.winners.includes(i)) {
        ctx.font = '13px sans-serif'; ctx.fillText('👑', hx, hy - 14);
      }
      if (lb.length) {
        const dotX = Math.min(hx - 14, finishX - 18);
        for (let k = 0; k < Math.min(lb.length, 4); k++) {
          ctx.fillStyle = lb[k].color;
          ctx.beginPath(); ctx.arc(Math.max(startX + 6, dotX - k * 7), y0 + 8, 3, 0, Math.PI * 2); ctx.fill();
        }
      }
    }

    // Particles & confetti
    for (let i = C.particles.length - 1; i >= 0; i--) {
      const pt = C.particles[i];
      pt.x += pt.vx; pt.y += pt.vy;
      if (pt.grav) pt.vy += pt.grav;
      pt.life -= pt.decay || 0.035;
      if (pt.life <= 0) { C.particles.splice(i, 1); continue; }
      ctx.globalAlpha = Math.max(0, pt.life);
      ctx.fillStyle = pt.color;
      if (pt.rect) ctx.fillRect(pt.x, pt.y, pt.r * 1.8, pt.r);
      else { ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 1;

    // Event card overlay
    if (C.eventPopup && now < C.eventPopup.until) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (C.eventPopup.until - now) / 350);
      ctx.fillStyle = C.eventPopup.negative ? 'rgba(127,29,29,0.92)' : 'rgba(6,78,59,0.92)';
      roundRect(ctx, 44, H / 2 - 28, W - 88, 56, 14);
      ctx.fill();
      ctx.strokeStyle = C.eventPopup.negative ? '#f87171' : '#34d399'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(C.eventPopup.icon + ' ' + C.eventPopup.title, W / 2, H / 2 - 7);
      ctx.fillStyle = '#fde68a'; ctx.font = 'bold 12px sans-serif';
      ctx.fillText(C.eventPopup.desc, W / 2, H / 2 + 13);
      ctx.restore();
    }

    // Countdown overlay
    if (st && st.phase === 'countdown') {
      ctx.fillStyle = 'rgba(2,6,23,0.58)'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = st.countdown > 0 ? '#fde047' : '#34d399';
      ctx.font = '900 48px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(st.countdown > 0 ? String(st.countdown) : '출발! 🏇', W / 2, H / 2);
    }
  }

  function spawnConfetti(C, count) {
    const cols = ['#fde047', '#ef4444', '#a855f7', '#22c55e', '#38bdf8', '#f472b6'];
    for (let i = 0; i < count; i++) {
      C.particles.push({
        x: Math.random() * CANVAS_W, y: -8 - Math.random() * 40,
        vx: (Math.random() - 0.5) * 2.4, vy: 1.2 + Math.random() * 2.2,
        grav: 0.03, r: 3 + Math.random() * 3, color: cols[i % cols.length],
        rect: true, life: 1.4, decay: 0.012
      });
    }
  }

  function renderUI(api, C) {
    const st = C.state;
    if (!st) return;
    const myId = api.myId;
    const myCoins = typeof st.coins[myId] === 'number' ? st.coins[myId] : START_COINS;

    const phaseLabel =
      st.phase === 'countdown' ? '🏁 준비' : st.phase === 'betting' ? '💰 베팅 타임' :
      st.phase === 'rolling' ? '🎲 주사위' : st.phase === 'animating' ? '🏇 질주 중!' : '🏆 경기 종료';
    const oddsCls = st.odds >= 3 ? 'o3' : st.odds >= 2 ? 'o2' : 'o1';
    C.elTop.innerHTML =
      `<div class="horse-top-g"><span class="horse-badge">턴 ${st.turn}</span><span class="horse-badge">${phaseLabel}</span></div>` +
      `<div class="horse-top-g"><span class="horse-odds ${oddsCls}">배당 ${st.odds.toFixed(1)}x</span><span class="horse-coins">🪙 ${myCoins}</span></div>`;

    const lockedSet = {};
    (st.lockedIds || []).forEach((id) => { lockedSet[id] = true; });
    C.elPlayers.innerHTML = (st.order || []).map((pid) => {
      const p = api.player(pid);
      if (!p) return '';
      const isRoller = (st.phase === 'rolling' || st.phase === 'animating') && st.rollerId === pid;
      const mark = st.phase === 'betting' ? (lockedSet[pid] ? '✅' : '⏳') : isRoller ? '🎲' : '';
      const coinVal = typeof st.coins[pid] === 'number' ? st.coins[pid] : 0;
      return `<div class="horse-pchip${pid === myId ? ' me' : ''}${isRoller ? ' roller' : ''}">` +
        `<span>${p.avatar || '🙂'}</span><span>${api.escape(p.name)}</span><span style="color:#fde68a">🪙${coinVal}</span>${mark ? `<span>${mark}</span>` : ''}</div>`;
    }).join('');

    C.elFeed.className = 'horse-feed';
    if (st.lastRoll && (st.phase === 'animating' || st.phase === 'finished')) {
      const diceHtml = st.lastRoll.dice.map((d) => {
        const h = HORSES[d.horse];
        return `<span style="color:${h.color}">${h.emoji} ${h.name} +${d.steps}</span>`;
      }).join(' · ');
      if (st.lastRoll.event) {
        C.elFeed.classList.add(st.lastRoll.event.negative ? 'ev-bad' : 'ev-good');
        C.elFeed.innerHTML = `${diceHtml} <span>| ${st.lastRoll.event.icon} ${api.escape(st.lastRoll.event.desc)}</span>`;
      } else {
        C.elFeed.innerHTML = `🎲 ${diceHtml}`;
      }
    } else {
      const myBets = (st.bets && st.bets[myId]) ? st.bets[myId] : [];
      if (myBets.length) {
        const pills = myBets.map((b) => `<span class="horse-betpill" style="border-color:${HORSES[b.horse].color}">${HORSES[b.horse].emoji} ${b.amount}🪙(${b.odds}x)</span>`).join('');
        C.elFeed.innerHTML = `<span style="color:#94a3b8">내 베팅:</span><div class="horse-mybets">${pills}</div>`;
      } else {
        C.elFeed.textContent = st.phase === 'betting'
          ? '초반일수록 배당이 높아요! 우승할 말에 베팅하거나 패스하세요'
          : '12칸 결승선을 가장 먼저 넘는 말이 우승! (2등은 50% 환급)';
      }
    }

    if (st.phase === 'countdown') {
      C.elPanel.innerHTML = `<div class="horse-wait">🏇 제 ${st.raceNo}경주 곧 출발합니다!</div>`;
      return;
    }

    if (st.phase === 'betting') {
      const locked = !!lockedSet[myId], total = (st.order || []).length, done = (st.lockedIds || []).length;
      let html = '';
      if (locked) {
        let msg = '✅ 이번 턴 선택 완료!';
        if (C.localChoice && C.localChoice.turn === st.turn) {
          if (C.localChoice.type === 'bet') {
            const ch = HORSES[C.localChoice.horse];
            msg = `✅ ${ch.emoji} ${ch.name}에 ${C.localChoice.amount}코인 베팅 완료! (${st.odds.toFixed(1)}x)`;
          } else msg = '✅ 이번 턴 패스 완료!';
        }
        html += `<div class="horse-locked">${msg}<div style="font-size:.76rem;color:#cbd5e1;margin-top:3px">다른 가족 기다리는 중 (${done}/${total}명)</div></div>`;
      } else {
        const canAfford = myCoins >= C.selAmt, selH = HORSES[C.selHorse] || HORSES[0];
        html += `<div class="horse-grid">` + HORSES.map((h) => {
          const isSel = C.selHorse === h.id;
          return `<button type="button" class="horse-pick${isSel ? ' sel' : ''}" data-horse="${h.id}" style="${isSel ? `border-color:${h.color};background:${h.bg};` : ''}">` +
            `<span class="horse-pick-em">${h.emoji}</span><span class="horse-pick-nm">${h.name}</span><span class="horse-pick-st">${st.pos[h.id]}칸</span></button>`;
        }).join('') + `</div><div class="horse-bet-row"><div class="horse-amts">` +
          BET_AMOUNTS.map((a) => `<button type="button" class="horse-amt${C.selAmt === a ? ' sel' : ''}" data-amt="${a}"${myCoins < a ? ' disabled' : ''}>${a}</button>`).join('') +
          `</div><button type="button" class="horse-act-btn" data-act="bet"${canAfford ? '' : ' disabled'}>${myCoins < 10 ? '코인 부족' : `💰 ${selH.emoji} +${Math.round(C.selAmt * st.odds)}🪙`}</button>` +
          `<button type="button" class="horse-pass-btn" data-act="pass">패스</button></div>`;
      }
      if (api.isHost) html += `<div class="horse-host-bar"><button type="button" class="btn btn-ghost btn-sm" data-act="closeBet">⚡ 베팅 마감 (${done}/${total})</button></div>`;
      C.elPanel.innerHTML = html;
      return;
    }

    if (st.phase === 'rolling' || st.phase === 'animating') {
      const roller = api.player(st.rollerId);
      const rName = roller ? `${roller.avatar || '🙂'} ${api.escape(roller.name)}` : '선수';
      if (st.phase === 'rolling' && st.rollerId === myId) {
        C.elPanel.innerHTML =
          `<div class="horse-roll-box"><button type="button" class="horse-roll-btn" data-act="roll">🎲 주사위 굴리기!</button>` +
          `<button type="button" class="horse-shake-btn${C.shakeOn ? ' on' : ''}" data-act="shake">${C.shakeOn ? '📱 흔들기 ON' : '📱 흔들기'}</button></div>` +
          `<div class="hint-text" style="text-align:center;font-size:.76rem">말 2마리가 1~3칸 전진! 랜덤 이벤트도 나와요</div>`;
      } else {
        C.elPanel.innerHTML = st.phase === 'rolling'
          ? `<div class="horse-wait">🎲 ${rName}님이 주사위를 굴릴 차례!</div>`
          : `<div class="horse-wait">🏇 말들이 힘차게 달리고 있어요!</div>`;
      }
      return;
    }

    if (st.phase === 'finished' && st.result) {
      const wText = st.result.winners.map((i) => `${HORSES[i].emoji} ${HORSES[i].name}`).join(', ');
      const rText = st.result.runnersUp.map((i) => `${HORSES[i].emoji} ${HORSES[i].name}`).join(', ');
      const medals = ['🥇', '🥈', '🥉', '4️⃣'];
      const rankHtml = st.result.rankings.map((r, idx) => {
        const p = api.player(r.id), nm = p ? `${p.avatar || '🙂'} ${api.escape(p.name)}` : '선수';
        const gain = r.payout + r.refund;
        const gTag = gain > 0 ? `<span style="color:#6ee7b7;font-size:.78rem;margin-left:4px">(+${gain})</span>` : '';
        const pTag = r.award > 0 ? `<span style="color:#fde047;margin-left:6px">+${r.award}점</span>` : '';
        return `<div class="rank-item"><span>${medals[idx] || (idx + 1)} ${nm}${gTag}</span><span class="rank-val">🪙 ${r.coins}${pTag}</span></div>`;
      }).join('');
      const footer = api.isHost
        ? `<button type="button" class="btn btn-primary btn-lg" data-act="newRace">🏇 새 경주 시작</button>`
        : `<div class="hint-text" style="text-align:center">방장이 새 경주를 시작하면 바로 출발해요</div>`;
      C.elPanel.innerHTML =
        `<div class="horse-podium">🏆 우승: ${wText}${rText ? ` <span style="font-size:.8rem;color:#cbd5e1">· 🥈 2등(50%환급): ${rText}</span>` : ''}</div>` +
        `<div class="rank-list">${rankHtml}</div>${footer}`;
    }
  }

  function triggerRoll(api, C) {
    if (!C.state || C.state.phase !== 'rolling' || C.state.rollerId !== api.myId || C.sentRollTurn === C.state.turn) return;
    C.sentRollTurn = C.state.turn;
    api.tone(420, 0.07, 'square', 0.1);
    api.send({ t: 'roll' });
  }

  window.registerGame({
    id: 'horse',
    title: '가족 경마 베팅',
    emoji: '🏇',
    desc: '코인 베팅 주사위 경주',
    minPlayers: 2,

    hostStart(api, H) {
      startNewRace(api, H);
    },

    hostPlayerJoined(api, H, playerId) {
      ensurePlayer(H, playerId);
      syncAll(api, H);
    },

    hostPlayerLeft(api, H, playerId) {
      H.order = (H.order || []).filter((id) => id !== playerId);
      if (H.pendingBets) delete H.pendingBets[playerId];
      if (!H.order.length) return;
      if (H.phase === 'betting' && H.order.every((id) => !!H.pendingBets[id])) {
        closeBettingAndMoveToRoll(api, H);
        return;
      }
      if (H.phase === 'rolling') H.rollerIdx = H.rollerIdx % H.order.length;
      syncAll(api, H);
    },

    hostInput(api, H, senderId, data) {
      if (!data || typeof data.t !== 'string') return;
      ensurePlayer(H, senderId);
      const sender = api.player(senderId);

      if (data.t === 'bet') {
        if (H.phase !== 'betting' || H.pendingBets[senderId]) return;
        const horse = Number(data.horse), amount = Number(data.amount);
        if (!Number.isInteger(horse) || horse < 0 || horse >= HORSES.length) return;
        if (!BET_AMOUNTS.includes(amount) || (H.coins[senderId] || 0) < amount) return;
        H.coins[senderId] -= amount;
        H.pendingBets[senderId] = { type: 'bet', horse, amount, odds: getOdds(H.pos) };
        if (H.order.every((id) => !!H.pendingBets[id])) closeBettingAndMoveToRoll(api, H);
        else syncAll(api, H);
      } else if (data.t === 'pass') {
        if (H.phase !== 'betting' || H.pendingBets[senderId]) return;
        H.pendingBets[senderId] = { type: 'pass' };
        if (H.order.every((id) => !!H.pendingBets[id])) closeBettingAndMoveToRoll(api, H);
        else syncAll(api, H);
      } else if (data.t === 'closeBet') {
        if (senderId === api.myId || (sender && sender.isHost)) closeBettingAndMoveToRoll(api, H);
      } else if (data.t === 'roll') {
        if (H.phase === 'rolling' && senderId === currentRollerId(H)) executeRoll(api, H, senderId);
      } else if (data.t === 'newRace') {
        if ((senderId === api.myId || (sender && sender.isHost)) && H.phase === 'finished') startNewRace(api, H);
      }
    },

    clientEnter(api, C) {
      Object.assign(C, {
        state: null, visPos: [0, 0, 0, 0, 0], targetPos: [0, 0, 0, 0, 0], particles: [],
        selHorse: 0, selAmt: 10, localChoice: null, lastRollSeq: 0, lastCountdown: -1,
        lastPhase: '', sentRollTurn: -1, shakeOn: false, shakeBound: false, eventPopup: null
      });

      const style = document.createElement('style');
      style.textContent = STYLE_CSS;
      api.root.appendChild(style);

      const wrap = document.createElement('div');
      wrap.className = 'horse-wrap fg-noselect';
      wrap.innerHTML = `<div class="horse-top"></div><canvas class="fg-canvas"></canvas><div class="horse-players"></div><div class="horse-feed">경주 준비 중...</div><div class="horse-panel"></div>`;
      api.root.appendChild(wrap);

      C.elTop = wrap.querySelector('.horse-top');
      C.canvas = wrap.querySelector('canvas');
      C.elPlayers = wrap.querySelector('.horse-players');
      C.elFeed = wrap.querySelector('.horse-feed');
      C.elPanel = wrap.querySelector('.horse-panel');

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      C.canvas.width = CANVAS_W * dpr;
      C.canvas.height = CANVAS_H * dpr;
      const ctx = C.canvas.getContext('2d');
      ctx.scale(dpr, dpr);

      api.listen(C.elPanel, 'click', async (e) => {
        const btn = e.target.closest('button');
        if (!btn || btn.disabled || !C.state) return;
        const st = C.state;

        if (btn.dataset.horse !== undefined) {
          C.selHorse = Number(btn.dataset.horse);
          api.tone(540, 0.04, 'sine', 0.08);
          renderUI(api, C);
          return;
        }
        if (btn.dataset.amt !== undefined) {
          C.selAmt = Number(btn.dataset.amt);
          api.tone(620, 0.04, 'sine', 0.08);
          renderUI(api, C);
          return;
        }
        const act = btn.dataset.act;
        if (act === 'bet') {
          const myCoins = typeof st.coins[api.myId] === 'number' ? st.coins[api.myId] : 0;
          if (myCoins < C.selAmt) { api.toast('코인이 부족해요!'); return; }
          C.localChoice = { turn: st.turn, type: 'bet', horse: C.selHorse, amount: C.selAmt };
          api.tone(780, 0.06, 'sine', 0.1);
          api.timeout(() => api.tone(1040, 0.08, 'sine', 0.1), 70);
          api.send({ t: 'bet', horse: C.selHorse, amount: C.selAmt });
        } else if (act === 'pass') {
          C.localChoice = { turn: st.turn, type: 'pass' };
          api.tone(360, 0.06, 'sine', 0.08);
          api.send({ t: 'pass' });
        } else if (act === 'closeBet') {
          api.send({ t: 'closeBet' });
        } else if (act === 'roll') {
          triggerRoll(api, C);
        } else if (act === 'shake') {
          if (C.shakeOn) { C.shakeOn = false; api.toast('흔들어 굴리기 꺼짐', 1200); renderUI(api, C); return; }
          if (!C.shakeBound) {
            const ok = await api.shake(() => { if (C.shakeOn) triggerRoll(api, C); });
            if (!ok) { api.toast('이 기기에서는 흔들기 센서를 사용할 수 없어요'); return; }
            C.shakeBound = true;
          }
          C.shakeOn = true;
          api.toast('📱 폰을 흔들어 주사위를 굴려보세요!', 1800);
          renderUI(api, C);
        } else if (act === 'newRace') {
          api.send({ t: 'newRace' });
        }
      });

      api.listen(window, 'keydown', (e) => {
        if ((e.code === 'Space' || e.code === 'Enter') && C.state && C.state.phase === 'rolling' && C.state.rollerId === api.myId) {
          e.preventDefault();
          triggerRoll(api, C);
        }
      });

      api.raf(() => drawTrack(ctx, C, api, performance.now()));
    },

    clientMessage(api, C, data) {
      if (!data || data.t !== 'sync') return;
      const prevPhase = C.lastPhase;
      C.state = data;
      C.lastPhase = data.phase;

      if (data.phase === 'countdown') {
        C.visPos = data.pos.slice();
        C.targetPos = data.pos.slice();
        C.localChoice = null;
        C.sentRollTurn = -1;
        C.eventPopup = null;
        if (data.countdown !== C.lastCountdown) {
          C.lastCountdown = data.countdown;
          api.tone(data.countdown > 0 ? 520 : 880, data.countdown > 0 ? 0.08 : 0.18, 'triangle', data.countdown > 0 ? 0.12 : 0.15);
        }
      } else {
        C.lastCountdown = -1;
        C.targetPos = data.pos.slice();
      }

      if (data.phase === 'betting' && prevPhase !== 'betting') {
        C.localChoice = null;
        C.sentRollTurn = -1;
        const myCoins = typeof data.coins[api.myId] === 'number' ? data.coins[api.myId] : START_COINS;
        if (C.selAmt > myCoins) C.selAmt = myCoins >= 20 ? 20 : 10;
      }

      if (data.rollSeq && data.rollSeq !== C.lastRollSeq && data.lastRoll) {
        C.lastRollSeq = data.rollSeq;
        api.tone(440, 0.06, 'triangle', 0.11);
        api.timeout(() => api.tone(560, 0.06, 'triangle', 0.11), 90);
        api.timeout(() => api.tone(680, 0.09, 'triangle', 0.12), 180);
        if (data.lastRoll.event) {
          const ev = data.lastRoll.event;
          C.eventPopup = { icon: ev.icon, title: ev.title, desc: ev.desc, negative: ev.negative, until: performance.now() + 1950 };
          api.timeout(() => {
            if (ev.negative) api.buzzer();
            else { api.tone(880, 0.09, 'triangle', 0.13); api.timeout(() => api.tone(1175, 0.14, 'triangle', 0.14), 90); }
          }, 320);
        }
      }

      if (data.phase === 'finished' && prevPhase !== 'finished') {
        api.fanfare();
        spawnConfetti(C, 55);
      }

      renderUI(api, C);
    }
  });
})();
