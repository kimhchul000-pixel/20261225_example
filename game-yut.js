(() => {
  'use strict';

  const HOME = -1, GOAL = 99, LOGICAL = 420, PAD = 42, SPAN = LOGICAL - PAD * 2;

  // Standard 29-station board: 0..19 outer CCW from bottom-right, 20..28 diagonals
  const STATIONS = [
    { x: 1, y: 1, big: 1, label: '출발' }, // 0: start/finish
    { x: 1, y: 0.8 }, { x: 1, y: 0.6 }, { x: 1, y: 0.4 }, { x: 1, y: 0.2 },
    { x: 1, y: 0, big: 1 },                // 5: top-right corner
    { x: 0.8, y: 0 }, { x: 0.6, y: 0 }, { x: 0.4, y: 0 }, { x: 0.2, y: 0 },
    { x: 0, y: 0, big: 1 },                // 10: top-left corner
    { x: 0, y: 0.2 }, { x: 0, y: 0.4 }, { x: 0, y: 0.6 }, { x: 0, y: 0.8 },
    { x: 0, y: 1, big: 1 },                // 15: bottom-left corner
    { x: 0.2, y: 1 }, { x: 0.4, y: 1 }, { x: 0.6, y: 1 }, { x: 0.8, y: 1 },
    { x: 5 / 6, y: 1 / 6 }, { x: 4 / 6, y: 2 / 6 }, // 20, 21: diag1 -> center
    { x: 0.5, y: 0.5, big: 1, label: '방' },        // 22: center
    { x: 2 / 6, y: 4 / 6 }, { x: 1 / 6, y: 5 / 6 }, // 23, 24: center -> 15
    { x: 1 / 6, y: 1 / 6 }, { x: 2 / 6, y: 2 / 6 }, // 25, 26: diag2 -> center
    { x: 4 / 6, y: 4 / 6 }, { x: 5 / 6, y: 5 / 6 }  // 27, 28: center -> 0
  ];

  // Explicit route tables (each ends at 0; stepping past 0 finishes to GOAL)
  const ROUTE_OUTER  = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 0];
  const ROUTE_DIAG1  = [5, 20, 21, 22, 23, 24, 15, 16, 17, 18, 19, 0];
  const ROUTE_DIAG2  = [10, 25, 26, 22, 27, 28, 0];
  const ROUTE_CENTER = [22, 27, 28, 0];

  // Static Back-Do (-1) lookup for non-junction stations: [dest, nextFrom]
  const BACK_MAP = {
    1: [0, 'outer'], 20: [5, 'outer'], 21: [20, 'diag1'],
    23: [22, 'diag1'], 24: [23, 'diag1'], 25: [10, 'outer'],
    26: [25, 'diag2'], 27: [22, 'diag2'], 28: [27, 'diag2']
  };

  // Remaining steps to GOAL from each station (2nd-place progress tie-break)
  const REM_STEPS = [
    1, 20, 19, 18, 17, 12, 15, 14, 13, 12, 7, 10, 9, 8, 7, 6, 5, 4, 3, 2,
    11, 10, 4, 8, 7, 6, 5, 3, 2
  ];

  const YUT_META = {
    '-1': { label: '빽도', color: '#ec4899', extra: false },
    '1':  { label: '도',   color: '#60a5fa', extra: false },
    '2':  { label: '개',   color: '#34d399', extra: false },
    '3':  { label: '걸',   color: '#fbbf24', extra: false },
    '4':  { label: '윷',   color: '#f97316', extra: true },
    '5':  { label: '모',   color: '#a855f7', extra: true }
  };

  function stXY(pos) {
    if (pos === GOAL) return { x: PAD + SPAN + 22, y: PAD + SPAN + 18 };
    if (pos === HOME) return { x: PAD + SPAN - 12, y: PAD + SPAN + 24 };
    const s = STATIONS[pos] || STATIONS[0];
    return { x: PAD + s.x * SPAN, y: PAD + s.y * SPAN };
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function computeMove(pos, fromRoute, steps) {
    if (pos === GOAL) return null;
    if (steps === -1) {
      if (pos === HOME) return null;
      let dest, nextFrom;
      if (pos === 22) {
        nextFrom = fromRoute === 'diag2' ? 'diag2' : 'diag1';
        dest = nextFrom === 'diag2' ? 26 : 21;
      } else if (pos === 15) {
        nextFrom = fromRoute === 'diag1' ? 'diag1' : 'outer';
        dest = nextFrom === 'diag1' ? 24 : 14;
      } else if (pos === 0) {
        nextFrom = fromRoute === 'diag2' ? 'diag2' : 'outer';
        dest = nextFrom === 'diag2' ? 28 : 19;
      } else if (BACK_MAP[pos]) {
        dest = BACK_MAP[pos][0]; nextFrom = BACK_MAP[pos][1];
      } else {
        dest = pos - 1; nextFrom = 'outer';
      }
      return { dest, path: [dest], nextFrom };
    }

    let route, routeName, startIdx;
    if (pos === HOME) { route = ROUTE_OUTER; routeName = 'outer'; startIdx = -1; }
    else if (pos === 5) { route = ROUTE_DIAG1; routeName = 'diag1'; startIdx = 0; }
    else if (pos === 10) { route = ROUTE_DIAG2; routeName = 'diag2'; startIdx = 0; }
    else if (pos === 22) { route = ROUTE_CENTER; routeName = 'diag2'; startIdx = 0; }
    else if (pos === 20 || pos === 21 || pos === 23 || pos === 24) {
      route = ROUTE_DIAG1; routeName = 'diag1'; startIdx = ROUTE_DIAG1.indexOf(pos);
    } else if (pos >= 25 && pos <= 28) {
      route = ROUTE_DIAG2; routeName = 'diag2'; startIdx = ROUTE_DIAG2.indexOf(pos);
    } else {
      route = ROUTE_OUTER; routeName = 'outer'; startIdx = ROUTE_OUTER.indexOf(pos);
    }

    const endIdx = startIdx + steps;
    const path = [];
    for (let i = startIdx + 1; i <= Math.min(endIdx, route.length - 1); i++) path.push(route[i]);
    if (endIdx >= route.length) {
      path.push(GOAL);
      return { dest: GOAL, path, nextFrom: routeName };
    }
    const dest = route[endIdx];
    const nextFrom = (routeName === 'diag1' && ((dest >= 16 && dest <= 19) || dest === 0)) ? 'outer' : routeName;
    return { dest, path, nextFrom };
  }

  function rollYutSticks() {
    // 4 sticks; stick 0 is marked for Back-Do; each flat side ~60% chance
    const sticks = [0, 1, 2, 3].map(() => Math.random() < 0.6);
    const flat = sticks.filter(Boolean).length;
    const steps = flat === 0 ? 5 : flat === 4 ? 4 : flat === 3 ? 3 : flat === 2 ? 2 : (sticks[0] ? -1 : 1);
    const meta = YUT_META[String(steps)];
    return { sticks, steps, label: meta.label, extra: meta.extra };
  }

  function pieceProgress(p) {
    return p.pos === GOAL ? 100 : p.pos === HOME ? 0 : 50 - (REM_STEPS[p.pos] || 20);
  }

  function getSelectableGroups(pieces) {
    const groups = [], seen = {};
    let homeAdded = false;
    (pieces || []).forEach((p, idx) => {
      if (p.pos === GOAL) return;
      if (p.pos === HOME) {
        if (!homeAdded) {
          homeAdded = true;
          groups.push({ pieceIdx: idx, pos: HOME, from: 'outer', count: pieces.filter((x) => x.pos === HOME).length });
        }
      } else if (!seen[p.pos]) {
        seen[p.pos] = true;
        groups.push({ pieceIdx: idx, pos: p.pos, from: p.from, count: pieces.filter((x) => x.pos === p.pos).length });
      }
    });
    return groups;
  }

  function hasAnyLegalMove(pieces, pending) {
    return (pieces || []).some((p) => pending.some((c) => !!computeMove(p.pos, p.from, c.steps)));
  }

  // ==================== HOST LOGIC ====================
  function makeSnapshot(H, extra) {
    const piecesCopy = {};
    (H.order || []).forEach((id) => {
      piecesCopy[id] = (H.pieces[id] || []).map((p) => ({ pos: p.pos, from: p.from }));
    });
    return Object.assign({
      t: 'state', phase: H.phase, countdown: H.countdown || 0,
      order: H.order.slice(), turnIdx: H.turnIdx, throwsLeft: H.throwsLeft,
      throwing: H.throwing, moving: H.moving,
      pending: H.pending.map((c) => ({ id: c.id, steps: c.steps, label: c.label })),
      pieces: piecesCopy, banner: H.banner || '', rankings: H.rankings || null, seq: H.seq
    }, extra || {});
  }

  function hostBroadcast(api, H, extra) {
    H.seq = (H.seq || 0) + 1;
    api.broadcast(makeSnapshot(H, extra));
  }

  function hostStartRound(api, H) {
    H.roundId = (H.roundId || 0) + 1;
    const rid = H.roundId;
    H.order = api.players.map((p) => p.id);
    for (let i = H.order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = H.order[i]; H.order[i] = H.order[j]; H.order[j] = t;
    }
    H.pieces = {};
    H.order.forEach((id) => { H.pieces[id] = [{ pos: HOME, from: 'outer' }, { pos: HOME, from: 'outer' }]; });
    Object.assign(H, {
      turnIdx: 0, turnToken: (H.turnToken || 0) + 1, throwsLeft: 1, throwing: false, moving: false,
      pending: [], nextChipId: 1, rankings: null, phase: 'countdown', countdown: 3, banner: '윷놀이 곧 시작!'
    });
    hostBroadcast(api, H);

    const tick = (n) => {
      api.timeout(() => {
        if (H.roundId !== rid) return;
        if (n > 0) { H.countdown = n; hostBroadcast(api, H); tick(n - 1); return; }
        if (H.order.length === 0) return;
        if (H.order.length === 1) { hostFinishGame(api, H, H.order[0]); return; }
        H.phase = 'playing'; H.countdown = 0;
        const first = api.player(H.order[0]);
        H.banner = `${first ? first.avatar + ' ' + first.name : '첫 번째'}부터 시작!`;
        hostBroadcast(api, H, { ev: 'start' });
      }, 620);
    };
    tick(2);
  }

  function hostAdvanceTurn(api, H) {
    if (H.phase !== 'playing' || H.order.length === 0) return;
    H.turnIdx = (H.turnIdx + 1) % H.order.length;
    H.turnToken = (H.turnToken || 0) + 1;
    H.throwsLeft = 1; H.pending = []; H.throwing = false; H.moving = false;
    const cur = api.player(H.order[H.turnIdx]);
    H.banner = `${cur ? cur.avatar + ' ' + cur.name : ''} 차례!`;
    hostBroadcast(api, H);
  }

  function hostFinishGame(api, H, winnerId) {
    Object.assign(H, { phase: 'finished', throwing: false, moving: false, pending: [], throwsLeft: 0 });
    const ranked = H.order.map((id) => {
      const pcs = H.pieces[id] || [];
      return {
        id, isWin: id === winnerId,
        done: pcs.filter((p) => p.pos === GOAL).length,
        prog: pcs.reduce((s, p) => s + pieceProgress(p), 0)
      };
    }).sort((a, b) => (a.isWin !== b.isWin ? (a.isWin ? -1 : 1) : b.done - a.done || b.prog - a.prog));

    const awards = [5, 2];
    H.rankings = ranked.map((r, idx) => {
      const pts = idx < awards.length ? awards[idx] : 0;
      if (pts > 0) api.addScore(r.id, pts);
      const pl = api.player(r.id);
      return { id: r.id, name: pl ? pl.name : '가족', avatar: pl ? pl.avatar : '🙂', done: r.done, pts };
    });
    api.syncScores();
    const w = H.rankings[0];
    H.banner = `🏆 ${w ? w.avatar + ' ' + w.name : ''} 승리! (+5점)`;
    hostBroadcast(api, H, { ev: 'finish' });
  }

  function hostHandleThrow(api, H, senderId) {
    if (H.phase !== 'playing' || H.throwing || H.moving) return;
    const curId = H.order[H.turnIdx];
    if (senderId !== curId || H.throwsLeft <= 0) return;
    const rid = H.roundId, tok = H.turnToken, res = rollYutSticks();
    const pl = api.player(curId), who = pl ? `${pl.avatar} ${pl.name}` : '';
    H.throwing = true;
    H.banner = `${who} 윷 던지는 중...`;
    hostBroadcast(api, H, {
      ev: 'throw',
      throwData: { playerId: curId, sticks: res.sticks, steps: res.steps, label: res.label, extra: res.extra }
    });

    api.timeout(() => {
      if (H.roundId !== rid || H.turnToken !== tok || H.phase !== 'playing') return;
      H.throwing = false;
      H.pending.push({ id: H.nextChipId++, steps: res.steps, label: res.label });
      if (!res.extra) H.throwsLeft = Math.max(0, H.throwsLeft - 1);

      if (res.extra) {
        H.banner = `${who} ${res.label}! 한 번 더 던지세요!`;
        hostBroadcast(api, H, { ev: 'landed', steps: res.steps, label: res.label, extra: true });
        return;
      }
      if (H.throwsLeft === 0 && !hasAnyLegalMove(H.pieces[curId], H.pending)) {
        H.banner = `${who} ${res.label}! 판 위에 말이 없어 차례가 넘어가요`;
        H.pending = [];
        hostBroadcast(api, H, { ev: 'skip' });
        api.timeout(() => {
          if (H.roundId === rid && H.turnToken === tok && H.phase === 'playing') hostAdvanceTurn(api, H);
        }, 1150);
        return;
      }
      H.banner = `${who} ${res.label}! 말과 결과를 골라 이동하세요`;
      hostBroadcast(api, H, { ev: 'landed', steps: res.steps, label: res.label, extra: false });
    }, 860);
  }

  function hostHandleMove(api, H, senderId, pieceIdx, chipId) {
    if (H.phase !== 'playing' || H.throwing || H.moving) return;
    const curId = H.order[H.turnIdx];
    if (senderId !== curId || H.throwsLeft > 0) return;
    const myPieces = H.pieces[curId];
    if (!myPieces || (pieceIdx !== 0 && pieceIdx !== 1)) return;
    const chipPos = H.pending.findIndex((c) => c.id === chipId);
    if (chipPos < 0) return;

    const target = myPieces[pieceIdx], chip = H.pending[chipPos];
    const mv = computeMove(target.pos, target.from, chip.steps);
    if (!mv) return;

    const movingIndices = target.pos === HOME
      ? [pieceIdx]
      : myPieces.map((p, i) => (p.pos === target.pos ? i : -1)).filter((i) => i >= 0);
    const startPos = target.pos;
    H.pending.splice(chipPos, 1);

    let stacked = false;
    if (mv.dest >= 0 && mv.dest <= 28) {
      myPieces.forEach((p, i) => {
        if (!movingIndices.includes(i) && p.pos === mv.dest) { stacked = true; p.from = mv.nextFrom; }
      });
    }
    movingIndices.forEach((i) => { myPieces[i].pos = mv.dest; myPieces[i].from = mv.nextFrom; });

    let capturedCount = 0, capturedName = '';
    if (mv.dest >= 0 && mv.dest <= 28) {
      H.order.forEach((oid) => {
        if (oid === curId) return;
        (H.pieces[oid] || []).forEach((p) => {
          if (p.pos === mv.dest) {
            p.pos = HOME; p.from = 'outer'; capturedCount++;
            const opl = api.player(oid);
            if (opl && !capturedName) capturedName = opl.name;
          }
        });
      });
    }

    const goaled = mv.dest === GOAL, allDone = myPieces.every((p) => p.pos === GOAL);
    const pl = api.player(curId), who = pl ? `${pl.avatar} ${pl.name}` : '';
    if (capturedCount > 0 && !allDone) { H.throwsLeft += 1; H.banner = `💥 ${who} ${capturedName} 말 잡았다! 한 번 더!`; }
    else if (goaled) H.banner = `🎉 ${who} 말 ${movingIndices.length > 1 ? '2개 동시 ' : ''}완주!`;
    else if (stacked) H.banner = `🤝 ${who} 업기 성공! 함께 이동해요`;
    else H.banner = `${who} ${chip.label} 이동!`;

    const rid = H.roundId, tok = H.turnToken, animMs = Math.max(360, mv.path.length * 125 + 160);
    H.moving = true;
    hostBroadcast(api, H, {
      ev: 'move',
      moveData: {
        playerId: curId, startPos, dest: mv.dest, path: mv.path,
        count: movingIndices.length, captured: capturedCount > 0, stacked, goaled, label: chip.label
      }
    });

    api.timeout(() => {
      if (H.roundId !== rid || H.turnToken !== tok || H.phase !== 'playing') return;
      H.moving = false;
      if (allDone) { hostFinishGame(api, H, curId); return; }
      if (H.throwsLeft > 0) { hostBroadcast(api, H); return; }
      if (H.pending.length > 0) {
        if (!hasAnyLegalMove(myPieces, H.pending)) {
          H.banner = `${who} 남은 빽도는 쓸 수 없어 차례가 넘어가요`;
          H.pending = [];
          hostBroadcast(api, H, { ev: 'skip' });
          api.timeout(() => {
            if (H.roundId === rid && H.turnToken === tok && H.phase === 'playing') hostAdvanceTurn(api, H);
          }, 1000);
          return;
        }
        hostBroadcast(api, H);
        return;
      }
      hostAdvanceTurn(api, H);
    }, animMs);
  }

  // ==================== CLIENT UI & CONTROLS ====================
  const CSS = `.yut-wrap{display:flex;flex-direction:column;gap:8px;width:100%;user-select:none;-webkit-user-select:none}.yut-players{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:2px 0}.yut-players::-webkit-scrollbar{display:none}.yut-pcard{flex:1 1 0;min-width:84px;display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:12px;background:rgba(15,23,42,.65);border:2px solid rgba(148,163,184,.18);transition:transform .15s,border-color .15s}.yut-pcard.active{border-color:#fbbf24;background:rgba(251,191,36,.14);transform:translateY(-1px);box-shadow:0 0 12px rgba(251,191,36,.25)}.yut-pav{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:16px;flex:0 0 auto;border:2px solid #fff}.yut-pinfo{min-width:0;flex:1}.yut-pname{font-size:12px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#f8fafc}.yut-pdots{display:flex;gap:4px;margin-top:2px;font-size:11px;line-height:1}.yut-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-radius:12px;background:rgba(30,41,59,.85);border:1px solid rgba(148,163,184,.2)}.yut-banner{font-size:13px;font-weight:700;color:#fef3c7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}.yut-shake-btn{flex:0 0 auto;padding:5px 9px;border-radius:999px;border:1px solid rgba(148,163,184,.3);background:rgba(15,23,42,.7);color:#cbd5e1;font-size:11px;font-weight:700;cursor:pointer}.yut-shake-btn.on{border-color:#34d399;background:rgba(16,185,129,.22);color:#6ee7b7}.yut-board-box{position:relative;width:100%;max-width:356px;margin:0 auto;aspect-ratio:1/1;border-radius:18px;overflow:hidden;box-shadow:0 10px 28px rgba(0,0,0,.42);border:1px solid rgba(251,191,36,.28)}.yut-canvas{display:block;width:100%;height:100%;touch-action:none}.yut-ctrl{background:rgba(30,41,59,.88);border:1px solid rgba(148,163,184,.2);border-radius:16px;padding:10px;display:flex;flex-direction:column;gap:8px;min-height:112px;justify-content:center}.yut-throw-btn{width:100%;padding:14px 16px;border-radius:14px;border:none;background:linear-gradient(135deg,#f59e0b,#ea580c);color:#fff;font-size:18px;font-weight:900;cursor:pointer;box-shadow:0 6px 20px rgba(245,158,11,.38)}.yut-throw-btn:active{transform:scale(.97)}.yut-throw-btn:disabled{opacity:.45;cursor:not-allowed}.yut-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:center}.yut-piece-btn{padding:7px 11px;border-radius:11px;border:2px solid rgba(148,163,184,.3);background:rgba(15,23,42,.72);color:#f8fafc;font-size:12px;font-weight:700;cursor:pointer}.yut-piece-btn.sel{border-color:#fbbf24;background:rgba(251,191,36,.22);color:#fef3c7;box-shadow:0 0 10px rgba(251,191,36,.3)}.yut-chip{padding:9px 14px;border-radius:12px;border:2px solid rgba(255,255,255,.22);color:#fff;font-size:14px;font-weight:800;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.28)}.yut-chip:active{transform:scale(.95)}.yut-chip.sel{border-color:#fff;box-shadow:0 0 0 3px rgba(251,191,36,.65)}.yut-chip.dim{opacity:.32;cursor:not-allowed}.yut-sub{text-align:center;font-size:12px;color:#cbd5e1;font-weight:600}.yut-win{display:flex;flex-direction:column;gap:8px;text-align:center}.yut-win-title{font-size:18px;font-weight:900;color:#fde68a}`;

  function buildClientUI(api, C) {
    api.root.innerHTML = '';
    const style = document.createElement('style');
    style.textContent = CSS;
    api.root.appendChild(style);

    const wrap = document.createElement('div');
    wrap.className = 'yut-wrap fg-noselect';
    wrap.innerHTML = `
      <div class="yut-players" id="yut-players"></div>
      <div class="yut-bar"><div class="yut-banner" id="yut-banner">윷놀이 준비 중...</div><button type="button" class="yut-shake-btn" id="yut-shake">📳 흔들기 OFF</button></div>
      <div class="yut-board-box"><canvas class="yut-canvas" id="yut-canvas"></canvas></div>
      <div class="yut-ctrl" id="yut-ctrl"></div>
    `;
    api.root.appendChild(wrap);

    C.elPlayers = wrap.querySelector('#yut-players');
    C.elBanner = wrap.querySelector('#yut-banner');
    C.elShake = wrap.querySelector('#yut-shake');
    C.elCtrl = wrap.querySelector('#yut-ctrl');
    C.canvas = wrap.querySelector('#yut-canvas');
    C.ctx = C.canvas.getContext('2d');
    C.dpr = Math.min(window.devicePixelRatio || 1, 2);
    C.canvas.width = LOGICAL * C.dpr;
    C.canvas.height = LOGICAL * C.dpr;

    Object.assign(C, {
      state: null, selPiece: null, selChip: null, shakeRegistered: false, shakeEnabled: false,
      throwAnim: null, moveAnim: null, particles: [], shakeAmt: 0, popText: null, destTargets: [], ready: true
    });

    C.tryThrow = () => {
      const s = C.state;
      if (!s || s.phase !== 'playing' || s.throwing || s.moving || s.order[s.turnIdx] !== api.myId || s.throwsLeft <= 0) return;
      api.tone(360, 0.07, 'triangle', 0.14);
      api.send({ t: 'throw' });
    };

    C.tryMove = (pieceIdx, chipId) => {
      const s = C.state;
      if (!s || s.phase !== 'playing' || s.throwing || s.moving || s.order[s.turnIdx] !== api.myId || s.throwsLeft > 0) return;
      C.selChip = null;
      api.tone(540, 0.07, 'sine', 0.12);
      api.send({ t: 'move', pieceIdx, chipId });
    };

    api.listen(C.elShake, 'click', async () => {
      if (!C.shakeRegistered) {
        const ok = await api.shake(() => { if (C.shakeEnabled) C.tryThrow(); });
        if (!ok) { api.toast('이 기기에서는 흔들기를 쓸 수 없어요'); return; }
        C.shakeRegistered = true; C.shakeEnabled = true;
        api.toast('📱 폰을 흔들어 윷을 던져보세요!');
      } else { C.shakeEnabled = !C.shakeEnabled; }
      C.elShake.classList.toggle('on', C.shakeEnabled);
      C.elShake.textContent = C.shakeEnabled ? '📳 흔들기 ON' : '📳 흔들기 OFF';
      api.tone(C.shakeEnabled ? 660 : 400, 0.06);
    });

    api.listen(C.canvas, 'pointerdown', (e) => { e.preventDefault(); handleCanvasTap(api, C, e); });
    api.raf((now) => renderCanvas(api, C, now));
  }

  function selectPieceOrMove(api, C, g) {
    if (C.selChip != null) {
      const chip = C.state.pending.find((c) => c.id === C.selChip);
      if (chip && computeMove(g.pos, g.from, chip.steps)) { C.tryMove(g.pieceIdx, chip.id); return; }
    }
    C.selPiece = g.pieceIdx; C.selChip = null;
    api.tone(520, 0.05);
    renderControls(api, C);
  }

  function handleCanvasTap(api, C, e) {
    const s = C.state;
    if (!s || s.phase !== 'playing' || s.throwing || s.moving || s.order[s.turnIdx] !== api.myId || s.throwsLeft > 0 || !s.pending.length) return;
    const rect = C.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * LOGICAL;
    const y = ((e.clientY - rect.top) / rect.height) * LOGICAL;

    for (let i = 0; i < C.destTargets.length; i++) {
      const t = C.destTargets[i];
      if (Math.hypot(x - t.x, y - t.y) <= 28) { C.tryMove(t.pieceIdx, t.chipId); return; }
    }
    const groups = getSelectableGroups(s.pieces[api.myId] || []);
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (g.pos !== HOME && Math.hypot(x - stXY(g.pos).x, y - stXY(g.pos).y) <= 28) { selectPieceOrMove(api, C, g); return; }
    }
    const homeG = groups.find((g) => g.pos === HOME);
    if (homeG && Math.hypot(x - stXY(0).x, y - stXY(0).y) <= 30 && s.pending.some((c) => computeMove(HOME, 'outer', c.steps))) {
      selectPieceOrMove(api, C, homeG);
    }
  }

  function syncSelection(api, C) {
    const s = C.state;
    if (!s || s.phase !== 'playing' || s.order[s.turnIdx] !== api.myId || s.throwsLeft > 0 || !s.pending.length) {
      C.selPiece = null; C.selChip = null; return;
    }
    const movable = getSelectableGroups(s.pieces[api.myId] || []).filter((g) => s.pending.some((c) => computeMove(g.pos, g.from, c.steps)));
    if (movable.length === 1) { C.selPiece = movable[0].pieceIdx; C.selChip = null; return; }
    if (C.selPiece != null && !movable.some((g) => g.pieceIdx === C.selPiece)) C.selPiece = null;
    if (C.selChip != null && !s.pending.some((c) => c.id === C.selChip)) C.selChip = null;
  }

  function renderPlayersBar(api, C) {
    const s = C.state;
    if (!s) return;
    const curId = s.phase === 'playing' ? s.order[s.turnIdx] : null;
    C.elPlayers.innerHTML = s.order.map((id) => {
      const pl = api.player(id) || { name: '가족', avatar: '🙂' };
      const dots = (s.pieces[id] || []).map((p) => (p.pos === GOAL ? '🏁' : p.pos === HOME ? '⚪' : '🔵')).join('');
      return `<div class="yut-pcard${id === curId ? ' active' : ''}"><div class="yut-pav" style="background:${api.colorOf(id)}">${api.escape(pl.avatar)}</div><div class="yut-pinfo"><div class="yut-pname">${api.escape(pl.name)}${id === api.myId ? '(나)' : ''}</div><div class="yut-pdots">${dots}</div></div></div>`;
    }).join('');
  }

  function chipBadgesHtml(pending) {
    return pending.map((c) => `<span class="yut-chip" style="background:${(YUT_META[String(c.steps)] || { color: '#6366f1' }).color};padding:4px 9px;font-size:12px">${c.label}</span>`).join('');
  }

  function renderControls(api, C) {
    const s = C.state;
    if (!s) return;
    C.elBanner.textContent = s.banner || '';
    if (s.phase === 'countdown') { C.elCtrl.innerHTML = `<div class="yut-sub">🎲 곧 시작해요... (${s.countdown})</div>`; return; }
    if (s.phase === 'finished') {
      const list = (s.rankings || []).map((r, i) => `<li class="rank-item"><span>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}위`} ${api.escape(r.avatar)} ${api.escape(r.name)} (완주 ${r.done}/2)</span><span class="rank-val">${r.pts > 0 ? `+${r.pts}점` : ''}</span></li>`).join('');
      const hostBtn = api.isHost ? `<button type="button" class="btn btn-accent btn-lg" id="yut-restart">🎲 새 판 시작</button>` : `<div class="yut-sub">방장이 새 판을 시작하면 시작돼요</div>`;
      C.elCtrl.innerHTML = `<div class="yut-win"><div class="yut-win-title">${api.escape(s.banner)}</div><ul class="rank-list">${list}</ul>${hostBtn}</div>`;
      const btn = C.elCtrl.querySelector('#yut-restart');
      if (btn) btn.onclick = () => api.send({ t: 'start' });
      return;
    }

    const curId = s.order[s.turnIdx], curPl = api.player(curId);
    const curName = curPl ? `${curPl.avatar} ${curPl.name}` : '플레이어';
    if (curId !== api.myId) {
      const msg = s.throwing ? `${curName}님이 윷을 던지고 있어요!` : s.throwsLeft > 0 ? `${curName}님이 윷 던질 차례예요` : `${curName}님이 이동할 말을 고르고 있어요...`;
      C.elCtrl.innerHTML = `<div class="yut-sub">${api.escape(msg)}</div>${s.pending.length ? `<div class="yut-row">${chipBadgesHtml(s.pending)}</div>` : ''}`;
      return;
    }
    if (s.throwsLeft > 0) {
      const saved = s.pending.length ? `<div class="yut-row"><span class="yut-sub">모은 결과:</span>${chipBadgesHtml(s.pending)}</div>` : `<div class="yut-sub">버튼을 누르거나 폰을 흔들어 윷을 던지세요!</div>`;
      C.elCtrl.innerHTML = `<button type="button" class="yut-throw-btn" id="yut-throw" ${s.throwing || s.moving ? 'disabled' : ''}>${s.pending.length ? '🎲 한 번 더 던지기!' : '🎲 윷 던지기'}</button>${saved}`;
      const tb = C.elCtrl.querySelector('#yut-throw');
      if (tb) tb.onclick = () => C.tryThrow();
      return;
    }

    const groups = getSelectableGroups(s.pieces[api.myId] || []);
    const pieceHtml = groups.map((g, gi) => {
      const canUse = s.pending.some((c) => computeMove(g.pos, g.from, c.steps));
      const name = g.pos === HOME ? `🏠 새 말 출발${g.count > 1 ? ` (${g.count})` : ''}` : g.count > 1 ? `🤝 업은 말 ×${g.count}` : `📍 판 위 말 ${groups.length > 1 ? gi + 1 : ''}`;
      return `<button type="button" class="yut-piece-btn${C.selPiece === g.pieceIdx ? ' sel' : ''}" data-pidx="${g.pieceIdx}" ${!canUse || s.moving ? 'disabled' : ''}>${name}</button>`;
    }).join('');

    const selG = C.selPiece != null ? groups.find((g) => g.pieceIdx === C.selPiece) : null;
    const chipHtml = s.pending.map((c) => {
      const col = (YUT_META[String(c.steps)] || { color: '#6366f1' }).color;
      const legal = selG ? !!computeMove(selG.pos, selG.from, c.steps) : groups.some((g) => !!computeMove(g.pos, g.from, c.steps));
      return `<button type="button" class="yut-chip${C.selChip === c.id ? ' sel' : ''}${!legal || s.moving ? ' dim' : ''}" data-cid="${c.id}" style="background:${col}" ${!legal || s.moving ? 'disabled' : ''}>${c.label} (${c.steps > 0 ? '+' + c.steps : '-1'})</button>`;
    }).join('');

    C.elCtrl.innerHTML = `<div class="yut-sub">${selG ? '👇 적용할 결과 칩(또는 빛나는 칸)을 누르세요' : '👇 먼저 이동할 말을 판이나 아래에서 선택하세요'}</div><div class="yut-row">${pieceHtml}</div><div class="yut-row">${chipHtml}</div>`;
    C.elCtrl.querySelectorAll('.yut-piece-btn').forEach((btn) => {
      btn.onclick = () => { const g = groups.find((x) => x.pieceIdx === Number(btn.dataset.pidx)); if (g) selectPieceOrMove(api, C, g); };
    });
    C.elCtrl.querySelectorAll('.yut-chip').forEach((btn) => {
      btn.onclick = () => {
        const cid = Number(btn.dataset.cid);
        if (C.selPiece != null) C.tryMove(C.selPiece, cid);
        else { C.selChip = C.selChip === cid ? null : cid; api.tone(560, 0.05); renderControls(api, C); }
      };
    });
  }

  // ==================== CANVAS RENDERER & EFFECTS ====================
  function spawnBurst(C, x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, sp = 1.4 + Math.random() * 4.2;
      C.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1.2, life: 1, decay: 0.02 + Math.random() * 0.02, r: 2.5 + Math.random() * 3.5, color: i % 3 === 0 ? '#fde68a' : color });
    }
  }

  function showPop(C, text, color, dur) { C.popText = { text, color, start: performance.now(), dur: dur || 1050 }; }

  function drawArrowMark(ctx, p1, p2, alpha) {
    ctx.save(); ctx.translate((p1.x + p2.x) / 2, (p1.y + p2.y) / 2); ctx.rotate(Math.atan2(p2.y - p1.y, p2.x - p1.x));
    ctx.fillStyle = `rgba(251,191,36,${alpha})`; ctx.beginPath(); ctx.moveTo(5, 0); ctx.lineTo(-4, -3.5); ctx.lineTo(-4, 3.5); ctx.closePath(); ctx.fill(); ctx.restore();
  }

  function drawBoard(ctx) {
    const bg = ctx.createRadialGradient(LOGICAL / 2, LOGICAL / 2, 20, LOGICAL / 2, LOGICAL / 2, 290);
    bg.addColorStop(0, '#3b281c'); bg.addColorStop(0.65, '#291b13'); bg.addColorStop(1, '#1a110c');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, LOGICAL, LOGICAL);
    ctx.strokeStyle = 'rgba(251,191,36,0.22)'; ctx.lineWidth = 2; ctx.strokeRect(14, 14, LOGICAL - 28, LOGICAL - 28);

    const p0 = stXY(0), p5 = stXY(5), p10 = stXY(10), p15 = stXY(15);
    ctx.strokeStyle = 'rgba(245,208,138,0.34)'; ctx.lineWidth = 3;
    ctx.strokeRect(p10.x, p10.y, SPAN, SPAN);
    ctx.beginPath(); ctx.moveTo(p5.x, p5.y); ctx.lineTo(p15.x, p15.y); ctx.moveTo(p10.x, p10.y); ctx.lineTo(p0.x, p0.y); ctx.stroke();

    [[2, 3, 0.45], [7, 8, 0.45], [12, 13, 0.45], [17, 18, 0.45], [20, 21, 0.4], [25, 26, 0.4], [27, 28, 0.55]]
      .forEach(([a, b, al]) => drawArrowMark(ctx, stXY(a), stXY(b), al));

    STATIONS.forEach((s, i) => {
      const pt = stXY(i), r = s.big ? 16 : 10.5;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.fillStyle = s.big ? '#4b3222' : '#352318'; ctx.fill();
      ctx.lineWidth = s.big ? 2.6 : 1.8;
      ctx.strokeStyle = i === 0 ? '#fbbf24' : s.big ? '#f5c26b' : 'rgba(245,208,138,0.58)'; ctx.stroke();
      if (s.big) { ctx.beginPath(); ctx.arc(pt.x, pt.y, r - 5, 0, Math.PI * 2); ctx.strokeStyle = 'rgba(251,191,36,0.32)'; ctx.lineWidth = 1.2; ctx.stroke(); }
      if (s.label) {
        ctx.fillStyle = i === 0 ? '#fde68a' : 'rgba(253,230,138,0.72)';
        ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(s.label, pt.x, pt.y + (i === 0 ? 25 : 0));
      }
    });
  }

  function drawHighlights(api, C, ctx, now) {
    C.destTargets = [];
    const s = C.state;
    if (!s || s.phase !== 'playing' || s.throwing || s.moving || s.order[s.turnIdx] !== api.myId || s.throwsLeft > 0 || !s.pending.length) return;
    const groups = getSelectableGroups(s.pieces[api.myId] || []), pulse = 0.5 + 0.5 * Math.sin(now / 170);

    groups.forEach((g) => {
      if (g.pos === HOME || !s.pending.some((c) => computeMove(g.pos, g.from, c.steps))) return;
      const pt = stXY(g.pos), isSel = C.selPiece === g.pieceIdx;
      ctx.save(); ctx.beginPath(); ctx.arc(pt.x, pt.y, (isSel ? 23 : 20) + pulse * 3, 0, Math.PI * 2);
      ctx.strokeStyle = isSel ? '#fde047' : 'rgba(253,224,71,0.65)'; ctx.lineWidth = isSel ? 3.5 : 2; ctx.stroke(); ctx.restore();
    });

    const previews = [];
    if (C.selPiece != null) {
      const g = groups.find((x) => x.pieceIdx === C.selPiece), seenDest = {};
      if (g) s.pending.forEach((c) => { const mv = computeMove(g.pos, g.from, c.steps); if (mv && !seenDest[mv.dest]) { seenDest[mv.dest] = true; previews.push({ g, chip: c, mv }); } });
    } else if (C.selChip != null) {
      const chip = s.pending.find((c) => c.id === C.selChip);
      if (chip) groups.forEach((g) => { const mv = computeMove(g.pos, g.from, chip.steps); if (mv) previews.push({ g, chip, mv }); });
    }

    const hasZero = previews.some((p) => p.mv.dest === 0);
    previews.forEach(({ g, chip, mv }) => {
      const col = (YUT_META[String(chip.steps)] || { color: '#38bdf8' }).color;
      ctx.save(); ctx.beginPath(); const sp = stXY(g.pos); ctx.moveTo(sp.x, sp.y);
      mv.path.forEach((st) => { const pt = stXY(st); ctx.lineTo(pt.x, pt.y); });
      ctx.setLineDash([5, 4]); ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.globalAlpha = 0.85; ctx.stroke(); ctx.restore();

      const dPt = mv.dest === GOAL ? stXY(0) : stXY(mv.dest);
      C.destTargets.push({ x: dPt.x, y: dPt.y, pieceIdx: g.pieceIdx, chipId: chip.id });

      ctx.save(); ctx.beginPath(); ctx.arc(dPt.x, dPt.y, 18 + pulse * 4, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.globalAlpha = 0.34; ctx.fill();
      ctx.globalAlpha = 1; ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();

      const tag = mv.dest === GOAL ? `${chip.label}·완주!` : chip.label;
      ctx.font = 'bold 11px sans-serif';
      const tw = ctx.measureText(tag).width + 10;
      const tx = api.clamp(dPt.x, tw / 2 + 6, LOGICAL - tw / 2 - 6);
      const ty = Math.max(16, dPt.y - (mv.dest === GOAL && hasZero ? 44 : 24));
      ctx.fillStyle = col; roundRectPath(ctx, tx - tw / 2, ty - 9, tw, 18, 9); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(tag, tx, ty);
      ctx.restore();
    });
  }

  function drawToken(ctx, x, y, avatar, color, count, scale) {
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 7; ctx.shadowOffsetY = 3;
    ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    ctx.lineWidth = 2.6; ctx.strokeStyle = '#fff'; ctx.stroke();
    ctx.shadowColor = 'transparent'; ctx.font = '18px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(avatar, 0, 1);
    if (count > 1) {
      ctx.beginPath(); ctx.arc(13, -12, 9, 0, Math.PI * 2); ctx.fillStyle = '#fbbf24'; ctx.fill();
      ctx.lineWidth = 1.6; ctx.strokeStyle = '#1e293b'; ctx.stroke();
      ctx.fillStyle = '#0f172a'; ctx.font = 'bold 10px sans-serif'; ctx.fillText(`×${count}`, 13, -11.5);
    }
    ctx.restore();
  }

  function drawPieces(api, C, ctx, now) {
    const s = C.state;
    if (!s || !s.pieces) return;
    let anim = C.moveAnim;
    if (anim && now - anim.start >= anim.dur) { C.moveAnim = null; anim = null; }

    s.order.forEach((id) => {
      const pl = api.player(id) || { avatar: '🙂' }, col = api.colorOf(id), counts = {};
      (s.pieces[id] || []).forEach((p) => { if (p.pos >= 0 && p.pos <= 28) counts[p.pos] = (counts[p.pos] || 0) + 1; });
      Object.keys(counts).forEach((k) => {
        const pos = Number(k);
        let cnt = counts[pos];
        if (anim && anim.playerId === id && pos === anim.dest) { cnt -= anim.count; if (cnt <= 0) return; }
        const pt = stXY(pos);
        drawToken(ctx, pt.x, pt.y, pl.avatar, col, cnt, 1);
      });
    });

    if (anim) {
      const t = api.clamp((now - anim.start) / anim.dur, 0, 1);
      const pts = anim.pts, segs = Math.max(1, pts.length - 1), f = t * segs, idx = Math.min(segs - 1, Math.floor(f)), lt = f - idx;
      const a = pts[idx], b = pts[idx + 1] || a, pl = api.player(anim.playerId) || { avatar: '🙂' };
      drawToken(ctx, a.x + (b.x - a.x) * lt, a.y + (b.y - a.y) * lt - Math.sin(lt * Math.PI) * 16, pl.avatar, api.colorOf(anim.playerId), anim.count, 1.12);
    }
  }

  function drawSingleStick(ctx, x, y, rot, flipCos, isFlat, isMarked) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(Math.max(0.18, Math.abs(flipCos)), 1);
    const w = 26, h = 112;
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 6;
    roundRectPath(ctx, -w / 2, -h / 2, w, h, 10);
    if (flipCos >= 0 ? isFlat : !isFlat) {
      ctx.fillStyle = '#fef3c7'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#d97706'; ctx.stroke();
      ctx.shadowColor = 'transparent';
      if (isMarked) {
        ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 3.2;
        ctx.beginPath(); ctx.moveTo(-7, -14); ctx.lineTo(7, 0); ctx.moveTo(7, -14); ctx.lineTo(-7, 0); ctx.stroke();
        ctx.fillStyle = '#dc2626'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('빽', 0, 22);
      } else {
        ctx.fillStyle = 'rgba(180,83,9,0.38)';
        ctx.fillRect(-5, -34, 10, 4); ctx.fillRect(-5, 0, 10, 4); ctx.fillRect(-5, 30, 10, 4);
      }
    } else {
      const gr = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
      gr.addColorStop(0, '#78350f'); gr.addColorStop(0.5, '#b45309'); gr.addColorStop(1, '#713f12');
      ctx.fillStyle = gr; ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = '#451a03'; ctx.stroke();
      ctx.shadowColor = 'transparent'; ctx.strokeStyle = 'rgba(254,243,199,0.25)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-6, -24); ctx.lineTo(6, -16); ctx.moveTo(-6, 16); ctx.lineTo(6, 24); ctx.stroke();
    }
    ctx.restore();
  }

  function drawStickAnim(C, ctx, now) {
    const a = C.throwAnim;
    if (!a) return;
    const el = now - a.start;
    if (el > 1450) { C.throwAnim = null; return; }
    const t = Math.min(1, el / 820);
    ctx.save();
    ctx.globalAlpha = el > 1180 ? 1 - (el - 1180) / 270 : 1;
    ctx.fillStyle = 'rgba(15,23,42,0.58)'; ctx.fillRect(0, 0, LOGICAL, LOGICAL);
    for (let i = 0; i < 4; i++) {
      const sd = a.seeds[i];
      const arc = t < 1 ? Math.sin(t * Math.PI) * (95 + sd.h) : 0;
      const bounce = t >= 1 ? Math.abs(Math.sin(Math.min(1, (el - 820) / 220) * Math.PI)) * 10 : 0;
      drawSingleStick(ctx, 112 + i * 66 + (1 - t) * sd.dx + sd.endDx * t, 218 - arc - bounce + sd.endDy * t,
        (1 - t) * sd.spin + sd.endRot * t, t < 1 ? Math.cos(t * Math.PI * sd.flips) : 1, a.sticks[i], i === 0);
    }
    if (el >= 780) {
      const col = (YUT_META[String(a.steps)] || { color: '#fbbf24' }).color;
      const sc = 0.6 + 0.4 * Math.min(1, (el - 780) / 140);
      ctx.save(); ctx.translate(LOGICAL / 2, 332); ctx.scale(sc, sc);
      ctx.font = '900 36px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 6; ctx.strokeStyle = '#0f172a';
      const txt = a.extra ? `${a.label}! 한 번 더!` : `${a.label}!`;
      ctx.strokeText(txt, 0, 0); ctx.fillStyle = col; ctx.fillText(txt, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  function renderCanvas(api, C, now) {
    if (!C.ready) return;
    const ctx = C.ctx;
    ctx.save(); ctx.scale(C.dpr, C.dpr);
    if (C.shakeAmt > 0.3) { ctx.translate((Math.random() - 0.5) * C.shakeAmt, (Math.random() - 0.5) * C.shakeAmt); C.shakeAmt *= 0.86; }
    else C.shakeAmt = 0;

    drawBoard(ctx);
    drawHighlights(api, C, ctx, now);
    drawPieces(api, C, ctx, now);
    drawStickAnim(C, ctx, now);

    for (let i = C.particles.length - 1; i >= 0; i--) {
      const p = C.particles[i];
      p.x += p.vx; p.y += p.vy; p.vy += 0.12; p.life -= p.decay;
      if (p.life <= 0) C.particles.splice(i, 1);
      else { ctx.save(); ctx.globalAlpha = p.life; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
    }

    if (C.state && C.state.phase === 'countdown' && C.state.countdown > 0) {
      ctx.save(); ctx.fillStyle = 'rgba(15,23,42,0.58)'; ctx.fillRect(0, 0, LOGICAL, LOGICAL);
      ctx.font = '900 72px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fde68a'; ctx.fillText(String(C.state.countdown), LOGICAL / 2, LOGICAL / 2); ctx.restore();
    }

    if (C.popText) {
      const el = now - C.popText.start;
      if (el > C.popText.dur) C.popText = null;
      else {
        const p = el / C.popText.dur;
        ctx.save(); ctx.globalAlpha = p < 0.7 ? 1 : (1 - p) / 0.3;
        ctx.font = '900 24px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 5; ctx.strokeStyle = '#0f172a'; ctx.strokeText(C.popText.text, LOGICAL / 2, 195 - p * 34);
        ctx.fillStyle = C.popText.color; ctx.fillText(C.popText.text, LOGICAL / 2, 195 - p * 34); ctx.restore();
      }
    }
    ctx.restore();
  }

  // ==================== REGISTRATION ====================
  window.registerGame({
    id: 'yut', title: '윷놀이', emoji: '🎲', desc: '전통 윷놀이 (2인+)', minPlayers: 2,

    hostStart(api, H) { hostStartRound(api, H); },

    hostInput(api, H, senderId, data) {
      if (!data || !data.t) return;
      if (data.t === 'start') { if (senderId === api.myId && H.phase === 'finished') hostStartRound(api, H); }
      else if (data.t === 'throw') hostHandleThrow(api, H, senderId);
      else if (data.t === 'move') hostHandleMove(api, H, senderId, data.pieceIdx, data.chipId);
    },

    hostPlayerJoined(api, H, playerId) { if (H.phase) api.sendTo(playerId, makeSnapshot(H)); },

    hostPlayerLeft(api, H, playerId) {
      if (!H.order) return;
      const idx = H.order.indexOf(playerId);
      if (idx < 0) return;
      H.order.splice(idx, 1); delete H.pieces[playerId];
      if (H.phase !== 'playing') { hostBroadcast(api, H); return; }
      if (H.order.length < 2) { if (H.order.length === 1) hostFinishGame(api, H, H.order[0]); return; }
      if (idx < H.turnIdx) H.turnIdx -= 1;
      else if (idx === H.turnIdx) {
        H.turnIdx = H.turnIdx % H.order.length; H.turnToken = (H.turnToken || 0) + 1;
        H.throwsLeft = 1; H.pending = []; H.throwing = false; H.moving = false;
      }
      hostBroadcast(api, H);
    },

    clientEnter(api, C) { buildClientUI(api, C); },

    clientMessage(api, C, data) {
      if (!C.ready || !data || data.t !== 'state') return;
      const prevCd = C.state ? C.state.countdown : 0;
      C.state = data;

      if (data.phase === 'countdown' && data.countdown && data.countdown !== prevCd) {
        api.tone(440 + (3 - data.countdown) * 90, 0.09, 'triangle', 0.12);
      }
      if (data.ev === 'start') {
        api.tone(784, 0.16, 'triangle', 0.15); showPop(C, '🎲 시작!', '#fde68a', 900);
      } else if (data.ev === 'throw' && data.throwData) {
        const td = data.throwData;
        C.throwAnim = {
          start: performance.now(), sticks: td.sticks, steps: td.steps, label: td.label, extra: td.extra,
          seeds: [0, 1, 2, 3].map(() => ({
            dx: (Math.random() - 0.5) * 40, h: Math.random() * 45, spin: (Math.random() - 0.5) * 7,
            flips: 4 + Math.floor(Math.random() * 4), endDx: (Math.random() - 0.5) * 14,
            endDy: (Math.random() - 0.5) * 18, endRot: (Math.random() - 0.5) * 0.28
          }))
        };
        api.tone(240, 0.05, 'triangle', 0.12);
        api.timeout(() => api.tone(310, 0.05, 'triangle', 0.11), 220);
        api.timeout(() => api.tone(270, 0.06, 'triangle', 0.12), 520);
        api.timeout(() => api.tone(190, 0.08, 'triangle', 0.14), 760);
      } else if (data.ev === 'landed') {
        if (data.extra) { api.fanfare(); C.shakeAmt = 9; spawnBurst(C, LOGICAL / 2, LOGICAL / 2, '#f97316', 26); }
        else if (data.steps === -1) { api.buzzer(); C.shakeAmt = 6; }
        else api.tone(580, 0.1, 'sine', 0.13);
      } else if (data.ev === 'skip') {
        api.buzzer(); showPop(C, '빽도 건너뛰기 😅', '#f472b6', 1100);
      } else if (data.ev === 'move' && data.moveData) {
        const md = data.moveData;
        C.moveAnim = {
          playerId: md.playerId, dest: md.dest, count: md.count,
          pts: [stXY(md.startPos)].concat(md.path.map((p) => stXY(p))),
          start: performance.now(), dur: Math.max(260, md.path.length * 115)
        };
        const endPt = md.dest === GOAL ? stXY(0) : stXY(md.dest);
        if (md.captured) {
          api.fanfare(); C.shakeAmt = 11; spawnBurst(C, endPt.x, endPt.y, '#ef4444', 30);
          showPop(C, '💥 잡았다! 한 번 더!', '#fca5a5', 1200);
        } else if (md.goaled) {
          api.fanfare(); spawnBurst(C, endPt.x, endPt.y, '#fde047', 28); showPop(C, '🎉 완주!', '#fde68a', 1100);
        } else if (md.stacked) {
          api.tone(660, 0.12, 'triangle', 0.14); api.timeout(() => api.tone(880, 0.15, 'triangle', 0.14), 90);
          spawnBurst(C, endPt.x, endPt.y, '#34d399', 18); showPop(C, '🤝 업기!', '#6ee7b7', 1000);
        } else api.tone(480, 0.08, 'sine', 0.11);
      } else if (data.ev === 'finish') {
        api.fanfare();
        spawnBurst(C, LOGICAL * 0.3, LOGICAL * 0.35, '#fbbf24', 28);
        spawnBurst(C, LOGICAL * 0.7, LOGICAL * 0.35, '#ec4899', 28);
      }

      syncSelection(api, C);
      renderPlayersBar(api, C);
      renderControls(api, C);
    }
  });
})();
