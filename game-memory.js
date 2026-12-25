(() => {
  'use strict';

  const INITIAL_LEN = 3;
  const RANK_POINTS = [4, 2, 1];
  const PADS = [
    { idx: 0, emoji: '🔴', label: '도', note: 'C4', freq: 262, cls: 'mem-pad-0', color: '#ef4444' },
    { idx: 1, emoji: '🟡', label: '미', note: 'E4', freq: 330, cls: 'mem-pad-1', color: '#facc15' },
    { idx: 2, emoji: '🟢', label: '솔', note: 'G4', freq: 392, cls: 'mem-pad-2', color: '#22c55e' },
    { idx: 3, emoji: '🔵', label: "도'", note: 'C5', freq: 523, cls: 'mem-pad-3', color: '#38bdf8' }
  ];
  const KEY_TO_PAD = { '1': 0, q: 0, Q: 0, '2': 1, w: 1, W: 1, '3': 2, a: 2, A: 2, '4': 3, s: 3, S: 3 };

  function pickNextPad(seq) {
    let pick = Math.floor(Math.random() * 4);
    const n = seq.length;
    if (n >= 2 && seq[n - 1] === seq[n - 2] && pick === seq[n - 1]) {
      pick = (pick + 1 + Math.floor(Math.random() * 3)) % 4;
    }
    return pick;
  }

  function buildInitialSeq() {
    const seq = [];
    for (let i = 0; i < INITIAL_LEN; i++) seq.push(pickNextPad(seq));
    if (seq.every((v) => v === seq[0])) seq[seq.length - 1] = (seq[0] + 1 + Math.floor(Math.random() * 3)) % 4;
    return seq;
  }

  const calcStepMs = (round) => Math.max(320, 560 - (round - 1) * 28);
  const calcInputMs = (seqLen) => 8000 + seqLen * 1500;
  const formatSec = (ms) => (Math.max(0, ms) / 1000).toFixed(2) + '초';

  function playPadTone(api, idx, durSec) {
    const pad = PADS[idx];
    if (!pad) return;
    const d = durSec || 0.24;
    api.tone(pad.freq, d, 'triangle', 0.16);
    api.tone(pad.freq * 2, Math.min(0.11, d * 0.45), 'sine', 0.035);
  }

  // ==================== HOST LOGIC ====================
  function clearHostTimers(H) {
    if (Array.isArray(H.timers)) H.timers.forEach((id) => clearTimeout(id));
    H.timers = [];
  }

  function hostDelay(api, H, fn, ms) {
    const myGen = H.gen;
    const id = api.timeout(() => { if (H.gen === myGen) fn(); }, ms);
    H.timers.push(id);
    return id;
  }

  function makePlayerState(api, p, status) {
    return {
      name: p.name, avatar: p.avatar, color: api.colorOf(p.id),
      alive: true, roundStatus: status, ms: null, cleared: 0, totalMs: 0, elimRound: null, left: false
    };
  }

  function buildSyncPayload(api, H) {
    const players = (H.playerOrder || []).map((pid) => {
      const ps = H.playersState && H.playersState[pid];
      if (!ps) return null;
      const live = api.player(pid);
      return {
        id: pid, name: live ? live.name : ps.name, avatar: live ? live.avatar : ps.avatar,
        color: live ? api.colorOf(pid) : ps.color, alive: !!ps.alive,
        status: ps.roundStatus, ms: ps.ms, cleared: ps.cleared, elimRound: ps.elimRound, left: !!ps.left
      };
    }).filter(Boolean);
    return {
      t: 'sync', matchId: H.matchId, phase: H.phase, round: H.round, cd: H.cd || 0,
      isSolo: !!H.isSolo, seq: H.seq ? H.seq.slice() : [],
      stepMs: H.stepMs || 560, leadMs: H.leadMs || 0, inputMs: H.inputMs || 12500,
      players, fastest: H.fastest ? Object.assign({}, H.fastest) : null,
      roundSurvivors: H.roundSurvivors || 0,
      rankings: H.rankings ? H.rankings.map((r) => Object.assign({}, r)) : null,
      winnerBanner: H.winnerBanner || ''
    };
  }

  const broadcastSync = (api, H) => api.broadcast(buildSyncPayload(api, H));

  function resetHostState(api, H, list, status) {
    clearHostTimers(H);
    H.gen = (H.gen || 0) + 1;
    H.cd = 0; H.stepMs = 560; H.leadMs = 0; H.inputMs = 12500;
    H.isSolo = list.length <= 1;
    H.playerOrder = list.map((p) => p.id);
    H.playersState = {};
    list.forEach((p) => { H.playersState[p.id] = makePlayerState(api, p, status); });
    H.fastest = null; H.roundSurvivors = list.length; H.rankings = null; H.winnerBanner = '';
  }

  function hostInitIdle(api, H) {
    resetHostState(api, H, api.players, 'ready');
    H.matchId = H.matchId || 0; H.phase = 'idle'; H.round = 0; H.seq = [];
    broadcastSync(api, H);
  }

  function hostStartMatch(api, H) {
    const list = api.players;
    if (!list.length) return;
    resetHostState(api, H, list, 'waiting');
    H.matchId = (H.matchId || 0) + 1;
    H.round = 1; H.seq = buildInitialSeq(); H.phase = 'countdown'; H.cd = 3;
    broadcastSync(api, H);
    hostDelay(api, H, () => { H.cd = 2; broadcastSync(api, H); }, 650);
    hostDelay(api, H, () => { H.cd = 1; broadcastSync(api, H); }, 1300);
    hostDelay(api, H, () => hostBeginWatch(api, H, 280), 1950);
  }

  function hostBeginWatch(api, H, leadMs) {
    clearHostTimers(H);
    H.phase = 'watch'; H.cd = 0; H.fastest = null;
    H.stepMs = calcStepMs(H.round); H.leadMs = leadMs; H.inputMs = calcInputMs(H.seq.length);
    H.playerOrder.forEach((pid) => {
      const ps = H.playersState[pid];
      if (!ps) return;
      ps.ms = null; ps.roundStatus = ps.alive ? 'waiting' : 'out';
    });
    broadcastSync(api, H);
    hostDelay(api, H, () => hostBeginInput(api, H), H.leadMs + H.seq.length * H.stepMs + 340);
  }

  function hostHasWaiting(H) {
    return H.playerOrder.some((pid) => {
      const ps = H.playersState[pid];
      return ps && ps.alive && ps.roundStatus === 'waiting';
    });
  }

  function hostBeginInput(api, H) {
    clearHostTimers(H);
    H.phase = 'input';
    broadcastSync(api, H);
    if (!hostHasWaiting(H)) { hostEndRound(api, H); return; }

    hostDelay(api, H, () => {
      if (H.phase !== 'input') return;
      H.playerOrder.forEach((pid) => {
        const ps = H.playersState[pid];
        if (ps && ps.alive && ps.roundStatus === 'waiting') {
          ps.alive = false;
          ps.roundStatus = 'timeout';
          ps.elimRound = H.round;
        }
      });
      hostEndRound(api, H);
    }, H.inputMs + 450);
  }

  function hostCheckAllDone(api, H) {
    if (H.phase === 'input' && !hostHasWaiting(H)) hostEndRound(api, H);
  }

  function hostEndRound(api, H) {
    clearHostTimers(H);
    const survivors = [];
    let fastest = null;

    H.playerOrder.forEach((pid) => {
      const ps = H.playersState[pid];
      if (!ps || !ps.alive || ps.roundStatus !== 'pass') return;
      survivors.push(pid);
      if (ps.ms != null && (!fastest || ps.ms < fastest.ms)) {
        const live = api.player(pid);
        fastest = { id: pid, name: live ? live.name : ps.name, avatar: live ? live.avatar : ps.avatar, ms: ps.ms };
      }
    });

    H.fastest = fastest;
    H.roundSurvivors = survivors.length;
    const matchOver = H.isSolo ? survivors.length === 0 : survivors.length <= 1;
    if (matchOver) { hostFinishMatch(api, H, survivors); return; }

    H.phase = 'roundEnd';
    broadcastSync(api, H);
    hostDelay(api, H, () => {
      H.round += 1;
      H.seq.push(pickNextPad(H.seq));
      hostBeginWatch(api, H, 650);
    }, H.isSolo ? 1700 : 2400);
  }

  function hostFinishMatch(api, H, survivors) {
    clearHostTimers(H);
    H.phase = 'gameover';

    const entries = H.playerOrder.map((pid) => {
      const ps = H.playersState[pid];
      const live = api.player(pid);
      return {
        id: pid, name: live ? live.name : ps.name, avatar: live ? live.avatar : ps.avatar,
        color: live ? api.colorOf(pid) : ps.color, alive: !!ps.alive,
        cleared: ps.cleared, totalMs: ps.totalMs, elimRound: ps.elimRound, pts: 0, rank: 1
      };
    });

    let scoreChanged = false;
    if (H.isSolo) {
      const solo = entries[0];
      if (solo) {
        solo.pts = Math.min(4, Math.floor(solo.cleared / 3));
        if (solo.pts > 0 && api.player(solo.id)) { api.addScore(solo.id, solo.pts); scoreChanged = true; }
        H.winnerBanner = solo.cleared > 0
          ? `🎵 ${solo.cleared}라운드 클리어! (최고 ${INITIAL_LEN + solo.cleared - 1}음표)`
          : '💥 아쉽게 1라운드에서 탈락했어요!';
      }
    } else {
      entries.sort((a, b) => {
        if (b.alive !== a.alive) return (b.alive ? 1 : 0) - (a.alive ? 1 : 0);
        if (b.cleared !== a.cleared) return b.cleared - a.cleared;
        return (a.cleared > 0 && b.cleared > 0) ? a.totalMs - b.totalMs : 0;
      });
      const maxCleared = entries.length ? entries[0].cleared : 0;
      for (let i = 0; i < entries.length; i++) {
        const prev = entries[i - 1];
        const tied = prev && entries[i].alive === prev.alive && entries[i].cleared === prev.cleared && entries[i].totalMs === prev.totalMs;
        entries[i].rank = tied ? prev.rank : i + 1;
        if (maxCleared > 0 && entries[i].rank <= RANK_POINTS.length) {
          entries[i].pts = RANK_POINTS[entries[i].rank - 1];
          if (entries[i].pts > 0 && api.player(entries[i].id)) { api.addScore(entries[i].id, entries[i].pts); scoreChanged = true; }
        }
      }
      if (survivors.length === 1 && entries[0]) H.winnerBanner = `🏆 ${entries[0].avatar} ${entries[0].name} 최후의 생존 우승!`;
      else if (maxCleared > 0 && entries[0]) H.winnerBanner = `🏆 ${entries[0].avatar} ${entries[0].name} 1등! (${maxCleared}라운드 생존)`;
      else H.winnerBanner = '💥 전원 1라운드 탈락! 다시 도전해요!';
    }

    H.rankings = entries;
    if (scoreChanged) api.syncScores();
    broadcastSync(api, H);
  }

  // ==================== CLIENT STYLES ====================
  const STYLE_CSS = `
    .mem-wrap { display:flex; flex-direction:column; gap:10px; }
    .mem-hud { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 12px; border-radius:14px; background:rgba(15,23,42,.72); border:1px solid rgba(148,163,184,.2); }
    .mem-hud-left { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
    .mem-badge { padding:4px 10px; border-radius:999px; font-size:.84rem; font-weight:800; background:rgba(99,102,241,.25); color:#e0e7ff; }
    .mem-badge-speed { background:rgba(245,158,11,.25); color:#fde68a; }
    .mem-timer { min-width:78px; text-align:center; padding:4px 10px; border-radius:999px; font-size:.88rem; font-weight:800; font-variant-numeric:tabular-nums; background:rgba(30,41,59,.9); border:1px solid rgba(148,163,184,.25); color:#f8fafc; }
    .mem-timer.urgent { background:rgba(239,68,68,.28); border-color:#ef4444; color:#fecaca; animation:memPulse .45s ease-in-out infinite alternate; }
    .mem-stage { text-align:center; padding:11px 14px; border-radius:16px; background:rgba(30,41,59,.86); border:1px solid rgba(148,163,184,.22); transition:border-color .2s, background .2s; }
    .mem-stage.phase-watch { border-color:rgba(99,102,241,.65); }
    .mem-stage.phase-input { border-color:rgba(16,185,129,.7); }
    .mem-stage.phase-fail { border-color:rgba(239,68,68,.75); background:rgba(127,29,29,.35); }
    .mem-stage.phase-pass { border-color:rgba(16,185,129,.75); background:rgba(6,78,59,.35); }
    .mem-title { font-size:1.06rem; font-weight:800; color:#f8fafc; line-height:1.3; }
    .mem-sub { font-size:.84rem; color:#cbd5e1; margin-top:3px; min-height:1.15em; }
    .mem-cd-big { font-size:2.1rem; font-weight:900; color:#fde047; line-height:1.1; text-shadow:0 0 18px rgba(250,204,21,.55); animation:memPop .32s ease; }
    .mem-dots { display:flex; flex-wrap:wrap; justify-content:center; gap:6px; margin-top:8px; min-height:13px; }
    .mem-dot { width:11px; height:11px; border-radius:50%; background:rgba(148,163,184,.25); border:1px solid rgba(148,163,184,.35); transition:transform .14s, background .14s, box-shadow .14s; }
    .mem-dot.done { transform:scale(1.1); border-color:rgba(255,255,255,.75); }
    .mem-dot.curr { border-color:#fde047; background:rgba(250,204,21,.35); transform:scale(1.22); }
    .mem-bar-track { height:6px; border-radius:999px; background:rgba(15,23,42,.75); overflow:hidden; margin-top:8px; }
    .mem-bar-fill { height:100%; width:100%; border-radius:999px; background:linear-gradient(90deg,#10b981,#38bdf8); transition:width .1s linear; }
    .mem-bar-fill.urgent { background:linear-gradient(90deg,#ef4444,#f59e0b); }
    .mem-grid { display:grid; grid-template-columns:1fr 1fr; gap:12px; width:100%; max-width:360px; margin:0 auto; }
    .mem-pad { position:relative; overflow:hidden; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; aspect-ratio:1.15/1; min-height:118px; max-height:150px; border-radius:22px; border:2px solid rgba(255,255,255,.18); color:#fff; cursor:pointer; touch-action:none; transition:transform .08s, box-shadow .12s, filter .12s, opacity .2s; box-shadow:inset 0 2px 10px rgba(255,255,255,.14), 0 8px 18px rgba(0,0,0,.38); }
    .mem-pad-0 { background:linear-gradient(145deg,#991b1b,#dc2626 60%,#7f1d1d); }
    .mem-pad-1 { background:linear-gradient(145deg,#a16207,#eab308 60%,#854d0e); }
    .mem-pad-2 { background:linear-gradient(145deg,#166534,#16a34a 60%,#14532d); }
    .mem-pad-3 { background:linear-gradient(145deg,#075985,#0284c7 60%,#0c4a6e); }
    .mem-pad.mem-lit { transform:scale(.95); filter:brightness(1.42) saturate(1.25); border-color:#fff; }
    .mem-pad.mem-watch-lit { transform:scale(1.04); filter:brightness(1.48) saturate(1.3); border-color:#fff; z-index:2; }
    .mem-pad-0.mem-lit, .mem-pad-0.mem-watch-lit { box-shadow:0 0 32px rgba(239,68,68,.95), inset 0 0 22px rgba(255,255,255,.5); }
    .mem-pad-1.mem-lit, .mem-pad-1.mem-watch-lit { box-shadow:0 0 32px rgba(250,204,21,.95), inset 0 0 22px rgba(255,255,255,.5); }
    .mem-pad-2.mem-lit, .mem-pad-2.mem-watch-lit { box-shadow:0 0 32px rgba(34,197,94,.95), inset 0 0 22px rgba(255,255,255,.5); }
    .mem-pad-3.mem-lit, .mem-pad-3.mem-watch-lit { box-shadow:0 0 32px rgba(56,189,248,.95), inset 0 0 22px rgba(255,255,255,.5); }
    .mem-pad.mem-dim { opacity:.45; cursor:default; }
    .mem-pad.mem-wrong { animation:memShake .36s ease; border-color:#fca5a5; box-shadow:0 0 26px rgba(239,68,68,.95); }
    .mem-pad.mem-hint { border-color:#fff; box-shadow:0 0 0 4px rgba(255,255,255,.85); filter:brightness(1.35); }
    .mem-pad-emoji { font-size:2.15rem; line-height:1; pointer-events:none; }
    .mem-pad-label { font-size:1.25rem; font-weight:900; pointer-events:none; text-shadow:0 2px 6px rgba(0,0,0,.4); }
    .mem-pad-note { font-size:.72rem; font-weight:700; opacity:.82; pointer-events:none; }
    .mem-float-note { position:absolute; top:38%; left:50%; transform:translate(-50%,-50%); font-size:1.5rem; font-weight:900; color:#fff; pointer-events:none; text-shadow:0 2px 10px rgba(0,0,0,.45); animation:memFloat .55s ease-out forwards; }
    .mem-roster { display:flex; flex-wrap:wrap; justify-content:center; gap:6px; }
    .mem-chip { display:inline-flex; align-items:center; gap:5px; padding:5px 10px; border-radius:999px; font-size:.82rem; font-weight:700; background:rgba(15,23,42,.72); border:1px solid rgba(148,163,184,.22); color:#f1f5f9; }
    .mem-chip.me { border-color:rgba(165,180,252,.75); }
    .mem-chip.pass { background:rgba(16,185,129,.22); border-color:rgba(16,185,129,.65); color:#a7f3d0; }
    .mem-chip.out { opacity:.48; text-decoration:line-through; }
    .mem-chip-ms { font-size:.74rem; color:#fde68a; font-weight:800; }
    .mem-results { display:flex; flex-direction:column; gap:10px; }
    .mem-winner-box { text-align:center; padding:14px; border-radius:16px; background:linear-gradient(135deg,rgba(99,102,241,.28),rgba(245,158,11,.25)); border:1px solid rgba(250,204,21,.45); font-size:1.06rem; font-weight:900; color:#fef08a; }
    .mem-rank-meta { font-size:.78rem; color:#94a3b8; font-weight:600; margin-left:4px; }
    .mem-actions { display:flex; flex-direction:column; gap:6px; }
    @keyframes memShake { 0%,100%{transform:translateX(0)} 20%{transform:translateX(-8px)} 45%{transform:translateX(8px)} 70%{transform:translateX(-5px)} }
    @keyframes memPop { 0%{transform:scale(.65);opacity:.3} 70%{transform:scale(1.12);opacity:1} 100%{transform:scale(1)} }
    @keyframes memPulse { from{transform:scale(1)} to{transform:scale(1.06)} }
    @keyframes memFloat { 0%{opacity:1;transform:translate(-50%,-30%) scale(.8)} 100%{opacity:0;transform:translate(-50%,-170%) scale(1.35)} }
  `;

  // ==================== CLIENT HELPERS ====================
  function clearWatchTimers(C) {
    if (Array.isArray(C.watchTimers)) C.watchTimers.forEach((id) => clearTimeout(id));
    C.watchTimers = [];
  }
  function clearInputTick(C) { if (C.inputTickId) { clearInterval(C.inputTickId); C.inputTickId = null; } }
  function clearPadTimers(C) {
    if (Array.isArray(C.padTimers)) C.padTimers.forEach((id) => { if (id) clearTimeout(id); });
    C.padTimers = [null, null, null, null];
  }
  function stopPhaseTimers(C) {
    clearWatchTimers(C);
    clearInputTick(C);
    C.ui.barTrack.classList.add('hidden');
    C.ui.timer.classList.remove('urgent');
    C.ui.pads.forEach((el) => el.classList.remove('mem-wrong', 'mem-hint'));
  }

  function spawnNoteFloat(api, padEl) {
    const span = document.createElement('span');
    span.className = 'mem-float-note';
    span.textContent = Math.random() < 0.5 ? '♪' : '♫';
    padEl.appendChild(span);
    api.timeout(() => { if (span.parentNode) span.parentNode.removeChild(span); }, 560);
  }

  function flashPad(api, C, idx, durMs, isWatch) {
    const padEl = C.ui && C.ui.pads[idx];
    if (!padEl) return;
    if (C.padTimers[idx]) clearTimeout(C.padTimers[idx]);
    padEl.classList.remove('mem-lit', 'mem-watch-lit', 'mem-wrong', 'mem-hint');
    void padEl.offsetWidth;
    padEl.classList.add(isWatch ? 'mem-watch-lit' : 'mem-lit');
    spawnNoteFloat(api, padEl);
    playPadTone(api, idx, Math.max(0.16, durMs / 1000));
    C.padTimers[idx] = api.timeout(() => {
      padEl.classList.remove('mem-lit', 'mem-watch-lit');
      C.padTimers[idx] = null;
    }, durMs);
  }

  function renderDots(C, mode, activeCount) {
    const seq = C.seq || [];
    if (!seq.length) { C.ui.dots.innerHTML = ''; return; }
    let html = '';
    for (let i = 0; i < seq.length; i++) {
      let cls = 'mem-dot';
      let style = '';
      const color = PADS[seq[i]] ? PADS[seq[i]].color : '#fff';
      if (mode === 'done' || i < activeCount) {
        cls += ' done';
        style = `background:${color};box-shadow:0 0 8px ${color};`;
      } else if (i === activeCount && (mode === 'watch' || C.myInputState === 'playing')) {
        cls += ' curr';
      }
      html += `<span class="${cls}" style="${style}"></span>`;
    }
    C.ui.dots.innerHTML = html;
  }

  const setPadsInteractive = (C, enabled) => C.ui.pads.forEach((btn) => btn.classList.toggle('mem-dim', !enabled));

  function renderRoster(api, C, players, phase) {
    C.ui.roster.innerHTML = (Array.isArray(players) ? players : []).map((p) => {
      const isMe = p.id === api.myId;
      let cls = 'mem-chip' + (isMe ? ' me' : '');
      let icon = '🎵';
      let extra = '';
      if (phase !== 'idle') {
        if (p.status === 'pass') {
          cls += ' pass';
          icon = '✅';
          if (p.ms != null) extra = `<span class="mem-chip-ms">${formatSec(p.ms)}</span>`;
        } else if (!p.alive || p.status === 'fail' || p.status === 'timeout' || p.status === 'out') {
          cls += ' out';
          icon = p.status === 'timeout' ? '⏰' : '💥';
        } else {
          icon = phase === 'input' ? '👆' : '👀';
        }
      }
      return `<span class="${cls}">${icon} ${api.escape(p.avatar)} ${api.escape(p.name)}${isMe ? '(나)' : ''} ${extra}</span>`;
    }).join('');
  }

  function renderGameOver(api, C, data) {
    C.ui.winnerBox.textContent = data.winnerBanner || '🏆 게임 종료!';
    const medals = ['🥇', '🥈', '🥉'];
    C.ui.rankList.innerHTML = (Array.isArray(data.rankings) ? data.rankings : []).map((r) => {
      const badge = r.rank <= 3 ? medals[r.rank - 1] : `${r.rank}위`;
      const info = r.cleared > 0
        ? `${r.cleared}라운드 생존${r.totalMs ? ' · ' + formatSec(r.totalMs) : ''}`
        : '1라운드 탈락';
      return `<li class="rank-item"><span>${badge} ${api.escape(r.avatar)} ${api.escape(r.name)}${r.id === api.myId ? ' (나)' : ''}<span class="mem-rank-meta">${info}</span></span><span class="rank-val">+${r.pts || 0}점</span></li>`;
    }).join('');
  }

  function startWatchPlayback(api, C, data) {
    stopPhaseTimers(C);
    C.playGen += 1;
    const myPlayGen = C.playGen;
    const seq = data.seq || [];
    const stepMs = data.stepMs || 560;
    const leadMs = data.leadMs || 0;
    const litMs = Math.max(180, Math.round(stepMs * 0.64));

    C.ui.timer.textContent = '👀 감상';
    setPadsInteractive(C, false);
    renderDots(C, 'watch', 0);

    for (let i = 0; i < seq.length; i++) {
      const stepIdx = i;
      const padIdx = seq[i];
      C.watchTimers.push(api.timeout(() => {
        if (C.playGen !== myPlayGen) return;
        flashPad(api, C, padIdx, litMs, true);
        renderDots(C, 'watch', stepIdx + 1);
      }, leadMs + stepIdx * stepMs));
    }
  }

  function startInputTimer(api, C, inputMs) {
    clearInputTick(C);
    C.inputStartLocal = Date.now();
    C.inputPerfStart = performance.now();
    C.inputMs = inputMs;
    C.ui.barTrack.classList.remove('hidden');

    const tick = () => {
      const remain = Math.max(0, C.inputMs - (Date.now() - C.inputStartLocal));
      const pct = C.inputMs > 0 ? (remain / C.inputMs) * 100 : 0;
      const urgent = remain <= 3500;
      C.ui.timer.textContent = `⏱ ${(remain / 1000).toFixed(1)}초`;
      C.ui.timer.classList.toggle('urgent', urgent);
      C.ui.barFill.style.width = `${pct.toFixed(1)}%`;
      C.ui.barFill.classList.toggle('urgent', urgent);
      if (remain <= 0) clearInputTick(C);
    };
    tick();
    C.inputTickId = api.interval(tick, 100);
  }

  function handlePadTap(api, C, idx) {
    if (C.phase === 'idle') { flashPad(api, C, idx, 240, false); return; }
    if (C.phase !== 'input' || C.myInputState !== 'playing') return;

    const expected = C.seq[C.stepIdx];
    if (idx === expected) {
      flashPad(api, C, idx, 220, false);
      C.stepIdx += 1;
      renderDots(C, 'input', C.stepIdx);
      if (C.stepIdx >= C.seq.length) {
        const ms = Math.max(1, Math.round(performance.now() - C.inputPerfStart));
        C.myInputState = 'passed';
        setPadsInteractive(C, false);
        C.ui.stage.className = 'mem-stage phase-pass';
        C.ui.title.textContent = C.isSolo ? '✅ 성공! 다음 라운드 준비 중...' : '✅ 성공! 다른 가족 기다리는 중...';
        C.ui.sub.textContent = `내 기록: ${formatSec(ms)} · 완벽한 리듬!`;
        api.timeout(() => {
          if (C.phase !== 'input') return;
          api.tone(587, 0.09, 'triangle', 0.11);
          api.timeout(() => { if (C.phase === 'input') api.tone(880, 0.14, 'triangle', 0.13); }, 85);
        }, 120);
        api.send({ t: 'pass', round: C.round, ms });
      } else {
        C.ui.sub.textContent = `${C.stepIdx} / ${C.seq.length} 음표 입력 중...`;
      }
    } else {
      C.myInputState = 'failed';
      setPadsInteractive(C, false);
      api.buzzer();
      const tappedEl = C.ui.pads[idx];
      const expectedEl = C.ui.pads[expected];
      if (tappedEl) { tappedEl.classList.remove('mem-wrong'); void tappedEl.offsetWidth; tappedEl.classList.add('mem-wrong'); }
      if (expectedEl) { expectedEl.classList.add('mem-hint'); api.timeout(() => expectedEl.classList.remove('mem-hint'), 900); }
      C.ui.stage.className = 'mem-stage phase-fail';
      C.ui.title.textContent = '💥 틀렸어요! 관전 중';
      const rightPad = PADS[expected];
      C.ui.sub.textContent = rightPad ? `정답은 ${rightPad.emoji} ${rightPad.label}(${rightPad.note})였어요!` : '다음 게임에 다시 도전해요!';
      api.send({ t: 'fail', round: C.round });
    }
  }

  function applySync(api, C, data) {
    if (!data || data.t !== 'sync') return;
    const nextKey = `${data.matchId}:${data.round}:${data.phase}`;
    const isPhaseChange = (C.phaseKey || '') !== nextKey;
    const cdKey = `${nextKey}:${data.cd || 0}`;
    const isCdChange = C.cdKey !== cdKey;

    C.phaseKey = nextKey;
    C.cdKey = cdKey;
    C.phase = data.phase;
    C.round = data.round || 0;
    C.isSolo = !!data.isSolo;
    C.seq = Array.isArray(data.seq) ? data.seq : [];

    const meEntry = (data.players || []).find((p) => p.id === api.myId) || null;
    const isOver = data.phase === 'gameover';
    const showStart = data.phase === 'idle' || isOver;

    if (data.phase === 'idle') {
      C.ui.roundBadge.textContent = '🎵 대기 중';
      C.ui.speedBadge.classList.add('hidden');
      C.ui.timer.textContent = '준비';
      C.ui.timer.classList.remove('urgent');
    } else {
      C.ui.roundBadge.textContent = `🎵 ${data.round}라운드 · ${C.seq.length}음표`;
      const showSpeed = data.round >= 4 && !isOver;
      C.ui.speedBadge.classList.toggle('hidden', !showSpeed);
      if (showSpeed) C.ui.speedBadge.textContent = data.round >= 8 ? '🔥 초고속' : '⚡ 빠르게';
    }

    C.ui.grid.classList.toggle('hidden', isOver);
    C.ui.results.classList.toggle('hidden', !isOver);
    C.ui.actions.classList.toggle('hidden', !showStart);
    C.ui.roster.classList.toggle('hidden', isOver);
    renderRoster(api, C, data.players, data.phase);

    if (data.phase === 'idle') {
      if (isPhaseChange) { stopPhaseTimers(C); C.myInputState = 'idle'; }
      C.ui.stage.className = 'mem-stage';
      C.ui.title.textContent = '🎵 멜로디를 듣고 똑같이 눌러보세요!';
      C.ui.sub.textContent = '패드를 눌러 소리 테스트를 해볼 수 있어요';
      C.ui.dots.innerHTML = '';
      setPadsInteractive(C, true);
    } else if (data.phase === 'countdown') {
      if (isPhaseChange) { stopPhaseTimers(C); C.myInputState = 'wait'; }
      C.ui.stage.className = 'mem-stage phase-watch';
      C.ui.title.innerHTML = `<div class="mem-cd-big">${Number(data.cd) || 1}</div>`;
      C.ui.sub.textContent = '집중! 곧 멜로디가 시작돼요 🎧';
      C.ui.dots.innerHTML = '';
      C.ui.timer.textContent = '준비!';
      setPadsInteractive(C, false);
      if (isCdChange) api.tone(540, 0.08, 'sine', 0.1);
    } else if (data.phase === 'watch') {
      const amAlive = meEntry ? meEntry.alive : false;
      C.ui.stage.className = 'mem-stage phase-watch';
      C.ui.title.textContent = amAlive ? '👀 잘 보고 들으세요!' : '👀 관전 중 — 멜로디 감상';
      C.ui.sub.textContent = `${data.round}라운드 · 총 ${C.seq.length}개의 음표를 기억해요`;
      if (isPhaseChange) {
        C.myInputState = amAlive ? 'watching' : 'spectator';
        startWatchPlayback(api, C, data);
      }
    } else if (data.phase === 'input' && isPhaseChange) {
      clearWatchTimers(C);
      C.stepIdx = 0;
      const amAlive = !!(meEntry && meEntry.alive && meEntry.status === 'waiting');
      C.myInputState = amAlive ? 'playing' : 'spectator';
      startInputTimer(api, C, data.inputMs || 12500);
      renderDots(C, 'input', 0);
      if (amAlive) {
        C.ui.stage.className = 'mem-stage phase-input';
        C.ui.title.textContent = '👆 지금 순서대로 눌러주세요!';
        C.ui.sub.textContent = `0 / ${C.seq.length} 음표 입력 중...`;
        setPadsInteractive(C, true);
        api.tone(660, 0.07, 'sine', 0.09);
      } else {
        C.ui.stage.className = 'mem-stage';
        C.ui.title.textContent = meEntry ? '💥 탈락 · 관전 중' : '👀 관전 중 — 다음 게임부터 참가!';
        C.ui.sub.textContent = '가족들이 멜로디를 따라하고 있어요 🎶';
        setPadsInteractive(C, false);
      }
    } else if (data.phase === 'roundEnd' && isPhaseChange) {
      stopPhaseTimers(C);
      setPadsInteractive(C, false);
      C.ui.timer.textContent = '완료!';
      renderDots(C, 'done', C.seq.length);
      if (meEntry && meEntry.status === 'timeout') {
        C.ui.stage.className = 'mem-stage phase-fail';
        C.ui.title.textContent = '⏰ 시간 초과! 관전 중';
        api.buzzer();
      } else {
        C.ui.stage.className = 'mem-stage phase-pass';
        C.ui.title.textContent = C.isSolo
          ? `🎉 ${data.round}라운드 클리어!`
          : `🎉 ${data.round}라운드 종료! 생존자 ${data.roundSurvivors}명`;
        api.tone(523, 0.08, 'triangle', 0.12);
        api.timeout(() => api.tone(659, 0.08, 'triangle', 0.12), 85);
        api.timeout(() => api.tone(784, 0.15, 'triangle', 0.14), 170);
      }
      C.ui.sub.textContent = data.fastest
        ? `⚡ 최고속: ${data.fastest.avatar} ${data.fastest.name} (${formatSec(data.fastest.ms)}) · 곧 다음 라운드!`
        : '곧 다음 라운드가 시작돼요!';
    } else if (isOver && isPhaseChange) {
      stopPhaseTimers(C);
      setPadsInteractive(C, false);
      C.ui.timer.textContent = '🏆 종료';
      C.ui.stage.className = 'mem-stage';
      C.ui.title.textContent = '🎊 게임이 끝났어요!';
      C.ui.sub.textContent = data.isSolo
        ? '3라운드 클리어마다 가족 점수 +1점 (최대 +4점)'
        : '1등 +4점 · 2등 +2점 · 3등 +1점이 점수판에 반영됐어요!';
      C.ui.dots.innerHTML = '';
      renderGameOver(api, C, data);
      const topCleared = data.rankings && data.rankings[0] ? data.rankings[0].cleared : 0;
      if (topCleared > 0) api.fanfare();
      else api.buzzer();
    }
  }

  // ==================== PLUGIN REGISTRATION ====================
  window.registerGame({
    id: 'memory',
    title: '리듬 기억력',
    emoji: '🎵',
    desc: '멜로디 순서 따라하기',
    minPlayers: 1,

    hostStart(api, H) { H.timers = []; H.gen = 0; H.matchId = 0; hostInitIdle(api, H); },

    hostInput(api, H, senderId, data) {
      if (!data || typeof data !== 'object') return;
      if (data.t === 'start') {
        const sender = api.player(senderId);
        if (sender && sender.isHost && (H.phase === 'idle' || H.phase === 'gameover')) hostStartMatch(api, H);
        return;
      }
      if (H.phase !== 'input' || data.round !== H.round) return;
      const ps = H.playersState && H.playersState[senderId];
      if (!ps || !ps.alive || ps.roundStatus !== 'waiting') return;
      if (data.t === 'pass') {
        const ms = api.clamp(Math.round(Number(data.ms) || 1), 1, 600000);
        ps.roundStatus = 'pass'; ps.ms = ms; ps.cleared += 1; ps.totalMs += ms;
        broadcastSync(api, H); hostCheckAllDone(api, H);
      } else if (data.t === 'fail') {
        ps.roundStatus = 'fail'; ps.alive = false; ps.elimRound = H.round;
        broadcastSync(api, H); hostCheckAllDone(api, H);
      }
    },

    hostStop(api, H) { clearHostTimers(H); H.gen = (H.gen || 0) + 1; },

    hostPlayerJoined(api, H, playerId) {
      if (H.phase === 'idle') {
        const p = api.player(playerId);
        if (p && !H.playersState[playerId]) {
          H.playerOrder.push(playerId);
          H.playersState[playerId] = makePlayerState(api, p, 'ready');
          H.isSolo = H.playerOrder.length <= 1;
        }
        broadcastSync(api, H);
      } else {
        api.sendTo(playerId, buildSyncPayload(api, H));
      }
    },

    hostPlayerLeft(api, H, playerId) {
      if (H.phase === 'idle') {
        H.playerOrder = (H.playerOrder || []).filter((id) => id !== playerId);
        if (H.playersState) delete H.playersState[playerId];
        H.isSolo = H.playerOrder.length <= 1;
        broadcastSync(api, H);
        return;
      }
      const ps = H.playersState && H.playersState[playerId];
      if (!ps) return;
      ps.left = true;
      if (ps.alive) { ps.alive = false; ps.roundStatus = 'out'; ps.elimRound = H.round || 1; }
      broadcastSync(api, H);
      hostCheckAllDone(api, H);
    },

    clientEnter(api, C) {
      Object.assign(C, {
        phase: 'idle', phaseKey: '', cdKey: '', round: 0, isSolo: false, seq: [],
        stepIdx: 0, myInputState: 'idle', playGen: 0, watchTimers: [],
        padTimers: [null, null, null, null], inputTickId: null, inputStartLocal: 0,
        inputPerfStart: 0, inputMs: 12500
      });

      const style = document.createElement('style');
      style.textContent = STYLE_CSS;
      api.root.appendChild(style);

      const wrap = document.createElement('div');
      wrap.className = 'mem-wrap fg-noselect';
      wrap.innerHTML = `
        <div class="mem-hud">
          <div class="mem-hud-left">
            <span class="mem-badge" data-el="roundBadge">🎵 대기 중</span>
            <span class="mem-badge mem-badge-speed hidden" data-el="speedBadge">⚡ 빠르게</span>
          </div>
          <span class="mem-timer" data-el="timer">준비</span>
        </div>
        <div class="mem-stage" data-el="stage">
          <div class="mem-title" data-el="title">🎵 멜로디를 듣고 똑같이 눌러보세요!</div>
          <div class="mem-sub" data-el="sub">패드를 눌러 소리 테스트를 해볼 수 있어요</div>
          <div class="mem-dots" data-el="dots"></div>
          <div class="mem-bar-track hidden" data-el="barTrack"><div class="mem-bar-fill" data-el="barFill"></div></div>
        </div>
        <div class="mem-grid" data-el="grid">
          ${PADS.map((p) => `<button type="button" class="mem-pad ${p.cls}" data-pad="${p.idx}"><span class="mem-pad-emoji">${p.emoji}</span><span class="mem-pad-label">${p.label}</span><span class="mem-pad-note">${p.note} · ${p.freq}Hz</span></button>`).join('')}
        </div>
        <div class="mem-results card hidden" data-el="results">
          <div class="mem-winner-box" data-el="winnerBox">🏆 게임 종료!</div>
          <ul class="rank-list" data-el="rankList"></ul>
        </div>
        <div class="mem-roster" data-el="roster"></div>
        <div class="mem-actions" data-el="actions">
          ${api.isHost
            ? '<button type="button" class="btn btn-primary btn-lg" data-el="startBtn">🎵 새 게임 시작</button>'
            : '<p class="hint-text" style="text-align:center;margin:4px 0;">방장이 시작하면 시작돼요 🎵</p>'}
        </div>`;
      api.root.appendChild(wrap);

      const q = (name) => wrap.querySelector(`[data-el="${name}"]`);
      const pads = Array.from(wrap.querySelectorAll('.mem-pad'));
      C.ui = {
        roundBadge: q('roundBadge'), speedBadge: q('speedBadge'), timer: q('timer'),
        stage: q('stage'), title: q('title'), sub: q('sub'), dots: q('dots'),
        barTrack: q('barTrack'), barFill: q('barFill'), grid: q('grid'), pads,
        results: q('results'), winnerBox: q('winnerBox'), rankList: q('rankList'),
        roster: q('roster'), actions: q('actions'), startBtn: q('startBtn')
      };

      pads.forEach((btn) => {
        const idx = Number(btn.dataset.pad);
        api.listen(btn, 'pointerdown', (e) => { e.preventDefault(); handlePadTap(api, C, idx); });
      });
      if (C.ui.startBtn) api.listen(C.ui.startBtn, 'click', () => api.send({ t: 'start' }));
      api.listen(window, 'keydown', (e) => {
        if (e.repeat) return;
        const tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        const idx = KEY_TO_PAD[e.key];
        if (idx !== undefined) { e.preventDefault(); handlePadTap(api, C, idx); }
      });
    },

    clientMessage(api, C, data) { applySync(api, C, data); },

    clientLeave(api, C) {
      C.playGen = (C.playGen || 0) + 1;
      clearWatchTimers(C);
      clearInputTick(C);
      clearPadTimers(C);
    }
  });
})();
