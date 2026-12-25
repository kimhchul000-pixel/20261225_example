(() => {
  'use strict';

  const ROUND_SEC = 120;
  const MAX_TRAY = 4;
  const MAX_ORDERS = 3;
  const TICK_MS = 250;

  const ITEMS = {
    rice:       { emoji: '🍚', name: '밥',     raw: true },
    seaweed:    { emoji: '⬛', name: '김',     raw: true },
    radish:     { emoji: '🟨', name: '단무지', raw: true },
    tteok:      { emoji: '🍡', name: '떡',     raw: true },
    gochujang:  { emoji: '🌶️', name: '고추장', raw: true },
    water:      { emoji: '💧', name: '물',     raw: true },
    noodle:     { emoji: '🍝', name: '생면',   raw: true },
    egg:        { emoji: '🥚', name: '계란',   raw: true },
    namul:      { emoji: '🥬', name: '나물',   raw: true },
    gimbap:     { emoji: '🍙', name: '김밥',   dish: true },
    tteokbokki: { emoji: '🍲', name: '떡볶이', dish: true },
    ramen:      { emoji: '🍜', name: '라면',   dish: true },
    bibimbap:   { emoji: '🥗', name: '비빔밥', dish: true },
    burnt:      { emoji: '💨', name: '탄 요리', burnt: true }
  };

  const RAW_KEYS = ['rice', 'seaweed', 'radish', 'tteok', 'gochujang', 'water', 'noodle', 'egg', 'namul'];
  const GIMBAP_ING = ['rice', 'seaweed', 'radish'];
  const BIBIM_ING = ['rice', 'namul', 'gochujang'];

  const RECIPES = {
    gimbap:     { id: 'gimbap',     name: '김밥',   emoji: '🍙', hint: '🍚⬛🟨→말기→썰기', patience: 52, basePts: 110 },
    tteokbokki: { id: 'tteokbokki', name: '떡볶이', emoji: '🍲', hint: '🍡🌶️→끓이기',      patience: 44, basePts: 100 },
    ramen:      { id: 'ramen',      name: '라면',   emoji: '🍜', hint: '💧끓임→🍝→🥚',     patience: 54, basePts: 120 },
    bibimbap:   { id: 'bibimbap',   name: '비빔밥', emoji: '🥗', hint: '🍚🥬🌶️→비비기',    patience: 46, basePts: 100 }
  };
  const RECIPE_KEYS = ['gimbap', 'tteokbokki', 'ramen', 'bibimbap'];

  const STATIONS = {
    pantry: { emoji: '🧺', name: '재료창고' },
    prep:   { emoji: '🔪', name: '조리대' },
    stove:  { emoji: '🔥', name: '화구' },
    serve:  { emoji: '🍽️', name: '서빙' }
  };
  const STATION_KEYS = ['pantry', 'prep', 'stove', 'serve'];

  const hasStation = (H, pid, st) => Array.isArray(H.stations[pid]) && H.stations[pid].includes(st);
  const isSubset = (arr, target) => arr.every((x) => target.includes(x));
  const hasAll = (arr, target) => target.every((x) => arr.includes(x));
  const makeBurner = (state = 'empty', dish = null, duration = 0, item = null) => ({ state, item, dish, elapsed: 0, duration });

  // ==================== HOST LOGIC ====================
  function assignStations(players, roundNum) {
    const map = {};
    const n = players.length;
    if (!n) return map;
    if (n === 1) { map[players[0].id] = STATION_KEYS.slice(); return map; }
    const off = (roundNum || 0) % n;
    const ordered = players.map((_, i) => players[(i + off) % n]);
    const bundles = n === 2 ? [['pantry', 'serve'], ['prep', 'stove']]
      : n === 3 ? [['pantry', 'serve'], ['prep'], ['stove']]
      : [['pantry'], ['prep'], ['stove'], ['serve']];
    ordered.forEach((p, idx) => {
      map[p.id] = idx < bundles.length ? bundles[idx].slice() : [STATION_KEYS[idx % STATION_KEYS.length]];
    });
    return map;
  }

  function ensureStationCoverage(api, H) {
    const players = api.players;
    if (!players.length) return;
    const valid = new Set(players.map((p) => p.id));
    Object.keys(H.stations).forEach((pid) => { if (!valid.has(pid)) delete H.stations[pid]; });
    players.forEach((p) => {
      if (!H.stations[p.id]) H.stations[p.id] = [];
      if (!H.trays[p.id]) H.trays[p.id] = [];
    });
    STATION_KEYS.forEach((st) => {
      if (!players.some((p) => H.stations[p.id].includes(st))) {
        let best = players[0];
        players.forEach((p) => { if (H.stations[p.id].length < H.stations[best.id].length) best = p; });
        H.stations[best.id].push(st);
      }
    });
  }

  function spawnOrder(api, H) {
    if (H.orders.length >= MAX_ORDERS) return;
    const active = H.orders.map((o) => o.dish);
    const pool = RECIPE_KEYS.filter((k) => !active.includes(k));
    const list = pool.length ? pool : RECIPE_KEYS;
    const dish = list[Math.floor(Math.random() * list.length)];
    const max = RECIPES[dish].patience + (api.players.length <= 1 ? 10 : 0);
    H.orderSeq = (H.orderSeq || 0) + 1;
    H.orders.push({ id: H.orderSeq, dish, left: max, max });
  }

  function cloneMap(obj) {
    const out = {};
    Object.keys(obj || {}).forEach((k) => { out[k] = obj[k].slice(); });
    return out;
  }

  function broadcastState(api, H) {
    api.broadcast({
      t: 'state', rev: ++H.rev, phase: H.phase, countdown: H.countdown,
      timeLeft: Math.round(H.timeLeft * 10) / 10, score: H.score,
      served: H.served, missed: H.missed, combo: H.combo, maxCombo: H.maxCombo, stars: H.stars || 0,
      stations: cloneMap(H.stations), trays: cloneMap(H.trays),
      prep: { items: H.prep.items.slice(), stage: H.prep.stage, dish: H.prep.dish },
      stoves: H.stoves.map((s) => ({ state: s.state, item: s.item, dish: s.dish, elapsed: Math.round(s.elapsed * 10) / 10, duration: s.duration })),
      orders: H.orders.map((o) => ({ id: o.id, dish: o.dish, left: Math.round(o.left * 10) / 10, max: o.max }))
    });
  }

  function stopHostTimers(H) {
    if (H.loopId) { clearInterval(H.loopId); H.loopId = null; }
    if (H.cdId) { clearInterval(H.cdId); H.cdId = null; }
  }

  function startRound(api, H) {
    stopHostTimers(H);
    H.roundNum = (H.roundNum || 0) + 1;
    H.phase = 'countdown'; H.countdown = 3; H.timeLeft = ROUND_SEC;
    H.score = 0; H.served = 0; H.missed = 0; H.combo = 0; H.maxCombo = 0; H.stars = 0;
    H.orders = []; H.orderSeq = 0; H.spawnCd = 14;
    H.prep = { items: [], stage: 'idle', dish: null };
    H.stoves = [makeBurner(), makeBurner()];
    H.stations = assignStations(api.players, H.roundNum - 1);
    H.trays = {};
    api.players.forEach((p) => { H.trays[p.id] = []; });
    broadcastState(api, H);
    api.broadcast({ t: 'fx', kind: 'cd', val: 3 });

    H.cdId = api.interval(() => {
      if (H.phase !== 'countdown') { stopHostTimers(H); return; }
      H.countdown -= 1;
      if (H.countdown > 0) {
        broadcastState(api, H);
        api.broadcast({ t: 'fx', kind: 'cd', val: H.countdown });
      } else {
        clearInterval(H.cdId); H.cdId = null;
        H.phase = 'playing';
        spawnOrder(api, H); spawnOrder(api, H);
        H.spawnCd = 15; H.lastWholeSec = ROUND_SEC;
        broadcastState(api, H);
        api.broadcast({ t: 'fx', kind: 'go' });
        H.loopId = api.interval(() => hostTick(api, H), TICK_MS);
      }
    }, 900);
  }

  function finishRound(api, H) {
    stopHostTimers(H);
    H.phase = 'result'; H.timeLeft = 0;
    H.stars = H.score >= 900 ? 3 : H.score >= 500 ? 2 : 1;
    api.players.forEach((p) => api.addScore(p.id, H.stars));
    api.syncScores();
    broadcastState(api, H);
    api.broadcast({ t: 'fx', kind: 'finish', stars: H.stars });
  }

  function hostTick(api, H) {
    if (H.phase !== 'playing') return;
    const dt = TICK_MS / 1000;
    H.timeLeft = Math.max(0, H.timeLeft - dt);
    if (H.timeLeft <= 0) { finishRound(api, H); return; }

    const whole = Math.ceil(H.timeLeft);
    if (whole !== H.lastWholeSec) {
      H.lastWholeSec = whole;
      if (whole <= 10 && whole > 0) api.broadcast({ t: 'fx', kind: 'urg', sec: whole });
    }

    let dirty = false;
    for (let i = H.orders.length - 1; i >= 0; i--) {
      H.orders[i].left -= dt;
      if (H.orders[i].left <= 0) {
        const exp = H.orders.splice(i, 1)[0];
        H.score = Math.max(0, H.score - 30);
        H.missed += 1; H.combo = 0; dirty = true;
        api.broadcast({ t: 'fx', kind: 'expired', dish: exp.dish });
      }
    }

    H.spawnCd -= dt;
    if (H.orders.length === 0 && H.spawnCd > 1.5) H.spawnCd = 1.5;
    if (H.spawnCd <= 0) {
      if (H.orders.length < MAX_ORDERS) { spawnOrder(api, H); dirty = true; }
      H.spawnCd = H.timeLeft < 40 ? 12 : 16;
    }

    H.stoves.forEach((s, idx) => {
      if (s.state !== 'water_boiling' && s.state !== 'cooking' && s.state !== 'ready') return;
      s.elapsed += dt;
      if (s.elapsed < s.duration) return;
      dirty = true;
      if (s.state === 'water_boiling') {
        s.state = 'water_ready'; s.elapsed = 0; s.duration = 0;
        api.broadcast({ t: 'fx', kind: 'boiled', burner: idx });
      } else if (s.state === 'cooking') {
        s.state = 'ready'; s.elapsed = 0; s.duration = 6.5;
        api.broadcast({ t: 'fx', kind: 'cooked', dish: s.dish, burner: idx });
      } else {
        s.state = 'burnt'; s.dish = 'burnt'; s.elapsed = 0; s.duration = 0;
        api.broadcast({ t: 'fx', kind: 'burnt', burner: idx });
      }
    });

    if (dirty) broadcastState(api, H);
    else api.broadcast({
      t: 'tick', timeLeft: Math.round(H.timeLeft * 10) / 10,
      orders: H.orders.map((o) => ({ id: o.id, left: Math.round(o.left * 10) / 10, max: o.max })),
      stoves: H.stoves.map((s) => ({ state: s.state, elapsed: Math.round(s.elapsed * 10) / 10, duration: s.duration }))
    });
  }

  function handleHostAction(api, H, sid, data) {
    if (!data || !data.t) return;
    if (data.t === 'start') {
      if (sid === api.myId && (H.phase === 'lobby' || H.phase === 'result')) startRound(api, H);
      return;
    }
    if (H.phase !== 'playing') return;
    const tray = H.trays[sid];
    if (!tray) return;
    const warn = (msg, bad = true) => api.sendTo(sid, { t: 'notice', msg, bad });
    const validIdx = (i) => typeof i === 'number' && i >= 0 && i < tray.length;

    if (data.t === 'pantry_take') {
      if (!hasStation(H, sid, 'pantry') || !ITEMS[data.item] || !ITEMS[data.item].raw) return;
      if (tray.length >= MAX_TRAY) { warn('쟁반이 가득 찼어요! (최대 4개)'); return; }
      tray.push(data.item);
      api.sendTo(sid, { t: 'fx', kind: 'grab' });
      broadcastState(api, H);
      return;
    }

    if (data.t === 'pass_item') {
      const { slotIdx: idx, targetId: tid } = data;
      if (tid === sid || !validIdx(idx) || !H.trays[tid]) return;
      if (H.trays[tid].length >= MAX_TRAY) {
        const tp = api.player(tid);
        warn(`${tp ? tp.name : '가족'} 쟁반이 가득 찼어요!`);
        return;
      }
      const item = tray.splice(idx, 1)[0];
      H.trays[tid].push(item);
      api.broadcast({ t: 'fx', kind: 'pass', from: sid, to: tid, item, slotIdx: H.trays[tid].length - 1 });
      broadcastState(api, H);
      return;
    }

    if (data.t === 'trash_item') {
      if (!validIdx(data.slotIdx)) return;
      tray.splice(data.slotIdx, 1);
      api.sendTo(sid, { t: 'fx', kind: 'trash' });
      broadcastState(api, H);
      return;
    }

    if (data.t === 'prep_add') {
      if (!hasStation(H, sid, 'prep') || !validIdx(data.slotIdx)) return;
      if (H.prep.stage !== 'idle') { warn('조리대 작업을 먼저 끝내주세요!'); return; }
      const item = tray[data.slotIdx];
      if (H.prep.items.includes(item)) { warn('이미 조리대에 올라간 재료예요!'); return; }
      const next = H.prep.items.concat(item);
      if (!isSubset(next, GIMBAP_ING) && !isSubset(next, BIBIM_ING)) {
        warn('김밥(🍚⬛🟨)이나 비빔밥(🍚🥬🌶️) 재료만 올릴 수 있어요!');
        return;
      }
      tray.splice(data.slotIdx, 1);
      H.prep.items.push(item);
      api.sendTo(sid, { t: 'fx', kind: 'grab' });
      broadcastState(api, H);
      return;
    }

    if (data.t === 'prep_action') {
      if (!hasStation(H, sid, 'prep')) return;
      const p = H.prep;
      const finishPrep = (dish) => {
        p.items = [];
        if (tray.length < MAX_TRAY) { tray.push(dish); p.stage = 'idle'; p.dish = null; }
        else { p.stage = 'ready'; p.dish = dish; }
        api.broadcast({ t: 'fx', kind: 'prep_done', dish });
        broadcastState(api, H);
      };
      if (p.stage === 'idle') {
        if (hasAll(p.items, GIMBAP_ING)) {
          p.items = []; p.stage = 'rolled'; p.dish = 'gimbap';
          api.broadcast({ t: 'fx', kind: 'prep' });
          broadcastState(api, H);
        } else if (hasAll(p.items, BIBIM_ING)) finishPrep('bibimbap');
      } else if (p.stage === 'rolled') {
        finishPrep('gimbap');
      } else if (p.stage === 'ready') {
        if (tray.length >= MAX_TRAY) { warn('쟁반이 가득 찼어요! 한 칸 비워주세요'); return; }
        tray.push(p.dish); p.stage = 'idle'; p.dish = null;
        api.sendTo(sid, { t: 'fx', kind: 'grab' });
        broadcastState(api, H);
      }
      return;
    }

    if (data.t === 'prep_clear') {
      if (!hasStation(H, sid, 'prep')) return;
      const p = H.prep;
      if (p.stage === 'idle' && p.items.length > 0) {
        const back = p.items.pop();
        if (tray.length < MAX_TRAY) tray.push(back);
      } else if (p.stage !== 'idle') {
        p.items = []; p.stage = 'idle'; p.dish = null;
      } else return;
      api.sendTo(sid, { t: 'fx', kind: 'trash' });
      broadcastState(api, H);
      return;
    }

    if (data.t === 'stove_tap') {
      if (!hasStation(H, sid, 'stove')) return;
      const b = data.burner;
      if (b !== 0 && b !== 1) return;
      const s = H.stoves[b];
      const idx = data.slotIdx;

      if (s.state === 'burnt') {
        H.stoves[b] = makeBurner();
        api.sendTo(sid, { t: 'fx', kind: 'trash' });
        broadcastState(api, H);
        return;
      }
      if (s.state === 'ready') {
        if (tray.length >= MAX_TRAY) { warn('쟁반이 가득 찼어요! 먼저 비우거나 넘기세요'); return; }
        tray.push(s.dish); H.stoves[b] = makeBurner();
        api.sendTo(sid, { t: 'fx', kind: 'grab' });
        broadcastState(api, H);
        return;
      }
      if (!validIdx(idx)) {
        if (s.state === 'tteok_wait' && tray.length < MAX_TRAY) {
          tray.push(s.item); H.stoves[b] = makeBurner();
          api.sendTo(sid, { t: 'fx', kind: 'trash' }); broadcastState(api, H);
        } else if (s.state === 'empty') warn('쟁반에서 💧물, 🍡떡, 🌶️고추장을 먼저 선택하세요!', false);
        else if (s.state === 'water_ready') warn('쟁반에서 🍝 생면을 선택해 넣어주세요!', false);
        else if (s.state === 'ramen_noodle') warn('쟁반에서 🥚 계란을 선택해 넣어주세요!', false);
        return;
      }

      const item = tray[idx];
      if (s.state === 'empty') {
        if (item === 'water') {
          tray.splice(idx, 1); H.stoves[b] = makeBurner('water_boiling', 'ramen', 2.5);
          api.broadcast({ t: 'fx', kind: 'sizzle' }); broadcastState(api, H);
        } else if (item === 'tteok' || item === 'gochujang') {
          tray.splice(idx, 1); H.stoves[b] = makeBurner('tteok_wait', 'tteokbokki', 0, item);
          api.sendTo(sid, { t: 'fx', kind: 'grab' }); broadcastState(api, H);
        } else warn('빈 화구에는 💧물, 🍡떡, 🌶️고추장부터 넣어요!');
      } else if (s.state === 'tteok_wait') {
        const need = s.item === 'tteok' ? 'gochujang' : 'tteok';
        if (item === need) {
          tray.splice(idx, 1); H.stoves[b] = makeBurner('cooking', 'tteokbokki', 4.0);
          api.broadcast({ t: 'fx', kind: 'sizzle' }); broadcastState(api, H);
        } else warn(`떡볶이에는 ${ITEMS[need].emoji} ${ITEMS[need].name}을(를) 넣어주세요!`);
      } else if (s.state === 'water_boiling') {
        warn('💧 물이 다 끓을 때까지 잠깐 기다려요!');
      } else if (s.state === 'water_ready') {
        if (item === 'noodle') {
          tray.splice(idx, 1); H.stoves[b] = makeBurner('ramen_noodle', 'ramen', 0);
          api.sendTo(sid, { t: 'fx', kind: 'grab' }); broadcastState(api, H);
        } else warn('끓는 물에는 🍝 생면을 먼저 넣어주세요!');
      } else if (s.state === 'ramen_noodle') {
        if (item === 'egg') {
          tray.splice(idx, 1); H.stoves[b] = makeBurner('cooking', 'ramen', 3.5);
          api.broadcast({ t: 'fx', kind: 'sizzle' }); broadcastState(api, H);
        } else warn('라면을 완성하려면 🥚 계란을 넣어주세요!');
      } else if (s.state === 'cooking') {
        warn('보글보글 요리 중이에요! 다 익으면 꺼내세요', false);
      }
      return;
    }

    if (data.t === 'stove_clear') {
      if (!hasStation(H, sid, 'stove')) return;
      const b = data.burner;
      if (b !== 0 && b !== 1) return;
      if (H.stoves[b].state === 'tteok_wait' && tray.length < MAX_TRAY) tray.push(H.stoves[b].item);
      H.stoves[b] = makeBurner();
      api.sendTo(sid, { t: 'fx', kind: 'trash' });
      broadcastState(api, H);
      return;
    }

    if (data.t === 'serve_dish') {
      if (!hasStation(H, sid, 'serve')) return;
      let idx = data.slotIdx;
      if (!validIdx(idx)) {
        let bestLeft = Infinity; idx = -1;
        tray.forEach((it, i) => {
          if (!ITEMS[it] || !ITEMS[it].dish) return;
          H.orders.forEach((o) => { if (o.dish === it && o.left < bestLeft) { bestLeft = o.left; idx = i; } });
        });
      }
      if (!validIdx(idx)) { warn('서빙할 완성 요리가 쟁반에 없어요!'); return; }
      const item = tray[idx];
      if (!ITEMS[item] || !ITEMS[item].dish) { warn('아직 완성되지 않은 재료는 서빙할 수 없어요!'); return; }
      let matchIdx = -1, minLeft = Infinity;
      H.orders.forEach((o, i) => { if (o.dish === item && o.left < minLeft) { minLeft = o.left; matchIdx = i; } });
      if (matchIdx < 0) { warn(`주문표에 ${ITEMS[item].name} 주문이 없어요!`); return; }
      const order = H.orders.splice(matchIdx, 1)[0];
      tray.splice(idx, 1);
      const tip = Math.max(0, Math.round((order.left / order.max) * 50));
      H.combo += 1;
      if (H.combo > H.maxCombo) H.maxCombo = H.combo;
      const pts = RECIPES[item].basePts + tip + Math.min(40, (H.combo - 1) * 10);
      H.score += pts; H.served += 1;
      if (H.orders.length === 0) H.spawnCd = Math.min(H.spawnCd, 1.5);
      api.broadcast({ t: 'fx', kind: 'served', dish: item, pts, tip, combo: H.combo });
      broadcastState(api, H);
    }
  }

  // ==================== CLIENT UI ====================
  const CSS = `
    .ck-wrap{display:flex;flex-direction:column;gap:8px;user-select:none;-webkit-user-select:none}
    .ck-hud{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:8px 12px;border-radius:14px;background:rgba(15,23,42,.82);border:1px solid rgba(148,163,184,.2)}
    .ck-hud-item{display:flex;align-items:center;gap:5px;font-weight:800;font-size:.95rem}
    .ck-timer{color:#fde047;font-variant-numeric:tabular-nums;font-size:1.05rem}
    .ck-timer.urgent{color:#f87171;animation:ckPulse .6s infinite}
    .ck-score{color:#34d399;font-variant-numeric:tabular-nums}
    .ck-combo{font-size:.78rem;padding:2px 7px;border-radius:999px;background:rgba(245,158,11,.25);color:#fcd34d;font-weight:800}
    .ck-orders{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;min-height:80px}
    .ck-order{padding:7px 7px 6px;border-radius:13px;background:rgba(30,41,59,.9);border:1.5px solid rgba(148,163,184,.22);display:flex;flex-direction:column;gap:3px;overflow:hidden}
    .ck-order.warn{border-color:rgba(245,158,11,.7)} .ck-order.crit{border-color:rgba(239,68,68,.85);animation:ckPulse .7s infinite}
    .ck-order-top{display:flex;align-items:center;justify-content:space-between;gap:2px}
    .ck-order-title{font-size:.85rem;font-weight:800;white-space:nowrap} .ck-order-sec{font-size:.72rem;font-weight:700;color:#cbd5e1;font-variant-numeric:tabular-nums}
    .ck-order-hint{font-size:.67rem;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .ck-bar-bg{width:100%;height:6px;border-radius:99px;background:rgba(15,23,42,.75);overflow:hidden;margin-top:auto}
    .ck-bar{height:100%;border-radius:99px;transition:width .24s linear,background-color .2s}
    .ck-order-empty{grid-column:1/-1;display:flex;align-items:center;justify-content:center;border-radius:13px;border:1px dashed rgba(148,163,184,.25);color:#94a3b8;font-size:.85rem}
    .ck-stations{display:flex;flex-direction:column;gap:8px} .ck-stations.solo-mid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    .ck-st-card{background:rgba(30,41,59,.86);border:1.5px solid rgba(148,163,184,.22);border-radius:15px;padding:10px;display:flex;flex-direction:column;gap:7px}
    .ck-st-head{display:flex;align-items:center;justify-content:space-between;font-size:.84rem;font-weight:800;color:#e2e8f0}
    .ck-st-sub{font-size:.72rem;font-weight:600;color:#94a3b8}
    .ck-pantry-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px} .ck-pantry-grid.compact{grid-template-columns:repeat(5,1fr);gap:4px}
    .ck-ing-btn{border:1px solid rgba(148,163,184,.24);border-radius:12px;background:rgba(15,23,42,.75);color:#f8fafc;padding:8px 4px;display:flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;touch-action:manipulation}
    .ck-pantry-grid.compact .ck-ing-btn{padding:5px 2px;border-radius:10px}
    .ck-ing-btn:active{transform:scale(.93);background:rgba(99,102,241,.35);border-color:#818cf8}
    .ck-ing-em{font-size:1.45rem;line-height:1.1} .ck-pantry-grid.compact .ck-ing-em{font-size:1.15rem}
    .ck-ing-nm{font-size:.72rem;font-weight:700;color:#cbd5e1} .ck-pantry-grid.compact .ck-ing-nm{font-size:.62rem}
    .ck-prep-zone{min-height:70px;border-radius:12px;border:2px dashed rgba(148,163,184,.35);background:rgba(15,23,42,.55);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;padding:8px;cursor:pointer;touch-action:manipulation}
    .ck-prep-zone.can-drop{border-color:#facc15;background:rgba(250,204,21,.1)} .ck-prep-zone.ready{border-style:solid;border-color:#34d399;background:rgba(16,185,129,.16)}
    .ck-prep-items{display:flex;align-items:center;gap:7px;font-size:1.6rem;min-height:28px} .ck-prep-actions{display:flex;gap:6px}
    .ck-act-btn{flex:1;border:none;border-radius:11px;padding:10px 8px;font-size:.88rem;font-weight:800;color:#fff;background:linear-gradient(135deg,#10b981,#059669);cursor:pointer;touch-action:manipulation}
    .ck-act-btn:disabled{opacity:.35;cursor:not-allowed;background:#334155} .ck-act-btn:active:not(:disabled){transform:scale(.96)}
    .ck-mini-btn{border:1px solid rgba(148,163,184,.28);border-radius:10px;padding:6px 10px;font-size:.78rem;font-weight:700;background:rgba(15,23,42,.65);color:#cbd5e1;cursor:pointer;touch-action:manipulation}
    .ck-stoves{display:grid;grid-template-columns:1fr 1fr;gap:8px} .ck-stoves.stack{grid-template-columns:1fr;gap:6px}
    .ck-burner{position:relative;border-radius:13px;border:2px solid rgba(148,163,184,.25);background:rgba(15,23,42,.72);padding:9px 8px;display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer;touch-action:manipulation;min-height:82px;justify-content:center}
    .ck-stoves.stack .ck-burner{min-height:58px;padding:6px} .ck-burner:active{transform:scale(.97)}
    .ck-burner.can-drop{border-color:#facc15;background:rgba(250,204,21,.08)} .ck-burner.cooking{border-color:#f97316;background:rgba(249,115,22,.14)}
    .ck-burner.ready{border-color:#34d399;background:rgba(16,185,129,.18);animation:ckGlow .9s infinite}
    .ck-burner.burning{border-color:#ef4444;background:rgba(239,68,68,.22);animation:ckPulse .45s infinite} .ck-burner.burnt{border-color:#64748b;background:rgba(51,65,85,.6)}
    .ck-burner-em{font-size:1.6rem;line-height:1.1} .ck-stoves.stack .ck-burner-em{font-size:1.25rem}
    .ck-burner-txt{font-size:.73rem;font-weight:800;color:#e2e8f0;text-align:center}
    .ck-burner-clr{position:absolute;top:4px;right:4px;border:none;border-radius:7px;background:rgba(15,23,42,.75);color:#94a3b8;font-size:.7rem;padding:2px 5px;cursor:pointer}
    .ck-serve-btn{width:100%;border:2px solid rgba(52,211,153,.45);border-radius:14px;background:linear-gradient(135deg,rgba(16,185,129,.24),rgba(5,150,105,.34));color:#ecfdf5;padding:12px;font-size:.98rem;font-weight:900;display:flex;align-items:center;justify-content:center;gap:8px;cursor:pointer;touch-action:manipulation}
    .ck-serve-btn.highlight{border-color:#34d399;box-shadow:0 0 16px rgba(16,185,129,.4);animation:ckGlow .9s infinite}
    .ck-tray-card{background:rgba(15,23,42,.86);border:1.5px solid rgba(148,163,184,.24);border-radius:15px;padding:9px 10px;display:flex;flex-direction:column;gap:7px}
    .ck-tray-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:7px}
    .ck-slot{height:62px;border-radius:12px;border:2px solid rgba(148,163,184,.22);background:rgba(30,41,59,.7);color:#f8fafc;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer;touch-action:manipulation;transition:transform .1s,border-color .12s}
    .ck-slot.empty{border-style:dashed;opacity:.45;cursor:default} .ck-slot.selected{border-color:#facc15;background:rgba(250,204,21,.2);transform:translateY(-3px);box-shadow:0 4px 14px rgba(250,204,21,.28)}
    .ck-slot.dish{border-color:rgba(52,211,153,.55);background:rgba(16,185,129,.16)} .ck-slot.flash{animation:ckPop .45s ease}
    .ck-slot-em{font-size:1.5rem;line-height:1.1} .ck-slot-nm{font-size:.68rem;font-weight:700;color:#e2e8f0}
    .ck-pass-card{background:rgba(30,41,59,.82);border:1.5px solid rgba(148,163,184,.22);border-radius:14px;padding:8px 10px;display:flex;flex-direction:column;gap:6px}
    .ck-pass-card.active{border-color:#facc15;background:rgba(250,204,21,.1)} .ck-pass-row{display:flex;flex-wrap:wrap;gap:6px}
    .ck-peer-btn{flex:1 1 0;min-width:92px;border:2px solid rgba(148,163,184,.28);border-radius:12px;background:rgba(15,23,42,.8);color:#f8fafc;padding:8px 6px;display:flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;touch-action:manipulation}
    .ck-peer-btn.ready-target{animation:ckGlow .9s infinite} .ck-peer-btn:active{transform:scale(.95)}
    .ck-peer-top{font-size:.84rem;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%} .ck-peer-sub{font-size:.72rem;color:#cbd5e1}
    .ck-banner{text-align:center;padding:18px 14px;border-radius:18px;background:rgba(30,41,59,.92);border:1.5px solid rgba(148,163,184,.25);display:flex;flex-direction:column;gap:10px;align-items:center}
    .ck-big-cd{font-size:3.6rem;font-weight:900;color:#fde047;line-height:1} .ck-stars{font-size:2.6rem;letter-spacing:6px}
    .ck-recipe-list{width:100%;display:grid;grid-template-columns:1fr 1fr;gap:7px;text-align:left}
    .ck-recipe-item{padding:8px 9px;border-radius:11px;background:rgba(15,23,42,.65);border:1px solid rgba(148,163,184,.16)}
    .ck-recipe-name{font-size:.86rem;font-weight:800;margin-bottom:2px} .ck-recipe-desc{font-size:.72rem;color:#94a3b8}
    .ck-role-row{display:flex;justify-content:space-between;width:100%;padding:6px 10px;border-radius:10px;background:rgba(15,23,42,.55);font-size:.86rem}
    .ck-stat-grid{width:100%;display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
    .ck-stat-box{padding:10px 6px;border-radius:12px;background:rgba(15,23,42,.65);text-align:center}
    .ck-stat-val{font-size:1.2rem;font-weight:900;color:#fde047} .ck-stat-lbl{font-size:.74rem;color:#94a3b8;margin-top:2px}
    .ck-fx-pop{position:fixed;top:74px;left:50%;transform:translateX(-50%);padding:7px 16px;border-radius:999px;font-weight:900;font-size:.94rem;z-index:950;pointer-events:none;background:rgba(16,185,129,.95);color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.4);animation:ckPopCenter .35s ease;white-space:nowrap}
    @keyframes ckPulse{0%,100%{opacity:1}50%{opacity:.65}}
    @keyframes ckGlow{0%,100%{box-shadow:0 0 0 rgba(52,211,153,0)}50%{box-shadow:0 0 14px rgba(250,204,21,.45)}}
    @keyframes ckPop{0%{transform:scale(.86)}60%{transform:scale(1.06)}100%{transform:scale(1)}}
    @keyframes ckPopCenter{0%{transform:translateX(-50%) scale(.86)}60%{transform:translateX(-50%) scale(1.06)}100%{transform:translateX(-50%) scale(1)}}
  `;

  const fmtTime = (sec) => { const s = Math.max(0, Math.ceil(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const barColor = (r) => (r > 0.5 ? '#10b981' : r > 0.25 ? '#f59e0b' : '#ef4444');

  function renderStationCard(api, C, stKey, s, isSolo) {
    const myTray = (s.trays && s.trays[api.myId]) || [];
    const selItem = C.selectedSlot != null ? myTray[C.selectedSlot] : null;

    if (stKey === 'pantry') {
      const btns = RAW_KEYS.map((k) => `<button type="button" class="ck-ing-btn" data-act="pantry" data-item="${k}"><span class="ck-ing-em">${ITEMS[k].emoji}</span><span class="ck-ing-nm">${ITEMS[k].name}</span></button>`).join('');
      return `<div class="ck-st-card"><div class="ck-st-head"><span>🧺 재료창고</span><span class="ck-st-sub">눌러서 쟁반에 담기</span></div><div class="ck-pantry-grid ${isSolo ? 'compact' : ''}">${btns}</div></div>`;
    }

    if (stKey === 'prep') {
      const p = s.prep || { items: [], stage: 'idle', dish: null };
      let cls = 'ck-prep-zone', content = '', actLabel = '재료 올리기 (3개)', dis = true;
      if (p.stage === 'idle') {
        if (selItem && ITEMS[selItem] && ITEMS[selItem].raw) cls += ' can-drop';
        content = !p.items.length
          ? `<div class="ck-st-sub">${selItem ? '👇 여기를 눌러 재료 올리기' : '김밥(🍚⬛🟨) / 비빔밥(🍚🥬🌶️)'}</div>`
          : `<div class="ck-prep-items">${p.items.map((k) => (ITEMS[k] || {}).emoji || '?').join(' + ')}</div><div class="ck-st-sub">${p.items.length} / 3 재료</div>`;
        if (hasAll(p.items, GIMBAP_ING)) { actLabel = '🍙 김밥 말기!'; dis = false; cls += ' ready'; }
        else if (hasAll(p.items, BIBIM_ING)) { actLabel = '🥄 비빔밥 비비기!'; dis = false; cls += ' ready'; }
      } else if (p.stage === 'rolled') {
        cls += ' ready'; content = '<div class="ck-prep-items">🌯</div><div class="ck-st-sub">말기 완료! 이제 썰기!</div>';
        actLabel = '🔪 김밥 썰기!'; dis = false;
      } else {
        cls += ' ready';
        const d = ITEMS[p.dish] || { emoji: '🍽️', name: '요리' };
        content = `<div class="ck-prep-items">${d.emoji}</div><div class="ck-st-sub">${d.name} 완성! 눌러서 꺼내기</div>`;
        actLabel = `${d.emoji} 쟁반에 담기`; dis = false;
      }
      const clr = p.stage !== 'idle' || p.items.length ? '<button type="button" class="ck-mini-btn" data-act="prep_clear">↩️</button>' : '';
      return `<div class="ck-st-card"><div class="ck-st-head"><span>🔪 조리대</span><span class="ck-st-sub">말기·썰기·비비기</span></div><div class="${cls}" data-act="prep_zone">${content}</div><div class="ck-prep-actions"><button type="button" class="ck-act-btn" data-act="prep_action" ${dis ? 'disabled' : ''}>${actLabel}</button>${clr}</div></div>`;
    }

    if (stKey === 'stove') {
      const burners = (s.stoves || []).map((b, idx) => {
        let cls = 'ck-burner', em = '🔥', txt = selItem ? '👇 눌러서 넣기' : '빈 화구', bar = '', canClr = false;
        const pct = b.duration > 0 ? Math.min(100, Math.round((b.elapsed / b.duration) * 100)) : 0;
        if (b.state === 'empty') {
          if (selItem === 'water' || selItem === 'tteok' || selItem === 'gochujang') cls += ' can-drop';
        } else if (b.state === 'tteok_wait') {
          em = (ITEMS[b.item] || {}).emoji || '?'; txt = `다음: ${b.item === 'tteok' ? '🌶️고추장' : '🍡떡'}`; canClr = true;
          if ((b.item === 'tteok' && selItem === 'gochujang') || (b.item === 'gochujang' && selItem === 'tteok')) cls += ' can-drop';
        } else if (b.state === 'water_boiling') {
          cls += ' cooking'; em = '💧'; txt = '물 끓이는 중...';
          bar = `<div class="ck-bar-bg"><div class="ck-bar" data-stove-bar="${idx}" style="width:${pct}%;background:#38bdf8;"></div></div>`;
        } else if (b.state === 'water_ready') {
          em = '♨️'; txt = '끓는 물! 🍝생면 넣기'; canClr = true;
          if (selItem === 'noodle') cls += ' can-drop';
        } else if (b.state === 'ramen_noodle') {
          em = '🍝'; txt = '면 투하! 🥚계란 넣기'; canClr = true;
          if (selItem === 'egg') cls += ' can-drop';
        } else if (b.state === 'cooking') {
          const d = ITEMS[b.dish] || { emoji: '🍲', name: '요리' };
          cls += ' cooking'; em = d.emoji; txt = `${d.name} 끓이는 중...`;
          bar = `<div class="ck-bar-bg"><div class="ck-bar" data-stove-bar="${idx}" style="width:${pct}%;background:#f97316;"></div></div>`;
        } else if (b.state === 'ready') {
          const d = ITEMS[b.dish] || { emoji: '🍲', name: '요리' };
          const ratio = b.duration > 0 ? b.elapsed / b.duration : 0;
          cls += ratio > 0.45 ? ' burning' : ' ready'; em = d.emoji;
          txt = ratio > 0.45 ? '🔥 곧 타요! 꺼내기!' : `✅ ${d.name} 완성! 꺼내기`;
          bar = `<div class="ck-bar-bg"><div class="ck-bar" data-stove-bar="${idx}" style="width:${pct}%;background:${ratio > 0.45 ? '#ef4444' : '#10b981'};"></div></div>`;
        } else if (b.state === 'burnt') {
          cls += ' burnt'; em = '💨'; txt = '탔어요! 눌러서 버리기';
        }
        return `<div class="${cls}" data-act="stove" data-burner="${idx}" data-burner-box="${idx}">${canClr ? `<button type="button" class="ck-burner-clr" data-act="stove_clear" data-burner="${idx}">✕</button>` : ''}<span class="ck-burner-em">${em}</span><span class="ck-burner-txt" data-stove-txt="${idx}">${txt}</span>${bar}</div>`;
      }).join('');
      return `<div class="ck-st-card"><div class="ck-st-head"><span>🔥 화구 (2구)</span><span class="ck-st-sub">떡볶이·라면</span></div><div class="ck-stoves ${isSolo ? 'stack' : ''}">${burners}</div></div>`;
    }

    if (stKey === 'serve') {
      const active = new Set((s.orders || []).map((o) => o.dish));
      const hasMatch = myTray.some((it) => active.has(it));
      const selMatch = selItem && active.has(selItem);
      const label = selMatch ? `🍽️ ${ITEMS[selItem].emoji} ${ITEMS[selItem].name} 서빙하기!`
        : hasMatch ? '🍽️ 완성된 요리 바로 서빙하기!' : '🍽️ 서빙대 (완성 요리 터치)';
      return `<button type="button" class="ck-serve-btn ${selMatch || hasMatch ? 'highlight' : ''}" data-act="serve">${label}</button>`;
    }
    return '';
  }

  function renderFull(api, C) {
    const s = C.state;
    const root = C.body;
    if (!root || !s) return;
    const myTray = (s.trays && s.trays[api.myId]) || [];
    if (C.selectedSlot != null && C.selectedSlot >= myTray.length) C.selectedSlot = null;

    if (s.phase === 'lobby') {
      const roles = api.players.map((p) => {
        const sts = ((s.stations && s.stations[p.id]) || []).map((k) => `${STATIONS[k].emoji}${STATIONS[k].name}`).join(' · ');
        return `<div class="ck-role-row"><span>${api.escape(p.avatar)} ${api.escape(p.name)}${p.id === api.myId ? ' (나)' : ''}</span><span style="color:#fcd34d;font-weight:700;">${sts || '-'}</span></div>`;
      }).join('');
      const recipes = RECIPE_KEYS.map((k) => `<div class="ck-recipe-item"><div class="ck-recipe-name">${RECIPES[k].emoji} ${RECIPES[k].name} <span style="color:#34d399;font-size:.74rem;">+${RECIPES[k].basePts}</span></div><div class="ck-recipe-desc">${RECIPES[k].hint}</div></div>`).join('');
      root.innerHTML = `<div class="ck-banner">
        <div style="font-size:2.4rem;">🍳👨‍🍳👩‍🍳</div>
        <h2 style="margin:0;font-size:1.3rem;">협동 한식 주방</h2>
        <div class="hint-text" style="margin:0;">각자 맡은 구역에서 요리하고<br>재료를 가족 폰으로 넘겨 주문을 완성하세요! (120초)</div>
        <div class="ck-recipe-list">${recipes}</div>
        <div style="width:100%;display:flex;flex-direction:column;gap:5px;margin-top:4px;"><div class="ck-st-sub" style="text-align:left;">이번 판 역할 분담</div>${roles}</div>
        ${api.isHost ? '<button type="button" class="btn btn-primary btn-lg mt-12" data-act="start">🔥 주방 오픈하기!</button>' : '<p class="status-text mt-12">방장이 주방을 열면 시작돼요 ⏳</p>'}
      </div>`;
      return;
    }

    if (s.phase === 'countdown') {
      const mySts = ((s.stations && s.stations[api.myId]) || []).map((k) => `${STATIONS[k].emoji} ${STATIONS[k].name}`).join(' + ');
      root.innerHTML = `<div class="ck-banner" style="padding:32px 16px;">
        <div class="ck-st-sub" style="font-size:.95rem;">내 담당 구역</div>
        <div style="font-size:1.35rem;font-weight:900;color:#fcd34d;">${mySts || '주방 보조'}</div>
        <div class="ck-big-cd">${s.countdown}</div>
        <div class="hint-text">쟁반 재료를 터치하고 가족 버튼을 누르면 전달돼요!</div>
      </div>`;
      return;
    }

    if (s.phase === 'result') {
      const stars = s.stars || 1;
      const title = stars === 3 ? '🏆 전설의 미슐랭 가족 셰프!' : stars === 2 ? '🎉 호흡 척척 환상의 주방!' : '💪 열정 가득 새싹 주방팀!';
      root.innerHTML = `<div class="ck-banner">
        <div class="ck-stars">${'⭐'.repeat(stars) + '☆'.repeat(3 - stars)}</div>
        <h2 style="margin:0;font-size:1.26rem;">${title}</h2>
        <div style="color:#6ee7b7;font-weight:800;font-size:.95rem;">가족 전원 점수판 +${stars}점 획득!</div>
        <div class="ck-stat-grid">
          <div class="ck-stat-box"><div class="ck-stat-val">${s.score}</div><div class="ck-stat-lbl">팀 점수</div></div>
          <div class="ck-stat-box"><div class="ck-stat-val">${s.served}개</div><div class="ck-stat-lbl">서빙 완료</div></div>
          <div class="ck-stat-box"><div class="ck-stat-val">${s.maxCombo}연속</div><div class="ck-stat-lbl">최고 콤보</div></div>
        </div>
        <div class="hint-text">목표: ⭐⭐ 500점 · ⭐⭐⭐ 900점 (놓친 주문: ${s.missed}개)</div>
        ${api.isHost ? '<button type="button" class="btn btn-accent btn-lg mt-12" data-act="start">🔄 역할 바꿔서 한 판 더!</button>' : '<p class="status-text mt-12">방장이 다음 라운드를 시작하면 시작돼요</p>'}
      </div>`;
      return;
    }

    const mySts = (s.stations && s.stations[api.myId]) || [];
    const players = api.players;
    const isSolo = players.length <= 1;

    const hudHtml = `<div class="ck-hud"><div class="ck-hud-item ck-timer ${s.timeLeft <= 15 ? 'urgent' : ''}" data-hud="timer">⏱️ ${fmtTime(s.timeLeft)}</div><div class="ck-hud-item ck-score" data-hud="score">⭐ ${s.score}점</div><div class="ck-hud-item"><span style="font-size:.84rem;color:#cbd5e1;">🍽️ ${s.served}</span>${s.combo >= 2 ? `<span class="ck-combo">🔥x${s.combo}</span>` : ''}</div></div>`;

    const ordersHtml = (!s.orders || !s.orders.length) ? '<div class="ck-order-empty">새 주문을 기다리는 중...</div>' : s.orders.map((o) => {
      const r = RECIPES[o.dish] || { emoji: '🍽️', name: o.dish, hint: '' };
      const ratio = o.max > 0 ? Math.max(0, o.left / o.max) : 0;
      const cls = ratio < 0.25 ? 'ck-order crit' : ratio < 0.5 ? 'ck-order warn' : 'ck-order';
      return `<div class="${cls}" data-order-box="${o.id}"><div class="ck-order-top"><span class="ck-order-title">${r.emoji} ${r.name}</span><span class="ck-order-sec" data-order-sec="${o.id}">${Math.ceil(o.left)}s</span></div><div class="ck-order-hint">${r.hint}</div><div class="ck-bar-bg"><div class="ck-bar" data-order-bar="${o.id}" style="width:${Math.round(ratio * 100)}%;background:${barColor(ratio)};"></div></div></div>`;
    }).join('');

    const stationsHtml = isSolo
      ? `<div class="ck-stations">${renderStationCard(api, C, 'pantry', s, true)}<div class="ck-stations solo-mid">${renderStationCard(api, C, 'prep', s, true)}${renderStationCard(api, C, 'stove', s, true)}</div>${renderStationCard(api, C, 'serve', s, true)}</div>`
      : `<div class="ck-stations">${mySts.map((k) => renderStationCard(api, C, k, s, false)).join('')}</div>`;

    const selActive = C.selectedSlot != null && C.selectedSlot < myTray.length;
    const selEmoji = selActive ? ((ITEMS[myTray[C.selectedSlot]] || {}).emoji || '') : '';
    const slotsHtml = [0, 1, 2, 3].map((i) => {
      const k = myTray[i];
      if (!k || !ITEMS[k]) return '<div class="ck-slot empty"><span class="ck-slot-nm">빈 칸</span></div>';
      const it = ITEMS[k];
      const cls = ['ck-slot', it.dish ? 'dish' : '', C.selectedSlot === i ? 'selected' : '', C.flashSlot === i ? 'flash' : ''].filter(Boolean).join(' ');
      return `<button type="button" class="${cls}" data-act="slot" data-idx="${i}"><span class="ck-slot-em">${it.emoji}</span><span class="ck-slot-nm">${it.name}</span></button>`;
    }).join('');

    const trayHtml = `<div class="ck-tray-card"><div class="ck-st-head"><span>🍱 내 쟁반 (${myTray.length}/${MAX_TRAY})</span>${selActive ? '<button type="button" class="ck-mini-btn" data-act="trash" style="color:#fca5a5;border-color:rgba(239,68,68,.45);">🗑️ 버리기</button>' : '<span class="ck-st-sub">재료 터치 → 구역/가족에게 전달</span>'}</div><div class="ck-tray-grid">${slotsHtml}</div></div>`;

    const others = players.filter((p) => p.id !== api.myId);
    const passHtml = others.length ? `<div class="ck-pass-card ${selActive ? 'active' : ''}"><div class="ck-st-head"><span>${selActive ? '👉 넘길 가족을 터치하세요!' : '🤝 가족에게 재료 넘기기'}</span><span class="ck-st-sub">${selActive ? `${selEmoji} 선택됨` : '먼저 쟁반 선택'}</span></div><div class="ck-pass-row">${others.map((p) => {
      const cnt = ((s.trays && s.trays[p.id]) || []).length;
      const pSts = ((s.stations && s.stations[p.id]) || []).map((k) => STATIONS[k].emoji).join('');
      return `<button type="button" class="ck-peer-btn ${selActive ? 'ready-target' : ''}" data-act="pass" data-pid="${api.escape(p.id)}" style="border-color:${api.colorOf(p.id)};"><span class="ck-peer-top">${api.escape(p.avatar)} ${api.escape(p.name)}</span><span class="ck-peer-sub">${pSts} (${cnt}/${MAX_TRAY})</span></button>`;
    }).join('')}</div></div>` : '';

    root.innerHTML = `${hudHtml}<div class="ck-orders">${ordersHtml}</div>${stationsHtml}${trayHtml}${passHtml}`;
    C.flashSlot = null;
  }

  function applyTick(C, msg) {
    const root = C.body;
    if (!root || !C.state || C.state.phase !== 'playing') return;
    C.state.timeLeft = msg.timeLeft;
    const tEl = root.querySelector('[data-hud="timer"]');
    if (tEl) { tEl.textContent = `⏱️ ${fmtTime(msg.timeLeft)}`; tEl.classList.toggle('urgent', msg.timeLeft <= 15); }

    (msg.orders || []).forEach((o) => {
      const local = (C.state.orders || []).find((x) => x.id === o.id);
      if (local) local.left = o.left;
      const ratio = o.max > 0 ? Math.max(0, o.left / o.max) : 0;
      const secEl = root.querySelector(`[data-order-sec="${o.id}"]`);
      const barEl = root.querySelector(`[data-order-bar="${o.id}"]`);
      const boxEl = root.querySelector(`[data-order-box="${o.id}"]`);
      if (secEl) secEl.textContent = `${Math.ceil(o.left)}s`;
      if (barEl) { barEl.style.width = `${Math.round(ratio * 100)}%`; barEl.style.background = barColor(ratio); }
      if (boxEl) { boxEl.classList.toggle('warn', ratio < 0.5 && ratio >= 0.25); boxEl.classList.toggle('crit', ratio < 0.25); }
    });

    (msg.stoves || []).forEach((b, idx) => {
      if (C.state.stoves && C.state.stoves[idx]) C.state.stoves[idx].elapsed = b.elapsed;
      const barEl = root.querySelector(`[data-stove-bar="${idx}"]`);
      if (barEl && b.duration > 0) {
        const ratio = Math.min(1, b.elapsed / b.duration);
        barEl.style.width = `${Math.round(ratio * 100)}%`;
        if (b.state === 'ready') {
          barEl.style.background = ratio > 0.45 ? '#ef4444' : '#10b981';
          const box = root.querySelector(`[data-burner-box="${idx}"]`);
          const txt = root.querySelector(`[data-stove-txt="${idx}"]`);
          if (box && ratio > 0.45 && !box.classList.contains('burning')) {
            box.classList.remove('ready'); box.classList.add('burning');
            if (txt) txt.textContent = '🔥 곧 타요! 꺼내기!';
          }
        }
      }
    });
  }

  function showPop(api, C, text, bg) {
    if (C.popEl) { try { C.popEl.remove(); } catch (_) {} }
    const el = document.createElement('div');
    el.className = 'ck-fx-pop';
    if (bg) el.style.background = bg;
    el.textContent = text;
    document.body.appendChild(el);
    C.popEl = el;
    api.timeout(() => { if (C.popEl === el) { try { el.remove(); } catch (_) {} C.popEl = null; } }, 1500);
  }

  function handleFx(api, C, msg) {
    switch (msg.kind) {
      case 'cd': api.tone(440, 0.1, 'sine', 0.12); break;
      case 'go': api.tone(880, 0.22, 'triangle', 0.16); showPop(api, C, '🔥 요리 시작!!', 'rgba(245,158,11,0.95)'); break;
      case 'grab': api.tone(520, 0.05, 'sine', 0.08); break;
      case 'trash': api.tone(240, 0.08, 'sine', 0.08); break;
      case 'sizzle': api.tone(360, 0.1, 'triangle', 0.1); break;
      case 'prep': api.tone(620, 0.08, 'triangle', 0.12); break;
      case 'prep_done': api.tone(720, 0.08, 'triangle', 0.12); api.timeout(() => api.tone(920, 0.11, 'triangle', 0.12), 80); break;
      case 'boiled': api.tone(780, 0.09, 'sine', 0.12); break;
      case 'cooked': api.tone(880, 0.09, 'triangle', 0.13); api.timeout(() => api.tone(1100, 0.12, 'triangle', 0.13), 90); break;
      case 'burnt': api.buzzer(); api.toast('💨 화구 요리가 타버렸어요!', 1800); break;
      case 'pass': {
        const it = ITEMS[msg.item] || { emoji: '📦', name: '재료' };
        if (msg.to === api.myId) {
          api.tone(740, 0.09, 'triangle', 0.13);
          const fromP = api.player(msg.from);
          C.flashSlot = typeof msg.slotIdx === 'number' ? msg.slotIdx : null;
          api.toast(`${fromP ? fromP.avatar + ' ' + fromP.name : '가족'} → ${it.emoji} ${it.name} 도착!`, 1400);
        } else if (msg.from === api.myId) api.tone(500, 0.06, 'sine', 0.09);
        break;
      }
      case 'served': {
        api.fanfare();
        const r = RECIPES[msg.dish] || { emoji: '🍽️', name: '요리' };
        showPop(api, C, `${r.emoji} ${r.name} 서빙! +${msg.pts}점${msg.tip > 0 ? ` (팁 +${msg.tip})` : ''}`);
        break;
      }
      case 'expired': {
        api.buzzer();
        const r = RECIPES[msg.dish] || { emoji: '⏰', name: '주문' };
        showPop(api, C, `⏰ ${r.name} 시간 초과 (-30점)`, 'rgba(239,68,68,0.94)');
        break;
      }
      case 'urg': api.tone(msg.sec <= 3 ? 680 : 500, 0.06, 'sine', 0.09); break;
      case 'finish': api.fanfare(); break;
    }
  }

  // ==================== REGISTER GAME ====================
  window.registerGame({
    id: 'cooking',
    title: '협동 요리',
    emoji: '🍳',
    desc: '폰끼리 협동 주방',
    minPlayers: 1,

    hostStart(api, H) {
      H.rev = 0; H.roundNum = 0; H.phase = 'lobby'; H.countdown = 3;
      H.timeLeft = ROUND_SEC; H.score = 0; H.served = 0; H.missed = 0;
      H.combo = 0; H.maxCombo = 0; H.stars = 0; H.orders = [];
      H.prep = { items: [], stage: 'idle', dish: null };
      H.stoves = [makeBurner(), makeBurner()];
      H.stations = assignStations(api.players, 0);
      H.trays = {};
      api.players.forEach((p) => { H.trays[p.id] = []; });
      broadcastState(api, H);
    },

    hostInput(api, H, senderId, data) { handleHostAction(api, H, senderId, data); },
    hostStop(api, H) { stopHostTimers(H); },

    hostPlayerJoined(api, H, playerId) {
      if (!H.trays) H.trays = {};
      if (!H.stations) H.stations = {};
      H.trays[playerId] = [];
      if (H.phase === 'lobby' || H.phase === 'result') {
        H.stations = assignStations(api.players, Math.max(0, (H.roundNum || 1) - 1));
      } else {
        let pick = 'pantry', best = Infinity;
        STATION_KEYS.forEach((st) => {
          const c = Object.values(H.stations).filter((arr) => arr.includes(st)).length;
          if (c < best) { best = c; pick = st; }
        });
        H.stations[playerId] = [pick];
      }
      broadcastState(api, H);
    },

    hostPlayerLeft(api, H, playerId) {
      if (H.trays) delete H.trays[playerId];
      if (H.stations) delete H.stations[playerId];
      if (H.phase === 'lobby' || H.phase === 'result') {
        H.stations = assignStations(api.players, Math.max(0, (H.roundNum || 1) - 1));
      } else ensureStationCoverage(api, H);
      broadcastState(api, H);
    },

    clientEnter(api, C) {
      C.state = null; C.selectedSlot = null; C.flashSlot = null; C.popEl = null;
      const style = document.createElement('style');
      style.textContent = CSS;
      api.root.appendChild(style);
      const wrap = document.createElement('div');
      wrap.className = 'ck-wrap fg-noselect';
      api.root.appendChild(wrap);
      C.body = wrap;

      api.listen(wrap, 'click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'start') { api.send({ t: 'start' }); return; }
        if (act === 'pantry') { api.send({ t: 'pantry_take', item: btn.dataset.item }); return; }
        if (act === 'slot') {
          const idx = Number(btn.dataset.idx);
          C.selectedSlot = C.selectedSlot === idx ? null : idx;
          api.tone(480, 0.04, 'sine', 0.07);
          renderFull(api, C);
          return;
        }
        if (act === 'trash' && C.selectedSlot != null) {
          const idx = C.selectedSlot; C.selectedSlot = null;
          api.send({ t: 'trash_item', slotIdx: idx });
          return;
        }
        if (act === 'pass') {
          if (C.selectedSlot == null) { api.toast('먼저 내 쟁반에서 넘길 재료를 터치하세요!', 1400); return; }
          const idx = C.selectedSlot; C.selectedSlot = null;
          api.send({ t: 'pass_item', slotIdx: idx, targetId: btn.dataset.pid });
          return;
        }
        if (act === 'prep_zone') {
          const p = C.state && C.state.prep;
          const canAct = p && (p.stage === 'rolled' || p.stage === 'ready' ||
            (p.stage === 'idle' && (hasAll(p.items, GIMBAP_ING) || hasAll(p.items, BIBIM_ING))));
          if (canAct) { api.send({ t: 'prep_action' }); return; }
          if (C.selectedSlot != null) {
            const idx = C.selectedSlot; C.selectedSlot = null;
            api.send({ t: 'prep_add', slotIdx: idx });
          } else api.toast('쟁반에서 재료를 먼저 선택하세요!', 1300);
          return;
        }
        if (act === 'prep_action') { api.send({ t: 'prep_action' }); return; }
        if (act === 'prep_clear') { api.send({ t: 'prep_clear' }); return; }
        if (act === 'stove_clear') { e.stopPropagation(); api.send({ t: 'stove_clear', burner: Number(btn.dataset.burner) }); return; }
        if (act === 'stove') {
          const idx = C.selectedSlot; C.selectedSlot = null;
          api.send({ t: 'stove_tap', burner: Number(btn.dataset.burner), slotIdx: idx });
          return;
        }
        if (act === 'serve') {
          const idx = C.selectedSlot; C.selectedSlot = null;
          api.send({ t: 'serve_dish', slotIdx: idx });
        }
      });
    },

    clientMessage(api, C, data) {
      if (!data) return;
      if (data.t === 'state') { C.state = data; renderFull(api, C); }
      else if (data.t === 'tick') applyTick(C, data);
      else if (data.t === 'fx') handleFx(api, C, data);
      else if (data.t === 'notice') { if (data.bad) api.buzzer(); api.toast(data.msg, 1700); }
    },

    clientLeave(api, C) {
      if (C.popEl) { try { C.popEl.remove(); } catch (_) {} C.popEl = null; }
    }
  });
})();
