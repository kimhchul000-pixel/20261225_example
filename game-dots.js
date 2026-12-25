(() => {
  'use strict';

  const LOGICAL = 420, PAD = 48, SPAN = LOGICAL - PAD * 2;
  const RANK_POINTS = [4, 2, 1];
  const CONFETTI_COLORS = ['#f43f5e', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#fde047', '#ec4899'];

  // ==================== PURE HELPERS ====================
  function hexRgba(hex, alpha) {
    if (typeof hex !== 'string') return `rgba(99,102,241,${alpha})`;
    let s = hex.replace('#', '').trim();
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (s.length !== 6) return `rgba(99,102,241,${alpha})`;
    const n = parseInt(s, 16);
    if (Number.isNaN(n)) return `rgba(99,102,241,${alpha})`;
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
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

  function edgeCoords(size, dir, r, c) {
    const step = SPAN / size, x1 = PAD + c * step, y1 = PAD + r * step;
    return dir === 'h'
      ? { x1, y1, x2: x1 + step, y2: y1, mx: x1 + step * 0.5, my: y1 }
      : { x1, y1, x2: x1, y2: y1 + step, mx: x1, my: y1 + step * 0.5 };
  }

  function adjacentBoxes(size, dir, r, c) {
    const out = [];
    if (dir === 'h') {
      if (r > 0) out.push({ r: r - 1, c });
      if (r < size) out.push({ r, c });
    } else {
      if (c > 0) out.push({ r, c: c - 1 });
      if (c < size) out.push({ r, c });
    }
    return out;
  }

  function isBoxComplete(h, v, size, br, bc) {
    return Boolean(
      h[br * size + bc] && h[(br + 1) * size + bc] &&
      v[br * (size + 1) + bc] && v[br * (size + 1) + bc + 1]
    );
  }

  function hitTestEdge(st, lx, ly) {
    if (!st || !st.h || !st.v) return null;
    const n = st.boardSize || 4, step = SPAN / n, inset = step * 0.14;
    let best = null, bestDist = step * 0.42;

    for (let r = 0; r <= n; r++) {
      const dy = ly - (PAD + r * step);
      if (Math.abs(dy) > bestDist) continue;
      for (let c = 0; c < n; c++) {
        if (st.h[r * n + c]) continue;
        const x1 = PAD + c * step + inset, x2 = PAD + (c + 1) * step - inset;
        const d = Math.hypot(lx - (lx < x1 ? x1 : lx > x2 ? x2 : lx), dy);
        if (d < bestDist) { bestDist = d; best = { dir: 'h', r, c }; }
      }
    }
    for (let r = 0; r < n; r++) {
      const y1 = PAD + r * step + inset, y2 = PAD + (r + 1) * step - inset;
      const dy = ly - (ly < y1 ? y1 : ly > y2 ? y2 : ly);
      if (Math.abs(dy) > bestDist) continue;
      for (let c = 0; c <= n; c++) {
        if (st.v[r * (n + 1) + c]) continue;
        const dx = lx - (PAD + c * step);
        if (Math.abs(dx) > bestDist) continue;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) { bestDist = d; best = { dir: 'v', r, c }; }
      }
    }
    return best;
  }

  // ==================== HOST LOGIC ====================
  function hostSyncMeta(api, H) {
    if (!H.meta) H.meta = {};
    api.players.forEach((p) => {
      H.meta[p.id] = { name: p.name || '플레이어', avatar: p.avatar || '🙂', color: api.colorOf(p.id) };
    });
  }

  function makeSync(H, extra) {
    return Object.assign({
      t: 'sync', phase: H.phase, boardSize: H.boardSize, nextSize: H.nextSize,
      countdown: H.countdown || 0, order: (H.order || []).slice(), turnIdx: H.turnIdx || 0,
      h: H.h ? H.h.slice() : [], v: H.v ? H.v.slice() : [], boxes: H.boxes ? H.boxes.slice() : [],
      scores: Object.assign({}, H.scores || {}), meta: Object.assign({}, H.meta || {}),
      lastMove: H.lastMove || null, rankings: H.rankings || null, streak: H.streak || 0, seq: H.seq || 0
    }, extra || {});
  }

  function hostBroadcast(api, H, extra) {
    H.seq = (H.seq || 0) + 1;
    api.broadcast(makeSync(H, extra));
  }

  function hostResetBoard(api, H, size, shuffle) {
    H.boardSize = size;
    H.nextSize = size;
    H.order = api.players.map((p) => p.id);
    if (shuffle) {
      for (let i = H.order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = H.order[i]; H.order[i] = H.order[j]; H.order[j] = tmp;
      }
    }
    H.turnIdx = 0; H.streak = 0; H.lastMove = null; H.rankings = null;
    H.scores = {};
    H.order.forEach((id) => { H.scores[id] = 0; });
    H.h = new Array((size + 1) * size).fill(null);
    H.v = new Array(size * (size + 1)).fill(null);
    H.boxes = new Array(size * size).fill(null);
    hostSyncMeta(api, H);
  }

  function hostInitSetup(api, H) {
    H.matchGen = (H.matchGen || 0) + 1;
    H.phase = 'setup'; H.countdown = 0;
    hostResetBoard(api, H, H.nextSize === 3 ? 3 : 4, false);
    hostBroadcast(api, H, { ev: 'setup' });
  }

  function hostStartMatch(api, H) {
    if (api.players.length < 2) { api.toast('최소 2명이 필요해요!'); return; }
    H.matchGen = (H.matchGen || 0) + 1;
    const gen = H.matchGen;
    hostResetBoard(api, H, H.nextSize === 3 ? 3 : 4, true);
    H.phase = 'countdown'; H.countdown = 3;
    hostBroadcast(api, H, { ev: 'countdown' });

    const step = (n) => {
      api.timeout(() => {
        if (H.matchGen !== gen) return;
        if (n > 0) { H.countdown = n; hostBroadcast(api, H, { ev: 'countdown' }); step(n - 1); return; }
        if (H.order.length < 2) { hostInitSetup(api, H); return; }
        H.phase = 'playing'; H.countdown = 0;
        hostBroadcast(api, H, { ev: 'start' });
      }, 540);
    };
    step(2);
  }

  function hostFinishGame(api, H) {
    H.phase = 'finished'; H.countdown = 0;
    hostSyncMeta(api, H);
    const ids = (H.order || []).slice().sort((a, b) => (H.scores[b] || 0) - (H.scores[a] || 0));
    const rankings = [];
    let rank = 1;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i], boxes = H.scores[id] || 0;
      if (i > 0 && boxes < (H.scores[ids[i - 1]] || 0)) rank = i + 1;
      const pts = RANK_POINTS[rank - 1] || 0;
      const m = H.meta[id] || { name: '플레이어', avatar: '🙂', color: '#6366f1' };
      rankings.push({ id, rank, boxes, pts, name: m.name, avatar: m.avatar, color: m.color, tied: false });
    }
    rankings.forEach((r, i) => { r.tied = rankings.some((x, j) => j !== i && x.rank === r.rank); });
    H.rankings = rankings;
    rankings.forEach((e) => { if (e.pts > 0) api.addScore(e.id, e.pts); });
    api.syncScores();
    hostBroadcast(api, H, { ev: 'finish' });
  }

  function hostHandleClaim(api, H, senderId, data) {
    if (H.phase !== 'playing' || !H.order || H.order[H.turnIdx] !== senderId) return;
    const n = H.boardSize, { dir, r, c } = data;
    if (!Number.isInteger(r) || !Number.isInteger(c)) return;

    if (dir === 'h') {
      if (r < 0 || r > n || c < 0 || c >= n || H.h[r * n + c]) return;
      H.h[r * n + c] = senderId;
    } else if (dir === 'v') {
      if (r < 0 || r >= n || c < 0 || c > n || H.v[r * (n + 1) + c]) return;
      H.v[r * (n + 1) + c] = senderId;
    } else return;

    const completed = [];
    adjacentBoxes(n, dir, r, c).forEach(({ r: br, c: bc }) => {
      const bIdx = br * n + bc;
      if (!H.boxes[bIdx] && isBoxComplete(H.h, H.v, n, br, bc)) {
        H.boxes[bIdx] = senderId;
        H.scores[senderId] = (H.scores[senderId] || 0) + 1;
        completed.push({ r: br, c: bc });
      }
    });

    hostSyncMeta(api, H);
    H.moveSeq = (H.moveSeq || 0) + 1;
    H.lastMove = { dir, r, c, playerId: senderId, gained: completed.length, boxes: completed, moveSeq: H.moveSeq };

    const claimedBoxes = H.boxes.reduce((acc, v) => acc + (v ? 1 : 0), 0);
    if (claimedBoxes >= n * n) { hostFinishGame(api, H); return; }

    if (completed.length > 0) {
      H.streak = (H.streak || 0) + 1;
      hostBroadcast(api, H, { ev: 'bonus' });
    } else {
      H.streak = 0;
      H.turnIdx = (H.turnIdx + 1) % H.order.length;
      hostBroadcast(api, H, { ev: 'edge' });
    }
  }

  // ==================== CLIENT AUDIO & FX ====================
  function playPop(api) {
    api.tone(500, 0.06, 'sine', 0.13);
    api.timeout(() => api.tone(740, 0.06, 'triangle', 0.1), 35);
  }

  function playBonusChime(api, count) {
    api.tone(659.25, 0.09, 'triangle', 0.14);
    api.timeout(() => api.tone(880, 0.1, 'triangle', 0.14), 75);
    api.timeout(() => api.tone(1046.5, 0.15, 'triangle', 0.15), 150);
    if (count >= 2) api.timeout(() => api.tone(1318.5, 0.2, 'triangle', 0.16), 230);
  }

  function spawnParticles(C, x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = 1.6 + Math.random() * 3.8;
      C.particles.push({
        x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 0.6,
        r: 2.6 + Math.random() * 3.4, color, life: 1,
        decay: 0.024 + Math.random() * 0.018, gravity: 0.08, confetti: false
      });
    }
  }

  function spawnConfetti(C) {
    for (let i = 0; i < 64; i++) {
      C.particles.push({
        x: 30 + Math.random() * (LOGICAL - 60), y: -10 - Math.random() * 140,
        vx: (Math.random() - 0.5) * 2.4, vy: 1.4 + Math.random() * 2.6,
        w: 6 + Math.random() * 5, h: 4 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2, vrot: (Math.random() - 0.5) * 0.22,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length], life: 1,
        decay: 0.0055 + Math.random() * 0.004, gravity: 0.03, confetti: true
      });
    }
  }

  function addFloatText(C, text, x, y, color) {
    C.floatTexts.push({ text, x, y, color, start: performance.now(), dur: 1250 });
  }

  function getPlayerInfo(api, st, id) {
    const live = api.player(id), saved = st && st.meta ? st.meta[id] : null;
    return {
      name: (live && live.name) || (saved && saved.name) || '플레이어',
      avatar: (live && live.avatar) || (saved && saved.avatar) || '🙂',
      color: (saved && saved.color) || api.colorOf(id)
    };
  }

  // ==================== CLIENT UI ====================
  function buildUI(api, C) {
    const root = api.root;
    root.innerHTML = '';

    const style = document.createElement('style');
    style.textContent = [
      '.dots-wrap{display:flex;flex-direction:column;gap:8px;width:100%}',
      '.dots-banner{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 13px;border-radius:14px;background:rgba(30,41,59,.88);border:1.5px solid rgba(148,163,184,.22);transition:border-color .2s,box-shadow .2s}',
      '.dots-banner.my-turn{border-color:rgba(251,191,36,.85);box-shadow:0 0 16px rgba(251,191,36,.25);background:linear-gradient(135deg,rgba(30,41,59,.95),rgba(49,46,129,.85))}',
      '.dots-banner-main{font-weight:800;font-size:.98rem;display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dots-rem{flex:0 0 auto;font-size:.78rem;font-weight:700;padding:3px 9px;border-radius:999px;background:rgba(15,23,42,.65);color:#cbd5e1;border:1px solid rgba(148,163,184,.2)}',
      '.dots-scores{display:flex;flex-wrap:wrap;gap:6px;justify-content:center}',
      '.dots-chip{flex:1 1 0;min-width:78px;max-width:155px;display:flex;align-items:center;justify-content:space-between;gap:5px;padding:6px 9px;border-radius:12px;background:rgba(15,23,42,.62);border:1.5px solid rgba(148,163,184,.16);font-size:.82rem;font-weight:700;transition:transform .18s,border-color .18s,box-shadow .18s}',
      '.dots-chip.active{transform:translateY(-1px) scale(1.03);background:rgba(30,41,59,.96)}',
      '.dots-chip-left{display:flex;align-items:center;gap:4px;min-width:0}',
      '.dots-chip-dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto}',
      '.dots-chip-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e2e8f0}',
      '.dots-chip-val{flex:0 0 auto;font-weight:900;font-size:.9rem}',
      '.dots-canvas-box{width:100%;max-width:380px;margin:0 auto;position:relative}',
      '.dots-canvas{aspect-ratio:1/1;cursor:pointer}',
      '.dots-panel{display:flex;flex-direction:column;gap:8px}',
      '.dots-hint{text-align:center;font-size:.86rem;font-weight:600;color:#cbd5e1;padding:6px 10px;border-radius:11px;background:rgba(15,23,42,.48)}',
      '.dots-hint.mine{color:#fde68a;background:rgba(245,158,11,.14);border:1px solid rgba(245,158,11,.3)}',
      '.dots-card{padding:12px;display:flex;flex-direction:column;gap:8px}',
      '.dots-size-row{display:grid;grid-template-columns:1fr 1fr;gap:8px}',
      '.dots-size-btn{padding:9px 8px;border-radius:12px;border:1.5px solid rgba(148,163,184,.24);background:rgba(15,23,42,.6);color:#cbd5e1;font-weight:800;font-size:.88rem;cursor:pointer}',
      '.dots-size-btn.selected{border-color:#818cf8;background:rgba(99,102,241,.28);color:#fff;box-shadow:0 0 12px rgba(99,102,241,.3)}',
      '.dots-rank-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:11px;background:rgba(15,23,42,.62);border:1px solid rgba(148,163,184,.16);font-size:.9rem;font-weight:700}',
      '.dots-rank-row.first{background:linear-gradient(135deg,rgba(245,158,11,.24),rgba(30,41,59,.85));border-color:rgba(251,191,36,.55)}',
      '.dots-rank-pts{font-weight:900;color:#fde047;font-size:.86rem}'
    ].join('');
    root.appendChild(style);

    const wrap = document.createElement('div');
    wrap.className = 'dots-wrap fg-noselect';
    wrap.innerHTML =
      '<div class="dots-banner" id="dots-banner"><div class="dots-banner-main" id="dots-banner-text">🟦 점선 땅따먹기 준비 중...</div><span class="dots-rem" id="dots-rem">4×4</span></div>' +
      '<div class="dots-scores" id="dots-scores"></div>' +
      '<div class="dots-canvas-box"><canvas class="fg-canvas dots-canvas" id="dots-canvas"></canvas></div>' +
      '<div class="dots-panel" id="dots-panel"></div>';
    root.appendChild(wrap);

    const canvas = wrap.querySelector('#dots-canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(LOGICAL * dpr);
    canvas.height = Math.round(LOGICAL * dpr);

    Object.assign(C, {
      elBanner: wrap.querySelector('#dots-banner'),
      elBannerText: wrap.querySelector('#dots-banner-text'),
      elRem: wrap.querySelector('#dots-rem'),
      elScores: wrap.querySelector('#dots-scores'),
      elPanel: wrap.querySelector('#dots-panel'),
      canvas, ctx: canvas.getContext('2d'), dpr,
      state: null, hoverEdge: null, pressEdge: null, activePointer: null,
      pendingUntil: 0, particles: [], floatTexts: [], boxAnims: {},
      lastGlow: null, lastPanelKey: '', ready: true
    });

    const toLogical = (e) => {
      const r = canvas.getBoundingClientRect();
      return (!r.width || !r.height) ? { x: -999, y: -999 }
        : { x: ((e.clientX - r.left) / r.width) * LOGICAL, y: ((e.clientY - r.top) / r.height) * LOGICAL };
    };
    const isMyTurn = () => Boolean(C.state && C.state.phase === 'playing' && C.state.order && C.state.order[C.state.turnIdx] === api.myId);

    api.listen(canvas, 'pointerdown', (e) => {
      e.preventDefault();
      if (!isMyTurn() || performance.now() < C.pendingUntil) return;
      const pt = toLogical(e), hit = hitTestEdge(C.state, pt.x, pt.y);
      C.activePointer = e.pointerId; C.pressEdge = hit; C.hoverEdge = hit;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    });

    api.listen(canvas, 'pointermove', (e) => {
      if (!isMyTurn()) { C.hoverEdge = null; C.pressEdge = null; return; }
      const pt = toLogical(e), hit = hitTestEdge(C.state, pt.x, pt.y);
      if (C.activePointer === e.pointerId) { C.pressEdge = hit; C.hoverEdge = hit; }
      else if (e.pointerType === 'mouse') C.hoverEdge = hit;
    });

    const finishPointer = (e, commit) => {
      if (C.activePointer !== e.pointerId) return;
      const chosen = C.pressEdge;
      C.activePointer = null; C.pressEdge = null;
      if (e.pointerType !== 'mouse') C.hoverEdge = null;
      if (commit && chosen && isMyTurn() && performance.now() >= C.pendingUntil) {
        C.pendingUntil = performance.now() + 900;
        api.send({ t: 'claim', dir: chosen.dir, r: chosen.r, c: chosen.c });
      }
    };

    api.listen(canvas, 'pointerup', (e) => finishPointer(e, true));
    api.listen(canvas, 'pointercancel', (e) => finishPointer(e, false));
    api.listen(canvas, 'pointerleave', (e) => {
      if (e.pointerType === 'mouse' && C.activePointer === null) C.hoverEdge = null;
    });
    api.raf((now) => renderCanvas(api, C, now));
  }

  function bindHostButtons(api, C, startId) {
    C.elPanel.querySelectorAll('.dots-size-btn').forEach((btn) => {
      btn.onclick = () => { api.tone(520, 0.05, 'sine', 0.1); api.send({ t: 'setSize', size: Number(btn.dataset.sz) }); };
    });
    const btn = C.elPanel.querySelector(startId);
    if (btn) btn.onclick = () => api.send({ t: 'start' });
  }

  function renderHud(api, C) {
    const st = C.state;
    if (!st || !C.ready) return;

    const n = st.boardSize || 4, totalBoxes = n * n;
    const claimed = (st.boxes || []).reduce((acc, v) => acc + (v ? 1 : 0), 0);
    const rem = Math.max(0, totalBoxes - claimed);
    const activeId = st.phase === 'playing' && st.order ? st.order[st.turnIdx] : null;
    const myTurn = activeId === api.myId;

    C.elBanner.classList.toggle('my-turn', myTurn);
    if (st.phase === 'setup') {
      C.elBanner.style.borderColor = 'rgba(129,140,248,0.45)';
      C.elBannerText.textContent = '🟦 보드 크기를 정하고 시작하세요!';
      C.elRem.textContent = `${st.nextSize}×${st.nextSize} (${st.nextSize * st.nextSize}칸)`;
    } else if (st.phase === 'countdown') {
      C.elBanner.style.borderColor = 'rgba(251,191,36,0.6)';
      C.elBannerText.textContent = `🎯 곧 시작합니다... ${st.countdown || ''}`;
      C.elRem.textContent = `${n}×${n}`;
    } else if (st.phase === 'playing') {
      const cur = getPlayerInfo(api, st, activeId);
      C.elBanner.style.borderColor = myTurn ? '#fbbf24' : hexRgba(cur.color, 0.7);
      C.elBannerText.textContent = myTurn
        ? (st.streak > 0 ? '🔥 보너스 턴! 한 번 더 그으세요!' : '✨ 내 차례! 빈 선을 탭하세요')
        : (st.streak > 0 ? `🔥 ${cur.avatar} ${cur.name} 보너스 턴!` : `${cur.avatar} ${cur.name} 차례`);
      C.elRem.textContent = `남은 칸 ${rem}/${totalBoxes}`;
    } else if (st.phase === 'finished') {
      C.elBanner.style.borderColor = 'rgba(251,191,36,0.75)';
      const winners = (st.rankings || []).filter((r) => r.rank === 1);
      C.elBannerText.textContent = winners.length === 1
        ? `🏆 ${winners[0].avatar} ${winners[0].name} 우승! (${winners[0].boxes}칸)`
        : winners.length > 1
          ? `🤝 공동 우승! ${winners.map((w) => `${w.avatar}${w.name}`).join(' · ')}`
          : '🏁 게임 종료!';
      C.elRem.textContent = `${totalBoxes}/${totalBoxes} 완료`;
    }

    const order = st.order && st.order.length ? st.order : api.players.map((p) => p.id);
    C.elScores.innerHTML = order.map((id) => {
      const info = getPlayerInfo(api, st, id), cnt = (st.scores && st.scores[id]) || 0, isAct = id === activeId;
      const bStyle = isAct
        ? `border-color:${info.color};box-shadow:0 0 12px ${hexRgba(info.color, 0.45)};`
        : `border-color:${hexRgba(info.color, 0.25)};`;
      return `<div class="dots-chip${isAct ? ' active' : ''}" style="${bStyle}"><span class="dots-chip-left"><span class="dots-chip-dot" style="background:${info.color}"></span><span>${api.escape(info.avatar)}</span><span class="dots-chip-name">${api.escape(info.name)}</span></span><span class="dots-chip-val" style="color:${info.color}">${cnt}</span></div>`;
    }).join('');

    const rankSig = (st.rankings || []).map((r) => `${r.id}:${r.boxes}`).join(',');
    const panelKey = `${st.phase}|${st.nextSize}|${myTurn}|${activeId || ''}|${api.isHost}|${rankSig}`;
    if (C.lastPanelKey === panelKey) return;
    C.lastPanelKey = panelKey;

    if (st.phase === 'setup') {
      if (api.isHost) {
        C.elPanel.innerHTML = `<div class="card dots-card"><div class="dots-size-row"><button type="button" class="dots-size-btn${st.nextSize === 3 ? ' selected' : ''}" data-sz="3">3×3 (9칸 · 빠름)</button><button type="button" class="dots-size-btn${st.nextSize === 4 ? ' selected' : ''}" data-sz="4">4×4 (16칸 · 추천)</button></div><button type="button" class="btn btn-primary btn-lg" id="dots-btn-start">🟦 게임 시작!</button></div>`;
        bindHostButtons(api, C, '#dots-btn-start');
      } else {
        C.elPanel.innerHTML = `<div class="dots-hint">선택된 보드: <b>${st.nextSize}×${st.nextSize}</b> · 방장이 시작하면 시작돼요</div>`;
      }
    } else if (st.phase === 'countdown') {
      C.elPanel.innerHTML = '<div class="dots-hint">선 하나씩 그어 네모 칸을 완성하면 <b>🔥 보너스 턴!</b></div>';
    } else if (st.phase === 'playing') {
      if (myTurn) {
        C.elPanel.innerHTML = '<div class="dots-hint mine">👆 빈 점선 근처를 탭해서 선을 그으세요 (칸 완성 시 보너스 턴!)</div>';
      } else {
        const cur = getPlayerInfo(api, st, activeId);
        C.elPanel.innerHTML = `<div class="dots-hint">⏳ ${api.escape(cur.avatar)} ${api.escape(cur.name)}님이 선을 고르는 중...</div>`;
      }
    } else if (st.phase === 'finished') {
      const medals = ['🥇', '🥈', '🥉'];
      const rows = (st.rankings || []).map((r) => {
        const label = r.tied ? `공동 ${r.rank}위` : `${r.rank}위`;
        const medal = medals[r.rank - 1] || `${r.rank}.`;
        return `<div class="dots-rank-row${r.rank === 1 ? ' first' : ''}"><span>${medal} ${label} · ${api.escape(r.avatar)} ${api.escape(r.name)}</span><span><b style="color:${r.color}">${r.boxes}칸</b> <span class="dots-rank-pts">(+${r.pts}점)</span></span></div>`;
      }).join('');
      const hostCtrls = api.isHost
        ? `<div class="dots-size-row"><button type="button" class="dots-size-btn${st.nextSize === 3 ? ' selected' : ''}" data-sz="3">3×3 (9칸)</button><button type="button" class="dots-size-btn${st.nextSize === 4 ? ' selected' : ''}" data-sz="4">4×4 (16칸)</button></div><button type="button" class="btn btn-primary btn-lg" id="dots-btn-rematch">🔄 다시 하기</button>`
        : '<div class="dots-hint">방장이 [다시 하기]를 누르면 새 판이 시작돼요</div>';
      C.elPanel.innerHTML = `<div class="card dots-card">${rows}${hostCtrls}</div>`;
      if (api.isHost) bindHostButtons(api, C, '#dots-btn-rematch');
    }
  }

  // ==================== CANVAS RENDERING ====================
  function renderCanvas(api, C, now) {
    if (!C.ready) return;
    const ctx = C.ctx, st = C.state;
    ctx.save();
    ctx.scale(C.dpr, C.dpr);

    const bg = ctx.createRadialGradient(LOGICAL * 0.5, LOGICAL * 0.45, 24, LOGICAL * 0.5, LOGICAL * 0.5, LOGICAL * 0.72);
    bg.addColorStop(0, '#17223b'); bg.addColorStop(1, '#0b1120');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, LOGICAL, LOGICAL);
    ctx.strokeStyle = 'rgba(148,163,184,0.12)'; ctx.lineWidth = 1.5;
    roundRect(ctx, 14, 14, LOGICAL - 28, LOGICAL - 28, 18); ctx.stroke();

    const n = st ? (st.boardSize || 4) : 4, step = SPAN / n;
    const hArr = st && st.h ? st.h : [], vArr = st && st.v ? st.v : [], bArr = st && st.boxes ? st.boxes : [];
    const activeId = st && st.phase === 'playing' && st.order ? st.order[st.turnIdx] : null;
    const myTurn = activeId === api.myId, myColor = api.colorOf(api.myId);

    // 1. Completed boxes
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const owner = bArr[r * n + c];
        if (!owner) continue;
        const info = getPlayerInfo(api, st, owner), key = `${r},${c}`;
        let scale = 1;
        if (C.boxAnims[key]) {
          const t = api.clamp((now - C.boxAnims[key]) / 360, 0, 1);
          if (t >= 1) delete C.boxAnims[key];
          else scale = 0.4 + 0.6 * (1 + Math.sin(t * Math.PI) * 0.22 * (1 - t));
        }
        const bw = step - 14;
        ctx.save();
        ctx.translate(PAD + (c + 0.5) * step, PAD + (r + 0.5) * step);
        ctx.scale(scale, scale);
        roundRect(ctx, -bw / 2, -bw / 2, bw, bw, 12);
        ctx.fillStyle = hexRgba(info.color, 0.28); ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = hexRgba(info.color, 0.55); ctx.stroke();
        ctx.font = `${n === 3 ? 40 : 32}px sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(info.avatar, 0, 2);
        ctx.restore();
      }
    }

    // 2. Unclaimed edge guides
    ctx.save();
    ctx.strokeStyle = myTurn ? 'rgba(148,163,184,0.28)' : 'rgba(148,163,184,0.16)';
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.setLineDash([5, 7]);
    for (let r = 0; r <= n; r++) {
      for (let c = 0; c < n; c++) {
        if (hArr[r * n + c]) continue;
        const ec = edgeCoords(n, 'h', r, c);
        ctx.beginPath(); ctx.moveTo(ec.x1 + 11, ec.y1); ctx.lineTo(ec.x2 - 11, ec.y2); ctx.stroke();
      }
    }
    for (let r = 0; r < n; r++) {
      for (let c = 0; c <= n; c++) {
        if (vArr[r * (n + 1) + c]) continue;
        const ec = edgeCoords(n, 'v', r, c);
        ctx.beginPath(); ctx.moveTo(ec.x1, ec.y1 + 11); ctx.lineTo(ec.x2, ec.y2 - 11); ctx.stroke();
      }
    }
    ctx.restore();

    // 3. Hover / touch preview edge
    const preview = myTurn ? (C.pressEdge || C.hoverEdge) : null;
    if (preview) {
      const taken = preview.dir === 'h' ? hArr[preview.r * n + preview.c] : vArr[preview.r * (n + 1) + preview.c];
      if (!taken) {
        const ec = edgeCoords(n, preview.dir, preview.r, preview.c);
        ctx.save();
        ctx.lineCap = 'round'; ctx.shadowColor = myColor; ctx.shadowBlur = 14;
        ctx.strokeStyle = hexRgba(myColor, 0.55 + 0.25 * Math.sin(now * 0.01));
        ctx.lineWidth = C.pressEdge ? 11 : 8;
        ctx.beginPath(); ctx.moveTo(ec.x1, ec.y1); ctx.lineTo(ec.x2, ec.y2); ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Claimed edges + last-move glow
    const last = st && st.lastMove ? st.lastMove : null;
    const drawClaimed = (dir, r, c, owner) => {
      const info = getPlayerInfo(api, st, owner), ec = edgeCoords(n, dir, r, c);
      const isLast = Boolean(last && last.dir === dir && last.r === r && last.c === c);
      ctx.save();
      ctx.lineCap = 'round'; ctx.strokeStyle = info.color;
      ctx.lineWidth = n === 3 ? 10 : 8.5; ctx.shadowColor = info.color; ctx.shadowBlur = isLast ? 16 : 6;
      ctx.beginPath(); ctx.moveTo(ec.x1, ec.y1); ctx.lineTo(ec.x2, ec.y2); ctx.stroke();

      if (isLast) {
        let flash = 0.28;
        if (C.lastGlow && C.lastGlow.moveSeq === last.moveSeq) {
          const age = now - C.lastGlow.start;
          if (age < 1300) {
            const p = 1 - age / 1300;
            flash = 0.28 + 0.72 * p * (0.65 + 0.35 * Math.sin(age * 0.02));
            ctx.save(); ctx.shadowBlur = 0;
            ctx.strokeStyle = hexRgba('#ffffff', p * 0.65); ctx.lineWidth = 2.5;
            ctx.beginPath(); ctx.arc(ec.mx, ec.my, 8 + (1 - p) * 26, 0, Math.PI * 2); ctx.stroke();
            ctx.restore();
          }
        }
        ctx.strokeStyle = hexRgba('#ffffff', flash); ctx.lineWidth = 3.2;
        ctx.shadowColor = '#ffffff'; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.moveTo(ec.x1, ec.y1); ctx.lineTo(ec.x2, ec.y2); ctx.stroke();
      }
      ctx.restore();
    };
    for (let r = 0; r <= n; r++) for (let c = 0; c < n; c++) if (hArr[r * n + c]) drawClaimed('h', r, c, hArr[r * n + c]);
    for (let r = 0; r < n; r++) for (let c = 0; c <= n; c++) if (vArr[r * (n + 1) + c]) drawClaimed('v', r, c, vArr[r * (n + 1) + c]);

    // 5. Big glowing dots
    const dotR = n === 3 ? 10 : 8.5, dotPulse = myTurn ? 1 + Math.sin(now * 0.006) * 0.08 : 1;
    for (let r = 0; r <= n; r++) {
      for (let c = 0; c <= n; c++) {
        const dx = PAD + c * step, dy = PAD + r * step;
        ctx.save();
        ctx.shadowColor = myTurn ? 'rgba(165,180,252,0.85)' : 'rgba(148,163,184,0.45)';
        ctx.shadowBlur = myTurn ? 12 : 7; ctx.fillStyle = '#e2e8f0';
        ctx.beginPath(); ctx.arc(dx, dy, dotR * dotPulse, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0; ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(dx - dotR * 0.22, dy - dotR * 0.22, dotR * 0.38, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }

    // 6. Particles & confetti
    for (let i = C.particles.length - 1; i >= 0; i--) {
      const p = C.particles[i];
      p.x += p.vx; p.y += p.vy; p.vy += p.gravity; p.life -= p.decay;
      if (p.life <= 0) { C.particles.splice(i, 1); continue; }
      ctx.save(); ctx.globalAlpha = Math.min(1, p.life); ctx.fillStyle = p.color;
      if (p.confetti) {
        p.rot += p.vrot; ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      } else {
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }

    // 7. Floating pop texts
    for (let i = C.floatTexts.length - 1; i >= 0; i--) {
      const ft = C.floatTexts[i], el = now - ft.start;
      if (el >= ft.dur) { C.floatTexts.splice(i, 1); continue; }
      const p = el / ft.dur;
      ctx.save(); ctx.globalAlpha = p < 0.7 ? 1 : (1 - p) / 0.3;
      ctx.font = '900 21px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 5; ctx.strokeStyle = '#0f172a';
      const fy = ft.y - p * 34;
      ctx.strokeText(ft.text, ft.x, fy); ctx.fillStyle = ft.color; ctx.fillText(ft.text, ft.x, fy);
      ctx.restore();
    }

    // 8. Countdown overlay
    if (st && st.phase === 'countdown' && st.countdown > 0) {
      ctx.save(); ctx.fillStyle = 'rgba(15,23,42,0.58)'; ctx.fillRect(0, 0, LOGICAL, LOGICAL);
      ctx.font = '900 84px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 8; ctx.strokeStyle = '#0f172a';
      ctx.strokeText(String(st.countdown), LOGICAL / 2, LOGICAL / 2);
      ctx.fillStyle = '#fde047'; ctx.fillText(String(st.countdown), LOGICAL / 2, LOGICAL / 2);
      ctx.restore();
    }

    ctx.restore();
  }

  // ==================== REGISTRATION ====================
  window.registerGame({
    id: 'dots', title: '점선 땅따먹기', emoji: '🟦', desc: '선 그어 칸 차지하기', minPlayers: 2,

    hostStart(api, H) { hostInitSetup(api, H); },

    hostInput(api, H, senderId, data) {
      if (!data || typeof data.t !== 'string') return;
      if (data.t === 'setSize') {
        if (senderId !== api.myId || (H.phase !== 'setup' && H.phase !== 'finished')) return;
        const sz = data.size === 3 ? 3 : 4;
        H.nextSize = sz;
        if (H.phase === 'setup') hostResetBoard(api, H, sz, false);
        hostBroadcast(api, H, { ev: 'size' });
      } else if (data.t === 'start') {
        if (senderId === api.myId && (H.phase === 'setup' || H.phase === 'finished')) hostStartMatch(api, H);
      } else if (data.t === 'claim') {
        hostHandleClaim(api, H, senderId, data);
      }
    },

    hostPlayerJoined(api, H, playerId) {
      hostSyncMeta(api, H);
      if (H.phase === 'setup') {
        H.order = api.players.map((p) => p.id);
        H.order.forEach((id) => { if (typeof H.scores[id] !== 'number') H.scores[id] = 0; });
        hostBroadcast(api, H);
      } else if (H.phase) {
        api.sendTo(playerId, makeSync(H));
      }
    },

    hostPlayerLeft(api, H, playerId) {
      if (!H.order) return;
      const idx = H.order.indexOf(playerId);
      if (idx < 0) return;
      H.order.splice(idx, 1);
      if (H.phase === 'setup') { hostBroadcast(api, H); return; }
      if (H.phase === 'countdown') { if (H.order.length < 2) hostInitSetup(api, H); else hostBroadcast(api, H); return; }
      if (H.phase === 'playing') {
        if (H.order.length < 2) { if (H.order.length === 1) hostFinishGame(api, H); return; }
        if (idx < H.turnIdx) H.turnIdx -= 1;
        else if (idx === H.turnIdx) { H.turnIdx = H.turnIdx % H.order.length; H.streak = 0; }
        hostBroadcast(api, H);
      }
    },

    clientEnter(api, C) { buildUI(api, C); },

    clientMessage(api, C, data) {
      if (!C.ready || !data || data.t !== 'sync') return;
      if (C.state && typeof data.seq === 'number' && data.seq < C.state.seq) return;

      const prev = C.state;
      const prevTurnId = prev && prev.phase === 'playing' && prev.order ? prev.order[prev.turnIdx] : null;
      const prevMoveSeq = prev && prev.lastMove ? prev.lastMove.moveSeq : 0;
      C.state = data; C.pendingUntil = 0;

      if (data.phase === 'countdown' && data.countdown > 0 && (!prev || prev.countdown !== data.countdown)) {
        api.tone(440 + (3 - data.countdown) * 95, 0.08, 'triangle', 0.12);
      } else if (data.ev === 'start') {
        C.boxAnims = {}; C.lastGlow = null;
        api.tone(784, 0.16, 'triangle', 0.15);
        addFloatText(C, '🟦 시작!', LOGICAL / 2, LOGICAL / 2, '#fde047');
      }

      const lm = data.lastMove;
      if (lm && lm.moveSeq && lm.moveSeq !== prevMoveSeq) {
        const now = performance.now(), n = data.boardSize || 4, step = SPAN / n;
        const info = getPlayerInfo(api, data, lm.playerId), ec = edgeCoords(n, lm.dir, lm.r, lm.c);
        C.lastGlow = { moveSeq: lm.moveSeq, start: now };
        if (lm.gained > 0) {
          (lm.boxes || []).forEach((b) => {
            C.boxAnims[`${b.r},${b.c}`] = now;
            spawnParticles(C, PAD + (b.c + 0.5) * step, PAD + (b.r + 0.5) * step, info.color, 16);
          });
          if (data.phase === 'playing') {
            playBonusChime(api, lm.gained);
            api.toast('🔥 보너스 턴!', 1600);
            const lbl = lm.gained >= 2 ? `+${lm.gained}칸! 🔥 더블 보너스!` : '+1칸! 🔥 보너스 턴!';
            addFloatText(C, lbl, api.clamp(ec.mx, 110, LOGICAL - 110), api.clamp(ec.my - 12, 60, LOGICAL - 60), '#fde047');
          }
        } else {
          playPop(api);
          spawnParticles(C, ec.mx, ec.my, info.color, 8);
        }
      }

      const newTurnId = data.phase === 'playing' && data.order ? data.order[data.turnIdx] : null;
      if (data.ev === 'edge' && newTurnId === api.myId && prevTurnId !== api.myId) {
        api.timeout(() => api.tone(660, 0.08, 'sine', 0.09), 110);
      }
      if (data.ev === 'finish' && (!prev || prev.phase !== 'finished')) {
        api.fanfare();
        spawnConfetti(C);
        api.timeout(() => spawnConfetti(C), 450);
      }
      renderHud(api, C);
    }
  });
})();
