(() => {
  'use strict';

  const COLS = 10;
  const ROWS = 20;
  const EMPTY_STR = '.'.repeat(COLS * ROWS);
  const CHARS = '.12345678';
  const CELL = 20; // logical px per cell on 200x400 main canvas
  const LOCK_DELAY = 500;
  const MAX_LOCK_RESETS = 12;
  const DAS_MS = 145;
  const ARR_MS = 45;
  const SOFT_MS = 42;

  // 1:I, 2:O, 3:T, 4:S, 5:Z, 6:J, 7:L, 8:Garbage
  const COLORS = [
    null,
    '#06b6d4', // 1 I cyan
    '#facc15', // 2 O yellow
    '#a855f7', // 3 T purple
    '#22c55e', // 4 S green
    '#ef4444', // 5 Z red
    '#3b82f6', // 6 J blue
    '#f97316', // 7 L orange
    '#64748b'  // 8 Garbage gray
  ];

  // 4 SRS rotation states per piece type (1..7)
  const SHAPES = {
    1: [
      [[0, 1], [1, 1], [2, 1], [3, 1]],
      [[2, 0], [2, 1], [2, 2], [2, 3]],
      [[0, 2], [1, 2], [2, 2], [3, 2]],
      [[1, 0], [1, 1], [1, 2], [1, 3]]
    ],
    2: [
      [[1, 0], [2, 0], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [2, 1]]
    ],
    3: [
      [[1, 0], [0, 1], [1, 1], [2, 1]],
      [[1, 0], [1, 1], [2, 1], [1, 2]],
      [[0, 1], [1, 1], [2, 1], [1, 2]],
      [[1, 0], [0, 1], [1, 1], [1, 2]]
    ],
    4: [
      [[1, 0], [2, 0], [0, 1], [1, 1]],
      [[1, 0], [1, 1], [2, 1], [2, 2]],
      [[1, 1], [2, 1], [0, 2], [1, 2]],
      [[0, 0], [0, 1], [1, 1], [1, 2]]
    ],
    5: [
      [[0, 0], [1, 0], [1, 1], [2, 1]],
      [[2, 0], [1, 1], [2, 1], [1, 2]],
      [[0, 1], [1, 1], [1, 2], [2, 2]],
      [[1, 0], [0, 1], [1, 1], [0, 2]]
    ],
    6: [
      [[0, 0], [0, 1], [1, 1], [2, 1]],
      [[1, 0], [2, 0], [1, 1], [1, 2]],
      [[0, 1], [1, 1], [2, 1], [2, 2]],
      [[1, 0], [1, 1], [0, 2], [1, 2]]
    ],
    7: [
      [[2, 0], [0, 1], [1, 1], [2, 1]],
      [[1, 0], [1, 1], [1, 2], [2, 2]],
      [[0, 1], [1, 1], [2, 1], [0, 2]],
      [[0, 0], [1, 0], [1, 1], [1, 2]]
    ]
  };

  // SRS clockwise wall-kick offsets (screen coords: +y down)
  const KICK_JLSTZ_CW = [
    [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]], // 0->1
    [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],   // 1->2
    [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],    // 2->3
    [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]] // 3->0
  ];
  const KICK_I_CW = [
    [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],  // 0->1
    [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],  // 1->2
    [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],  // 2->3
    [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]]   // 3->0
  ];

  function getKicks(type, fromRot, dir) {
    if (type === 2) return [[0, 0]];
    const table = type === 1 ? KICK_I_CW : KICK_JLSTZ_CW;
    if (dir === 1) return table[fromRot];
    const toRot = (fromRot + 3) & 3;
    return table[toRot].map(([dx, dy]) => [-dx, -dy]);
  }

  function shuffleBag() {
    const a = [1, 2, 3, 4, 5, 6, 7];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function gravityMs(level) {
    return Math.max(85, Math.round(840 * Math.pow(0.84, level - 1)));
  }

  // ==================== HOST LOGIC ====================
  function hostStartCountdown(api, H) {
    H.roundGen = (H.roundGen || 0) + 1;
    const gen = H.roundGen;
    const ps = api.players;
    H.phase = 'countdown';
    H.participants = ps.map((p) => p.id);
    H.solo = H.participants.length <= 1;
    H.alive = {};
    H.boards = {};
    H.scores = {};
    H.lines = {};
    H.deathOrder = [];
    H.lastRanking = null;
    H.participants.forEach((id) => {
      H.alive[id] = true;
      H.boards[id] = EMPTY_STR;
      H.scores[id] = 0;
      H.lines[id] = 0;
    });

    api.broadcast({
      t: 'countdown',
      n: 3,
      participants: H.participants,
      solo: H.solo
    });
    api.timeout(() => {
      if (H.roundGen !== gen || H.phase !== 'countdown') return;
      api.broadcast({ t: 'countdown', n: 2 });
    }, 800);
    api.timeout(() => {
      if (H.roundGen !== gen || H.phase !== 'countdown') return;
      api.broadcast({ t: 'countdown', n: 1 });
    }, 1600);
    api.timeout(() => {
      if (H.roundGen !== gen || H.phase !== 'countdown') return;
      H.phase = 'play';
      api.broadcast({ t: 'go', participants: H.participants, solo: H.solo });
    }, 2400);
  }

  function hostCheckOver(api, H) {
    if (H.phase !== 'play') return;
    const aliveIds = H.participants.filter((id) => H.alive[id]);
    if (H.solo ? aliveIds.length > 0 : aliveIds.length > 1) return;

    H.phase = 'over';
    const seen = {};
    const order = [];
    aliveIds.concat(H.deathOrder.slice().reverse()).forEach((id) => {
      if (!seen[id]) { seen[id] = true; order.push(id); }
    });

    const ranking = order.map((id, idx) => {
      const p = api.player(id);
      const pts = H.solo ? 0 : (idx === 0 ? 3 : idx === 1 ? 2 : idx === 2 ? 1 : 0);
      if (pts > 0) api.addScore(id, pts);
      return {
        id,
        name: p ? p.name : '플레이어',
        avatar: p ? p.avatar : '🙂',
        rank: idx + 1,
        pts,
        score: H.scores[id] || 0,
        lines: H.lines[id] || 0,
        alive: !!H.alive[id]
      };
    });

    if (!H.solo) api.syncScores();
    H.lastRanking = ranking;
    api.broadcast({ t: 'over', solo: H.solo, ranking });
  }

  // ==================== CLIENT SIMULATION ====================
  function createBoard() {
    return new Uint8Array(COLS * ROWS);
  }

  function collides(board, type, rot, px, py) {
    const cells = SHAPES[type][rot];
    for (let i = 0; i < 4; i++) {
      const x = px + cells[i][0];
      const y = py + cells[i][1];
      if (x < 0 || x >= COLS || y >= ROWS) return true;
      if (y >= 0 && board[y * COLS + x] !== 0) return true;
    }
    return false;
  }

  function encodeBoard(board, piece) {
    const out = new Array(COLS * ROWS);
    for (let i = 0; i < COLS * ROWS; i++) out[i] = CHARS[board[i]] || '.';
    if (piece) {
      const ch = CHARS[piece.type] || '1';
      const cells = SHAPES[piece.type][piece.rot];
      for (let i = 0; i < 4; i++) {
        const x = piece.x + cells[i][0];
        const y = piece.y + cells[i][1];
        if (x >= 0 && x < COLS && y >= 0 && y < ROWS) {
          out[y * COLS + x] = ch;
        }
      }
    }
    return out.join('');
  }

  function ensureBag(C) {
    while (C.bag.length < 7) {
      const next = shuffleBag();
      for (let i = 0; i < next.length; i++) C.bag.push(next[i]);
    }
  }

  function spawnPiece(api, C) {
    ensureBag(C);
    const type = C.bag.shift();
    const piece = { type, rot: 0, x: 3, y: type === 1 ? -1 : 0 };
    C.dropAcc = 0;
    C.lockAcc = 0;
    C.lockResets = 0;
    C.onGround = false;
    if (collides(C.board, piece.type, piece.rot, piece.x, piece.y)) {
      C.piece = piece;
      triggerDeath(api, C);
      return false;
    }
    C.piece = piece;
    drawNextPreview(C);
    return true;
  }

  function triggerDeath(api, C) {
    if (C.dead) return;
    C.dead = true;
    C.held.left = false;
    C.held.right = false;
    C.held.down = false;
    C.dasDir = 0;
    api.buzzer();
    if (C.solo && C.score > C.bestSolo) C.bestSolo = C.score;
    updateHud(C);
    if (!C.solo) {
      showOverlay(C, `
        <div class="tetris-ov-emoji">💀</div>
        <div class="tetris-ov-title">탈락!</div>
        <div class="tetris-ov-sub">다른 가족 경기를 관전 중...</div>
      `);
    }
    api.send({
      t: 'dead',
      b: encodeBoard(C.board, C.piece),
      sc: C.score,
      ln: C.lines
    });
  }

  function addGarbageRows(C, count) {
    let topped = false;
    const n = Math.min(ROWS, count);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < COLS; c++) {
        if (C.board[r * COLS + c] !== 0) topped = true;
      }
    }
    for (let r = 0; r < ROWS - n; r++) {
      for (let c = 0; c < COLS; c++) {
        C.board[r * COLS + c] = C.board[(r + n) * COLS + c];
      }
    }
    let hole = Math.floor(Math.random() * COLS);
    for (let r = ROWS - n; r < ROWS; r++) {
      if ((r - (ROWS - n)) > 0 && (r - (ROWS - n)) % 4 === 0) {
        hole = Math.floor(Math.random() * COLS);
      }
      for (let c = 0; c < COLS; c++) {
        C.board[r * COLS + c] = c === hole ? 0 : 8;
      }
    }
    C.shake = Math.max(C.shake, 7);
    C.bumpY = -4;
    return topped;
  }

  function addCallout(C, text, color) {
    C.callouts.push({ text, color, y: 170, life: 1.0 });
  }

  function spawnRowParticles(C, rowIdx, color) {
    for (let c = 0; c < COLS; c++) {
      const px = c * CELL + CELL / 2;
      const py = rowIdx * CELL + CELL / 2;
      for (let k = 0; k < 2; k++) {
        C.particles.push({
          x: px,
          y: py,
          vx: (Math.random() - 0.5) * 150,
          vy: -40 - Math.random() * 110,
          size: 3 + Math.random() * 4,
          color: color || '#fde68a',
          life: 1.0
        });
      }
    }
  }

  function lockPiece(api, C) {
    const p = C.piece;
    if (!p) return;
    const cells = SHAPES[p.type][p.rot];
    let aboveTop = false;
    for (let i = 0; i < 4; i++) {
      const x = p.x + cells[i][0];
      const y = p.y + cells[i][1];
      if (y < 0) {
        aboveTop = true;
      } else if (x >= 0 && x < COLS && y < ROWS) {
        C.board[y * COLS + x] = p.type;
      }
    }
    C.piece = null;
    if (aboveTop) {
      triggerDeath(api, C);
      return;
    }

    // Detect full lines
    const full = [];
    for (let r = 0; r < ROWS; r++) {
      let ok = true;
      for (let c = 0; c < COLS; c++) {
        if (C.board[r * COLS + c] === 0) { ok = false; break; }
      }
      if (ok) full.push(r);
    }

    if (full.length > 0) {
      const n = full.length;
      full.forEach((r) => {
        C.flashRows.push({ r, life: 1.0 });
        spawnRowParticles(C, r, n >= 4 ? '#38bdf8' : '#fde047');
      });
      // Remove full rows top-down
      const nextBoard = createBoard();
      let dst = ROWS - 1;
      for (let r = ROWS - 1; r >= 0; r--) {
        if (full.indexOf(r) !== -1) continue;
        for (let c = 0; c < COLS; c++) {
          nextBoard[dst * COLS + c] = C.board[r * COLS + c];
        }
        dst--;
      }
      C.board = nextBoard;
      C.lines += n;
      const basePts = [0, 100, 300, 500, 800][n] || 800;
      C.score += basePts * C.level;
      if (C.solo && C.score > C.bestSolo) C.bestSolo = C.score;

      const tones = [523, 659, 784, 1046];
      api.tone(tones[Math.min(3, n - 1)], 0.14, 'triangle', 0.14);
      if (n >= 4) {
        api.timeout(() => api.tone(1318, 0.18, 'triangle', 0.14), 85);
        C.shake = Math.max(C.shake, 6);
      }

      const atk = n === 2 ? 1 : n === 3 ? 2 : n >= 4 ? 4 : 0;
      if (atk > 0) {
        const label = n === 2 ? 'DOUBLE!' : n === 3 ? 'TRIPLE!' : 'TETRIS!!';
        addCallout(C, C.solo ? label : `${label} +${atk}줄 공격`, n >= 4 ? '#38bdf8' : '#fde047');
        if (!C.solo) {
          C.sentLines += atk;
          api.send({ t: 'attack', n: atk });
        }
      } else {
        addCallout(C, 'CLEAR!', '#a5b4fc');
      }
    } else {
      api.tone(175, 0.04, 'sine', 0.08);
    }

    // Apply any pending garbage after lock
    if (C.pendingGarbage > 0) {
      const g = C.pendingGarbage;
      C.pendingGarbage = 0;
      const topped = addGarbageRows(C, g);
      api.tone(130, 0.11, 'sawtooth', 0.1);
      if (topped) {
        triggerDeath(api, C);
        return;
      }
    }

    updateLevel(C);
    updateHud(C);
    spawnPiece(api, C);
  }

  function updateLevel(C) {
    const timeLv = 1 + Math.floor(C.elapsedSec / 22);
    const lineLv = 1 + Math.floor(C.lines / 10);
    C.level = Math.min(15, Math.max(timeLv, lineLv));
  }

  function moveHoriz(api, C, dx) {
    if (!C.piece || C.dead || C.phase !== 'play') return false;
    if (!collides(C.board, C.piece.type, C.piece.rot, C.piece.x + dx, C.piece.y)) {
      C.piece.x += dx;
      if (C.onGround && C.lockResets < MAX_LOCK_RESETS) {
        C.lockAcc = 0;
        C.lockResets++;
      }
      api.tone(280, 0.025, 'sine', 0.05);
      return true;
    }
    return false;
  }

  function rotatePiece(api, C, dir) {
    if (!C.piece || C.dead || C.phase !== 'play') return false;
    const p = C.piece;
    const nextRot = (p.rot + (dir === 1 ? 1 : 3)) & 3;
    const kicks = getKicks(p.type, p.rot, dir);
    for (let i = 0; i < kicks.length; i++) {
      const nx = p.x + kicks[i][0];
      const ny = p.y + kicks[i][1];
      if (!collides(C.board, p.type, nextRot, nx, ny)) {
        p.x = nx;
        p.y = ny;
        p.rot = nextRot;
        if (C.onGround && C.lockResets < MAX_LOCK_RESETS) {
          C.lockAcc = 0;
          C.lockResets++;
        }
        api.tone(460, 0.045, 'triangle', 0.08);
        return true;
      }
    }
    return false;
  }

  function stepDown(api, C, isSoft) {
    if (!C.piece || C.dead || C.phase !== 'play') return false;
    if (!collides(C.board, C.piece.type, C.piece.rot, C.piece.x, C.piece.y + 1)) {
      C.piece.y += 1;
      C.onGround = false;
      C.lockAcc = 0;
      if (isSoft) {
        C.score += 1;
        C.dropAcc = 0;
        if (C.solo && C.score > C.bestSolo) C.bestSolo = C.score;
        updateHud(C);
      }
      return true;
    }
    C.onGround = true;
    return false;
  }

  function getGhostY(C) {
    if (!C.piece) return 0;
    let gy = C.piece.y;
    while (!collides(C.board, C.piece.type, C.piece.rot, C.piece.x, gy + 1)) gy++;
    return gy;
  }

  function hardDrop(api, C) {
    if (!C.piece || C.dead || C.phase !== 'play') return;
    const startY = C.piece.y;
    const gy = getGhostY(C);
    const dist = Math.max(0, gy - startY);
    if (dist > 0) {
      const cells = SHAPES[C.piece.type][C.piece.rot];
      let minX = 10, maxX = 0;
      for (let i = 0; i < 4; i++) {
        const cx = C.piece.x + cells[i][0];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
      }
      C.trails.push({
        x: minX * CELL,
        y: Math.max(0, startY) * CELL,
        w: (maxX - minX + 1) * CELL,
        h: Math.max(CELL, (gy - Math.max(0, startY) + 1) * CELL),
        color: COLORS[C.piece.type],
        life: 1.0
      });
    }
    C.piece.y = gy;
    C.score += dist * 2;
    if (C.solo && C.score > C.bestSolo) C.bestSolo = C.score;
    C.bumpY = 4;
    api.tone(145, 0.075, 'triangle', 0.12);
    lockPiece(api, C);
  }

  // ==================== RENDERING ====================
  function setupHiDpi(cv, w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function drawCell(ctx, x, y, size, color, alpha) {
    ctx.save();
    if (alpha != null) ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
    // Top-left bevel highlight
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(x + 1, y + 1, size - 2, 3);
    ctx.fillRect(x + 1, y + 1, 3, size - 2);
    // Bottom-right shadow
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillRect(x + 1, y + size - 4, size - 2, 3);
    ctx.fillRect(x + size - 4, y + 1, 3, size - 2);
    ctx.restore();
  }

  function drawNextPreview(C) {
    const ctx = C.nextCtx;
    if (!ctx) return;
    const W = 76, H = 56;
    ctx.clearRect(0, 0, W, H);
    if (!C.bag || C.bag.length === 0) return;
    const type = C.bag[0];
    const cells = SHAPES[type][0];
    let minX = 4, maxX = 0, minY = 4, maxY = 0;
    for (let i = 0; i < 4; i++) {
      if (cells[i][0] < minX) minX = cells[i][0];
      if (cells[i][0] > maxX) maxX = cells[i][0];
      if (cells[i][1] < minY) minY = cells[i][1];
      if (cells[i][1] > maxY) maxY = cells[i][1];
    }
    const sz = 15;
    const pw = (maxX - minX + 1) * sz;
    const ph = (maxY - minY + 1) * sz;
    const ox = Math.floor((W - pw) / 2) - minX * sz;
    const oy = Math.floor((H - ph) / 2) - minY * sz;
    for (let i = 0; i < 4; i++) {
      drawCell(ctx, ox + cells[i][0] * sz, oy + cells[i][1] * sz, sz, COLORS[type]);
    }
  }

  function renderMainBoard(C) {
    const ctx = C.ctx;
    if (!ctx) return;
    const W = COLS * CELL;
    const H = ROWS * CELL;
    ctx.save();
    ctx.fillStyle = '#090f1d';
    ctx.fillRect(0, 0, W, H);

    // Subtle shake + hard-drop bump
    const sx = C.shake > 0.2 ? (Math.random() - 0.5) * C.shake : 0;
    const sy = (C.shake > 0.2 ? (Math.random() - 0.5) * C.shake : 0) + C.bumpY;
    ctx.translate(sx, sy);

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(148,163,184,0.08)';
    ctx.lineWidth = 1;
    for (let c = 1; c < COLS; c++) {
      ctx.beginPath(); ctx.moveTo(c * CELL, 0); ctx.lineTo(c * CELL, H); ctx.stroke();
    }
    for (let r = 1; r < ROWS; r++) {
      ctx.beginPath(); ctx.moveTo(0, r * CELL); ctx.lineTo(W, r * CELL); ctx.stroke();
    }

    // Hard drop trails
    for (let i = 0; i < C.trails.length; i++) {
      const tr = C.trails[i];
      const grad = ctx.createLinearGradient(0, tr.y, 0, tr.y + tr.h);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(1, tr.color);
      ctx.save();
      ctx.globalAlpha = tr.life * 0.26;
      ctx.fillStyle = grad;
      ctx.fillRect(tr.x, tr.y, tr.w, tr.h);
      ctx.restore();
    }

    // Locked cells
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const v = C.board[r * COLS + c];
        if (v !== 0) {
          drawCell(ctx, c * CELL, r * CELL, CELL, COLORS[v] || '#64748b');
        }
      }
    }

    // Ghost & active piece
    if (C.piece && !C.dead) {
      const p = C.piece;
      const cells = SHAPES[p.type][p.rot];
      const gy = getGhostY(C);
      for (let i = 0; i < 4; i++) {
        const gx = p.x + cells[i][0];
        const y = gy + cells[i][1];
        if (y >= 0) {
          ctx.save();
          ctx.fillStyle = COLORS[p.type];
          ctx.globalAlpha = 0.2;
          ctx.fillRect(gx * CELL + 2, y * CELL + 2, CELL - 4, CELL - 4);
          ctx.globalAlpha = 0.55;
          ctx.strokeStyle = COLORS[p.type];
          ctx.lineWidth = 1.5;
          ctx.strokeRect(gx * CELL + 2, y * CELL + 2, CELL - 4, CELL - 4);
          ctx.restore();
        }
      }
      const lockPulse = C.onGround ? 0.72 + 0.28 * Math.sin(C.lockAcc * 0.03) : 1;
      for (let i = 0; i < 4; i++) {
        const ax = p.x + cells[i][0];
        const ay = p.y + cells[i][1];
        if (ay >= 0) {
          drawCell(ctx, ax * CELL, ay * CELL, CELL, COLORS[p.type], lockPulse);
        }
      }
    }

    // Line-clear flash rows
    for (let i = 0; i < C.flashRows.length; i++) {
      const fr = C.flashRows[i];
      ctx.save();
      ctx.globalAlpha = fr.life * 0.75;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, fr.r * CELL, W, CELL);
      ctx.restore();
    }

    // Particles
    for (let i = 0; i < C.particles.length; i++) {
      const pt = C.particles[i];
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
      ctx.restore();
    }

    // Pending garbage danger border & flash
    if (C.pendingGarbage > 0) {
      const bh = Math.min(H, C.pendingGarbage * CELL);
      ctx.fillStyle = 'rgba(239,68,68,0.85)';
      ctx.fillRect(0, H - bh, 5, bh);
    }
    if (C.dangerFlash > 0.02) {
      ctx.save();
      ctx.globalAlpha = C.dangerFlash * 0.35;
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    // Floating callouts
    for (let i = 0; i < C.callouts.length; i++) {
      const co = C.callouts[i];
      ctx.save();
      ctx.globalAlpha = Math.min(1, co.life * 1.4);
      ctx.font = '900 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.lineWidth = 4;
      ctx.strokeText(co.text, W / 2, co.y);
      ctx.fillStyle = co.color;
      ctx.fillText(co.text, W / 2, co.y);
      ctx.restore();
    }

    ctx.restore();
  }

  function renderOpponentBoards(api, C) {
    Object.keys(C.oppDom).forEach((pid) => {
      const item = C.oppDom[pid];
      const str = (C.remoteBoards && C.remoteBoards[pid]) || EMPTY_STR;
      const alive = C.remoteAlive ? C.remoteAlive[pid] !== false : true;
      item.card.classList.toggle('is-dead', !alive);
      const ctx = item.ctx;
      const s = 4; // 40x80 logical
      ctx.fillStyle = '#090f1d';
      ctx.fillRect(0, 0, COLS * s, ROWS * s);
      for (let i = 0; i < COLS * ROWS; i++) {
        const code = str.charCodeAt(i);
        if (code >= 49 && code <= 56) { // '1'..'8'
          ctx.fillStyle = COLORS[code - 48];
          ctx.fillRect((i % COLS) * s, Math.floor(i / COLS) * s, s - 0.4, s - 0.4);
        }
      }
      if (!alive) {
        ctx.fillStyle = 'rgba(15,23,42,0.55)';
        ctx.fillRect(0, 0, COLS * s, ROWS * s);
        ctx.font = '18px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('💀', (COLS * s) / 2, (ROWS * s) / 2);
      }
    });
  }

  // ==================== CLIENT UI HELPERS ====================
  function showOverlay(C, html) {
    C.overlay.innerHTML = html;
    C.overlay.classList.remove('hidden');
  }

  function hideOverlay(C) {
    C.overlay.classList.add('hidden');
  }

  function updateHud(C) {
    if (!C.elScore) return;
    C.elScore.textContent = C.score.toLocaleString();
    C.elLines.textContent = String(C.lines);
    C.elLevel.textContent = 'Lv.' + C.level;
    if (C.solo) {
      C.elExtraLabel.textContent = '최고 기록';
      C.elExtraVal.textContent = C.bestSolo.toLocaleString();
      C.elWarnBox.classList.add('hidden');
    } else {
      C.elExtraLabel.textContent = '보낸 공격';
      C.elExtraVal.textContent = C.sentLines + '줄';
      if (C.pendingGarbage > 0) {
        C.elWarnBox.classList.remove('hidden');
        C.elWarnVal.textContent = '+' + C.pendingGarbage + '줄';
      } else {
        C.elWarnBox.classList.add('hidden');
      }
    }
  }

  function rebuildOpponents(api, C, participants) {
    const ids = (participants && participants.length ? participants : api.players.map((p) => p.id))
      .filter((id) => C.spectator || id !== api.myId);
    C.oppStrip.innerHTML = '';
    C.oppDom = {};
    const isSolo = !C.spectator && ids.length === 0;
    C.oppStrip.classList.toggle('hidden', isSolo);
    C.stage.classList.toggle('tetris-solo', isSolo);

    ids.forEach((pid) => {
      const p = api.player(pid) || { name: '가족', avatar: '🙂' };
      const card = document.createElement('div');
      card.className = 'tetris-opp';
      card.style.borderColor = api.colorOf(pid);
      card.innerHTML = `
        <canvas class="tetris-opp-cv"></canvas>
        <div class="tetris-opp-name">${api.escape(p.avatar)} ${api.escape(p.name)}</div>
      `;
      const cv = card.querySelector('canvas');
      const ctx = setupHiDpi(cv, COLS * 4, ROWS * 4);
      C.oppStrip.appendChild(card);
      C.oppDom[pid] = { card, cv, ctx };
    });
    renderOpponentBoards(api, C);
  }

  function renderLobbyOverlay(api, C) {
    const isMulti = api.players.length > 1;
    const rule = isMulti
      ? '2/3/4줄 클리어 시 1/2/4줄 공격!<br />마지막까지 살아남으면 승리 🏆'
      : '혼자서 최고 점수에 도전하세요!<br />시간이 지날수록 빨라져요 ⚡';
    const action = api.isHost
      ? '<button type="button" class="btn btn-primary tetris-start-btn">게임 시작! 🧱</button>'
      : '<div class="tetris-wait-pill">방장이 시작하면 시작돼요</div>';
    showOverlay(C, `
      <div class="tetris-ov-emoji">🧱</div>
      <div class="tetris-ov-title">${isMulti ? '테트리스 대전' : '솔로 마라톤'}</div>
      <div class="tetris-ov-sub">${rule}</div>
      ${action}
    `);
    const btn = C.overlay.querySelector('.tetris-start-btn');
    if (btn) btn.onclick = () => api.send({ t: 'start' });
  }

  function renderOverOverlay(api, C, data) {
    const ranking = data.ranking || [];
    let headHtml = '';
    let bodyHtml = '';
    if (data.solo) {
      const me = ranking[0] || { score: C.score, lines: C.lines };
      if (me.score > C.bestSolo) C.bestSolo = me.score;
      headHtml = `
        <div class="tetris-ov-emoji">🏁</div>
        <div class="tetris-ov-title">게임 오버!</div>
      `;
      bodyHtml = `
        <div class="tetris-solo-res">
          <div>점수 <strong>${me.score.toLocaleString()}</strong></div>
          <div>클리어 <strong>${me.lines}줄</strong> · 최고 <strong>${C.bestSolo.toLocaleString()}</strong></div>
        </div>
      `;
    } else {
      const win = ranking[0];
      headHtml = `
        <div class="tetris-ov-emoji">🏆</div>
        <div class="tetris-ov-title">${win ? `${api.escape(win.avatar)} ${api.escape(win.name)} 승리!` : '경기 종료!'}</div>
      `;
      bodyHtml = '<ul class="tetris-rank">' + ranking.map((r) => {
        const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `${r.rank}위`;
        const ptTag = r.pts > 0 ? `<span class="tetris-pts">+${r.pts}점</span>` : '';
        return `<li><span>${medal} ${api.escape(r.avatar)} ${api.escape(r.name)}</span><span>${r.lines}줄 ${ptTag}</span></li>`;
      }).join('') + '</ul>';
    }
    const action = api.isHost
      ? '<button type="button" class="btn btn-primary tetris-start-btn">다시 시작 🧱</button>'
      : '<div class="tetris-wait-pill">방장이 다음 판을 시작해요</div>';
    showOverlay(C, `${headHtml}${bodyHtml}${action}`);
    const btn = C.overlay.querySelector('.tetris-start-btn');
    if (btn) btn.onclick = () => api.send({ t: 'start' });
  }

  function resetClientMatch(api, C, solo) {
    C.board = createBoard();
    C.bag = [];
    C.piece = null;
    C.score = 0;
    C.lines = 0;
    C.level = 1;
    C.sentLines = 0;
    C.pendingGarbage = 0;
    C.elapsedSec = 0;
    C.dropAcc = 0;
    C.lockAcc = 0;
    C.lockResets = 0;
    C.onGround = false;
    C.dead = false;
    C.spectator = false;
    C.solo = !!solo;
    C.particles = [];
    C.flashRows = [];
    C.trails = [];
    C.callouts = [];
    C.shake = 0;
    C.bumpY = 0;
    C.dangerFlash = 0;
    C.held = { left: false, right: false, down: false };
    C.dasDir = 0;
    C.dasTimer = 0;
    C.arrTimer = 0;
    C.dasActive = false;
    C.softAcc = 0;
    drawNextPreview(C);
    updateHud(C);
  }

  function injectStyles(root) {
    const st = document.createElement('style');
    st.textContent = `
      .tetris-wrap { display:flex; flex-direction:column; gap:6px; width:100%; }
      .tetris-opps { display:flex; justify-content:center; gap:6px; overflow-x:auto; padding:2px 0; }
      .tetris-opp { display:flex; flex-direction:column; align-items:center; gap:2px; padding:4px 5px;
        border-radius:10px; background:rgba(15,23,42,0.75); border:2px solid rgba(148,163,184,0.3); flex:0 0 auto; }
      .tetris-opp.is-dead { opacity:0.55; }
      .tetris-opp-cv { display:block; width:34px; height:68px; border-radius:4px; background:#090f1d; }
      .tetris-opp-name { font-size:0.68rem; font-weight:700; max-width:58px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#e2e8f0; }

      .tetris-stage { display:flex; justify-content:center; align-items:flex-start; gap:8px; }
      .tetris-board-wrap { position:relative; flex:0 0 auto; }
      .tetris-board-cv { display:block; width:176px; height:352px; border-radius:12px; border:2px solid rgba(148,163,184,0.3); background:#090f1d; }
      .tetris-solo .tetris-board-cv { width:204px; height:408px; }

      .tetris-overlay { position:absolute; inset:0; border-radius:12px; background:rgba(9,15,29,0.88);
        backdrop-filter:blur(4px); display:flex; flex-direction:column; align-items:center; justify-content:center;
        text-align:center; padding:12px 10px; gap:8px; z-index:4; }
      .tetris-ov-emoji { font-size:2.1rem; line-height:1; }
      .tetris-ov-title { font-size:1.1rem; font-weight:900; color:#f8fafc; }
      .tetris-ov-sub { font-size:0.76rem; color:#cbd5e1; line-height:1.45; }
      .tetris-ov-count { font-size:3.6rem; font-weight:900; color:#fde047; text-shadow:0 0 22px rgba(250,204,21,0.55); }
      .tetris-start-btn { padding:10px 16px; font-size:0.92rem; width:100%; }
      .tetris-wait-pill { font-size:0.75rem; font-weight:700; color:#c7d2fe; background:rgba(99,102,241,0.22); padding:6px 10px; border-radius:999px; }
      .tetris-solo-res { font-size:0.84rem; color:#e2e8f0; line-height:1.6; }
      .tetris-solo-res strong { color:#fde047; }
      .tetris-rank { list-style:none; margin:2px 0; padding:0; width:100%; display:flex; flex-direction:column; gap:4px; font-size:0.76rem; }
      .tetris-rank li { display:flex; justify-content:space-between; align-items:center; padding:4px 7px; border-radius:8px; background:rgba(30,41,59,0.8); }
      .tetris-pts { color:#fde047; font-weight:800; margin-left:4px; }

      .tetris-hud { display:flex; flex-direction:column; gap:6px; width:96px; flex:0 0 auto; }
      .tetris-box { background:rgba(30,41,59,0.82); border:1px solid rgba(148,163,184,0.2); border-radius:11px; padding:6px 8px; text-align:center; }
      .tetris-lbl { font-size:0.68rem; font-weight:700; color:#94a3b8; letter-spacing:0.04em; }
      .tetris-val { font-size:0.96rem; font-weight:900; color:#f8fafc; font-variant-numeric:tabular-nums; margin-top:1px; }
      .tetris-next-cv { display:block; width:76px; height:56px; margin:2px auto 0; }
      .tetris-warn { background:rgba(239,68,68,0.24); border-color:rgba(239,68,68,0.65); animation:tetrisPulse 0.6s infinite alternate; }
      .tetris-warn .tetris-val { color:#fca5a5; }
      @keyframes tetrisPulse { from { transform:scale(1); } to { transform:scale(1.04); } }

      .tetris-controls { display:flex; flex-direction:column; gap:7px; margin-top:2px; }
      .tetris-ctrl-row { display:grid; gap:7px; }
      .tetris-ctrl-row.r1 { grid-template-columns:1fr 1fr 1.2fr; }
      .tetris-ctrl-row.r2 { grid-template-columns:1fr 1.2fr; }
      .tetris-btn { border:1px solid rgba(148,163,184,0.28); border-radius:14px; height:52px;
        background:rgba(30,41,59,0.88); color:#f8fafc; font-size:1.25rem; font-weight:900;
        display:flex; align-items:center; justify-content:center; gap:5px;
        touch-action:none; user-select:none; -webkit-user-select:none; cursor:pointer; }
      .tetris-btn span { font-size:0.84rem; font-weight:800; }
      .tetris-btn.rot { background:linear-gradient(135deg,#6366f1,#8b5cf6); border-color:rgba(165,180,252,0.45); }
      .tetris-btn.drop { background:linear-gradient(135deg,#f59e0b,#ea580c); border-color:rgba(253,224,71,0.45); }
      .tetris-btn.pressed, .tetris-btn:active { transform:scale(0.95); filter:brightness(1.18); }
    `;
    root.appendChild(st);
  }

  function bindHoldButton(api, btn, onDown, onUp) {
    let activePtr = null;
    api.listen(btn, 'pointerdown', (e) => {
      e.preventDefault();
      if (activePtr !== null) return;
      activePtr = e.pointerId;
      try { btn.setPointerCapture(e.pointerId); } catch (_) {}
      btn.classList.add('pressed');
      onDown();
    });
    const end = (e) => {
      if (e.pointerId !== activePtr) return;
      activePtr = null;
      btn.classList.remove('pressed');
      if (onUp) onUp();
    };
    api.listen(btn, 'pointerup', end);
    api.listen(btn, 'pointercancel', end);
  }

  function setDirHeld(api, C, dir, pressed) {
    if (dir === -1) C.held.left = pressed;
    if (dir === 1) C.held.right = pressed;
    if (pressed) {
      C.dasDir = dir;
      C.dasTimer = 0;
      C.arrTimer = 0;
      C.dasActive = false;
      moveHoriz(api, C, dir);
    } else if (C.dasDir === dir) {
      const other = dir === -1 ? (C.held.right ? 1 : 0) : (C.held.left ? -1 : 0);
      C.dasDir = other;
      C.dasTimer = 0;
      C.arrTimer = 0;
      C.dasActive = false;
    }
  }

  // ==================== REGISTER GAME ====================
  window.registerGame({
    id: 'tetris',
    title: '테트리스 대전',
    emoji: '🧱',
    desc: '블록 배틀 (1인+)',
    minPlayers: 1,

    // ---- HOST ----
    hostStart(api, H) {
      H.phase = 'lobby';
      H.roundGen = 0;
      H.participants = [];
      H.alive = {};
      H.boards = {};
      H.scores = {};
      H.lines = {};
      H.deathOrder = [];
      H.lastRanking = null;
      H.solo = false;

      api.interval(() => {
        if (H.phase === 'play') {
          api.broadcast({ t: 'boards', b: H.boards, alive: H.alive, sc: H.scores });
        }
      }, 250);

      api.broadcast({ t: 'lobby' });
    },

    hostInput(api, H, senderId, data) {
      if (!data || !data.t) return;
      if (data.t === 'start') {
        const sp = api.player(senderId);
        if (!sp || !sp.isHost) return;
        if (H.phase !== 'lobby' && H.phase !== 'over') return;
        hostStartCountdown(api, H);
        return;
      }
      if (H.phase !== 'play' || !H.alive[senderId]) return;

      if (data.t === 'board') {
        if (typeof data.b === 'string' && data.b.length === COLS * ROWS) {
          H.boards[senderId] = data.b;
        }
        if (typeof data.sc === 'number') H.scores[senderId] = data.sc | 0;
        if (typeof data.ln === 'number') H.lines[senderId] = data.ln | 0;
      } else if (data.t === 'attack') {
        const n = Math.min(8, Math.max(0, data.n | 0));
        if (n <= 0) return;
        const opps = H.participants.filter((id) => id !== senderId && H.alive[id]);
        if (opps.length === 0) return;
        const targetId = opps[Math.floor(Math.random() * opps.length)];
        api.sendTo(targetId, { t: 'garbage', n, from: senderId });
      } else if (data.t === 'dead') {
        H.alive[senderId] = false;
        if (typeof data.b === 'string' && data.b.length === COLS * ROWS) {
          H.boards[senderId] = data.b;
        }
        if (typeof data.sc === 'number') H.scores[senderId] = data.sc | 0;
        if (typeof data.ln === 'number') H.lines[senderId] = data.ln | 0;
        H.deathOrder.push(senderId);
        api.broadcast({ t: 'boards', b: H.boards, alive: H.alive, sc: H.scores });
        hostCheckOver(api, H);
      }
    },

    hostPlayerJoined(api, H, playerId) {
      if (H.phase === 'lobby') {
        api.broadcast({ t: 'lobby' });
      } else if (H.phase === 'over') {
        api.sendTo(playerId, { t: 'over', solo: H.solo, ranking: H.lastRanking || [] });
      } else {
        api.sendTo(playerId, {
          t: 'spectate',
          participants: H.participants,
          b: H.boards,
          alive: H.alive,
          sc: H.scores
        });
      }
    },

    hostPlayerLeft(api, H, playerId) {
      if (H.phase === 'lobby') {
        api.broadcast({ t: 'lobby' });
      } else if (H.phase === 'play' && H.alive[playerId]) {
        H.alive[playerId] = false;
        H.deathOrder.push(playerId);
        api.broadcast({ t: 'boards', b: H.boards, alive: H.alive, sc: H.scores });
        hostCheckOver(api, H);
      } else if (H.phase === 'countdown') {
        H.participants = H.participants.filter((id) => id !== playerId);
        delete H.alive[playerId];
        delete H.boards[playerId];
        if (H.participants.length === 0) {
          H.phase = 'lobby';
          api.broadcast({ t: 'lobby' });
        }
      }
    },

    // ---- CLIENT ----
    clientEnter(api, C) {
      C.phase = 'lobby';
      C.bestSolo = 0;
      C.oppDom = {};
      C.remoteBoards = {};
      C.remoteAlive = {};

      injectStyles(api.root);
      const wrap = document.createElement('div');
      wrap.className = 'tetris-wrap fg-noselect';
      wrap.innerHTML = `
        <div class="tetris-opps hidden"></div>
        <div class="tetris-stage">
          <div class="tetris-board-wrap">
            <canvas class="fg-canvas tetris-board-cv"></canvas>
            <div class="tetris-overlay"></div>
          </div>
          <div class="tetris-hud">
            <div class="tetris-box">
              <div class="tetris-lbl">NEXT</div>
              <canvas class="tetris-next-cv"></canvas>
            </div>
            <div class="tetris-box">
              <div class="tetris-lbl">점수</div>
              <div class="tetris-val" data-k="score">0</div>
            </div>
            <div class="tetris-box">
              <div class="tetris-lbl">클리어</div>
              <div class="tetris-val" data-k="lines">0</div>
            </div>
            <div class="tetris-box">
              <div class="tetris-lbl">속도</div>
              <div class="tetris-val" data-k="level">Lv.1</div>
            </div>
            <div class="tetris-box">
              <div class="tetris-lbl" data-k="extra-lbl">최고 기록</div>
              <div class="tetris-val" data-k="extra-val">0</div>
            </div>
            <div class="tetris-box tetris-warn hidden">
              <div class="tetris-lbl">공격 대기</div>
              <div class="tetris-val" data-k="warn">+0줄</div>
            </div>
          </div>
        </div>
        <div class="tetris-controls">
          <div class="tetris-ctrl-row r1">
            <button type="button" class="tetris-btn" data-act="left">←</button>
            <button type="button" class="tetris-btn" data-act="right">→</button>
            <button type="button" class="tetris-btn rot" data-act="rot">⟳<span>회전</span></button>
          </div>
          <div class="tetris-ctrl-row r2">
            <button type="button" class="tetris-btn" data-act="down">↓<span>내리기</span></button>
            <button type="button" class="tetris-btn drop" data-act="hard">⤓<span>바로떨구기</span></button>
          </div>
        </div>
      `;
      api.root.appendChild(wrap);

      C.oppStrip = wrap.querySelector('.tetris-opps');
      C.stage = wrap.querySelector('.tetris-stage');
      C.boardCv = wrap.querySelector('.tetris-board-cv');
      C.nextCv = wrap.querySelector('.tetris-next-cv');
      C.overlay = wrap.querySelector('.tetris-overlay');
      C.elScore = wrap.querySelector('[data-k="score"]');
      C.elLines = wrap.querySelector('[data-k="lines"]');
      C.elLevel = wrap.querySelector('[data-k="level"]');
      C.elExtraLabel = wrap.querySelector('[data-k="extra-lbl"]');
      C.elExtraVal = wrap.querySelector('[data-k="extra-val"]');
      C.elWarnBox = wrap.querySelector('.tetris-warn');
      C.elWarnVal = wrap.querySelector('[data-k="warn"]');

      C.ctx = setupHiDpi(C.boardCv, COLS * CELL, ROWS * CELL);
      C.nextCtx = setupHiDpi(C.nextCv, 76, 56);
      resetClientMatch(api, C, api.players.length <= 1);

      // On-screen touch/pointer controls
      bindHoldButton(api, wrap.querySelector('[data-act="left"]'),
        () => setDirHeld(api, C, -1, true),
        () => setDirHeld(api, C, -1, false));
      bindHoldButton(api, wrap.querySelector('[data-act="right"]'),
        () => setDirHeld(api, C, 1, true),
        () => setDirHeld(api, C, 1, false));
      bindHoldButton(api, wrap.querySelector('[data-act="down"]'),
        () => { C.held.down = true; C.softAcc = 0; stepDown(api, C, true); },
        () => { C.held.down = false; });
      bindHoldButton(api, wrap.querySelector('[data-act="rot"]'),
        () => rotatePiece(api, C, 1));
      bindHoldButton(api, wrap.querySelector('[data-act="hard"]'),
        () => hardDrop(api, C));

      // Desktop keyboard controls
      api.listen(window, 'keydown', (e) => {
        if (C.phase !== 'play' || C.dead || C.spectator) return;
        const k = e.code;
        if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowDown' || k === 'ArrowUp' || k === 'Space') {
          e.preventDefault();
        }
        if (e.repeat) return;
        if (k === 'ArrowLeft' || k === 'KeyA') setDirHeld(api, C, -1, true);
        else if (k === 'ArrowRight' || k === 'KeyD') setDirHeld(api, C, 1, true);
        else if (k === 'ArrowDown' || k === 'KeyS') { C.held.down = true; C.softAcc = 0; stepDown(api, C, true); }
        else if (k === 'ArrowUp' || k === 'KeyX' || k === 'KeyW') rotatePiece(api, C, 1);
        else if (k === 'KeyZ') rotatePiece(api, C, -1);
        else if (k === 'Space') hardDrop(api, C);
      });
      api.listen(window, 'keyup', (e) => {
        const k = e.code;
        if (k === 'ArrowLeft' || k === 'KeyA') setDirHeld(api, C, -1, false);
        else if (k === 'ArrowRight' || k === 'KeyD') setDirHeld(api, C, 1, false);
        else if (k === 'ArrowDown' || k === 'KeyS') C.held.down = false;
      });
      api.listen(window, 'blur', () => {
        C.held.left = false; C.held.right = false; C.held.down = false; C.dasDir = 0;
      });

      // 4Hz board snapshot sender
      api.interval(() => {
        if (C.phase === 'play' && !C.dead && !C.spectator) {
          api.send({
            t: 'board',
            b: encodeBoard(C.board, C.piece),
            sc: C.score,
            ln: C.lines
          });
        }
      }, 250);

      // Main animation & physics loop
      let lastTs = performance.now();
      api.raf((now) => {
        const dtMs = Math.min(50, Math.max(0, now - lastTs));
        const dt = dtMs / 1000;
        lastTs = now;

        if (C.phase === 'play' && !C.dead && !C.spectator && C.piece) {
          C.elapsedSec += dt;
          updateLevel(C);
          C.elLevel.textContent = 'Lv.' + C.level;

          // Horizontal DAS / ARR
          if (C.dasDir !== 0) {
            if (!C.dasActive) {
              C.dasTimer += dtMs;
              if (C.dasTimer >= DAS_MS) {
                C.dasActive = true;
                C.arrTimer = 0;
                moveHoriz(api, C, C.dasDir);
              }
            } else {
              C.arrTimer += dtMs;
              while (C.arrTimer >= ARR_MS) {
                C.arrTimer -= ARR_MS;
                if (!moveHoriz(api, C, C.dasDir)) break;
              }
            }
          }

          // Gravity / Soft drop
          if (C.held.down) {
            C.softAcc += dtMs;
            while (C.softAcc >= SOFT_MS) {
              C.softAcc -= SOFT_MS;
              if (!stepDown(api, C, true)) break;
            }
          } else {
            C.dropAcc += dtMs;
            const gMs = gravityMs(C.level);
            while (C.dropAcc >= gMs) {
              C.dropAcc -= gMs;
              if (!stepDown(api, C, false)) break;
            }
          }

          // Lock delay
          if (C.piece) {
            if (collides(C.board, C.piece.type, C.piece.rot, C.piece.x, C.piece.y + 1)) {
              C.onGround = true;
              C.lockAcc += dtMs;
              if (C.lockAcc >= LOCK_DELAY) {
                lockPiece(api, C);
              }
            } else {
              C.onGround = false;
              C.lockAcc = 0;
            }
          }
        }

        // Visual juice decay
        C.shake *= Math.pow(0.001, dt);
        if (C.shake < 0.1) C.shake = 0;
        C.bumpY *= Math.pow(0.0005, dt);
        if (Math.abs(C.bumpY) < 0.1) C.bumpY = 0;
        C.dangerFlash = Math.max(0, C.dangerFlash - dt * 2.4);

        for (let i = C.flashRows.length - 1; i >= 0; i--) {
          C.flashRows[i].life -= dt * 4.5;
          if (C.flashRows[i].life <= 0) C.flashRows.splice(i, 1);
        }
        for (let i = C.trails.length - 1; i >= 0; i--) {
          C.trails[i].life -= dt * 5.0;
          if (C.trails[i].life <= 0) C.trails.splice(i, 1);
        }
        for (let i = C.particles.length - 1; i >= 0; i--) {
          const pt = C.particles[i];
          pt.x += pt.vx * dt;
          pt.y += pt.vy * dt;
          pt.vy += 320 * dt;
          pt.life -= dt * 1.9;
          if (pt.life <= 0) C.particles.splice(i, 1);
        }
        for (let i = C.callouts.length - 1; i >= 0; i--) {
          const co = C.callouts[i];
          co.y -= 36 * dt;
          co.life -= dt * 1.1;
          if (co.life <= 0) C.callouts.splice(i, 1);
        }

        renderMainBoard(C);
      });

      rebuildOpponents(api, C, null);
      renderLobbyOverlay(api, C);
      updateHud(C);
    },

    clientMessage(api, C, data) {
      if (!data || !data.t) return;

      if (data.t === 'lobby') {
        C.phase = 'lobby';
        C.spectator = false;
        resetClientMatch(api, C, api.players.length <= 1);
        rebuildOpponents(api, C, null);
        renderLobbyOverlay(api, C);
      } else if (data.t === 'countdown') {
        C.phase = 'countdown';
        if (data.n === 3) {
          resetClientMatch(api, C, data.solo);
          C.remoteBoards = {};
          C.remoteAlive = {};
          rebuildOpponents(api, C, data.participants);
        }
        const pitch = data.n === 3 ? 440 : data.n === 2 ? 554 : 659;
        api.tone(pitch, 0.12, 'triangle', 0.14);
        showOverlay(C, `<div class="tetris-ov-count">${data.n}</div>`);
      } else if (data.t === 'go') {
        C.phase = 'play';
        resetClientMatch(api, C, data.solo);
        rebuildOpponents(api, C, data.participants);
        hideOverlay(C);
        api.tone(880, 0.22, 'triangle', 0.16);
        addCallout(C, '시작! 🧱', '#34d399');
        spawnPiece(api, C);
      } else if (data.t === 'spectate') {
        C.phase = 'play';
        C.spectator = true;
        C.dead = true;
        C.remoteBoards = data.b || {};
        C.remoteAlive = data.alive || {};
        rebuildOpponents(api, C, data.participants);
        showOverlay(C, `
          <div class="tetris-ov-emoji">👀</div>
          <div class="tetris-ov-title">관전 중</div>
          <div class="tetris-ov-sub">다음 판부터 함께 참여해요!</div>
        `);
      } else if (data.t === 'boards') {
        C.remoteBoards = data.b || {};
        C.remoteAlive = data.alive || {};
        renderOpponentBoards(api, C);
      } else if (data.t === 'garbage') {
        if (C.phase !== 'play' || C.dead || C.spectator) return;
        const n = Math.min(12, Math.max(1, data.n | 0));
        C.pendingGarbage += n;
        C.dangerFlash = 1.0;
        C.shake = Math.max(C.shake, 6);
        api.tone(210, 0.08, 'sawtooth', 0.11);
        const fromP = api.player(data.from);
        const who = fromP ? `${fromP.avatar} ${fromP.name}` : '상대';
        addCallout(C, `🔥 +${n}줄 공격!`, '#f87171');
        api.toast(`💥 ${who}님의 공격! +${n}줄`, 1500);
        updateHud(C);
      } else if (data.t === 'over') {
        C.phase = 'over';
        C.held.left = false;
        C.held.right = false;
        C.held.down = false;
        C.dasDir = 0;
        const win = data.ranking && data.ranking[0];
        if (!data.solo && win && win.id === api.myId) api.fanfare();
        else if (!data.solo) api.tone(330, 0.2, 'triangle', 0.12);
        renderOverOverlay(api, C, data);
      }
    }
  });
})();
