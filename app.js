(() => {
  'use strict';

  const MQTT_PREFIX = 'fg20261225/kimhchul/';
  const MQTT_BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ];

  // ==================== APP STATE ====================
  const state = {
    isHost: false,
    myId: '',
    myName: '',
    myAvatar: '🧔',
    roomCode: '',
    brokerIdx: 0,
    mqtt: null,
    joined: false,
    lastSeen: {},         // Host -> { playerId: timestamp }
    soundOn: true,
    players: [],          // [{ id, name, avatar, score, isHost }]
    screen: 'home',       // home | lobby | liar | reaction | balance | draw | plugin

    // Game states (synced from host)
    liar: null,
    reaction: null,
    balance: null,
    draw: null
  };

  // Local transient UI states
  let toastTimer = null;
  let netHeartbeatTimer = null;
  let netJoinRetryTimer = null;
  let netJoinTimeout = null;
  let liarTimerInterval = null;
  let reactionGoTime = 0;
  let reactionWaitTimeout = null;
  let drawHostTimer = null;
  let drawUiTimer = null;
  let balanceUsedIndices = [];
  let drawUsedWords = [];
  let drawTurnIndex = 0;

  // ==================== DOM HELPERS ====================
  const $ = (id) => document.getElementById(id);
  const qs = (sel) => document.querySelector(sel);
  const qsa = (sel) => Array.from(document.querySelectorAll(sel));

  function showToast(msg, ms = 2200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  function showScreen(name) {
    state.screen = name;
    qsa('.screen').forEach((s) => s.classList.remove('active'));
    const target = $('screen-' + name);
    if (target) target.classList.add('active');
    $('top-bar').classList.toggle('hidden', name === 'home');
    qsa('.host-only').forEach((el) => {
      el.classList.toggle('hidden', !state.isHost);
    });
  }

  // ==================== SOUND (Web Audio API) ====================
  let audioCtx = null;
  function playTone(freq, duration = 0.12, type = 'sine', vol = 0.12) {
    if (!state.soundOn) return;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      gain.gain.setValueAtTime(vol, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch (_) {}
  }

  function playFanfare() {
    playTone(523.25, 0.12, 'triangle', 0.14);
    setTimeout(() => playTone(659.25, 0.12, 'triangle', 0.14), 110);
    setTimeout(() => playTone(783.99, 0.25, 'triangle', 0.16), 220);
  }

  function playBuzzer() {
    playTone(180, 0.25, 'sawtooth', 0.1);
  }

  // ==================== NETWORKING (MQTT over WSS Relay) ====================
  function randomCode() {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  function randomHex(len = 8) {
    let s = '';
    for (let i = 0; i < len; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s;
  }

  function topicToHost(code) { return `${MQTT_PREFIX}${code}/toHost`; }
  function topicFromHost(code) { return `${MQTT_PREFIX}${code}/fromHost`; }
  function topicToPlayer(code, pid) { return `${MQTT_PREFIX}${code}/to/${pid}`; }
  function topicDraw(code) { return `${MQTT_PREFIX}${code}/draw`; }

  let lastSnapPubAt = 0;
  let lastSnapPhase = null;
  let lastInputPubAt = 0;
  let pendingInputMsg = null;
  let pendingInputTimer = null;

  function classifyBroadcast(msg) {
    if (!msg) return 'critical';
    if (msg.type === 'HOST_PING') return 'fast';
    if (msg.type === 'DRAW_STROKE' || msg.type === 'DRAW_STROKES') return 'fast';
    if (msg.type === 'GAME_MSG' && activePlugin !== 'yut' && msg.data && typeof msg.data === 'object') {
      const d = msg.data;
      const t = d.t;
      if (t === 's' || t === 'st' || t === 'snap' || t === 'state' || t === 'tick' || t === 'boards') {
        const ph = (typeof d.phase === 'string') ? d.phase : (typeof d.ph === 'string' ? d.ph : null);
        if ((ph !== null && ph !== lastSnapPhase) || d.m || d.snap) {
          if (ph !== null) lastSnapPhase = ph;
          return 'critical';
        }
        if (d.hk || (Array.isArray(d.ev) && d.ev.length > 0)) {
          return 'fast';
        }
        return 'snap';
      }
    }
    return 'critical';
  }

  function isVolatileInput(msg) {
    if (!msg) return false;
    if (msg.type === 'PING' || msg.type === 'DRAW_STROKE' || msg.type === 'DRAW_STROKES') return true;
    if (msg.type === 'GAME_INPUT' && msg.data && typeof msg.data === 'object') {
      const t = msg.data.t;
      if (t === 'in' || t === 'board') return true;
      if (t === 'move' && activePlugin === 'hockey') return true;
    }
    return false;
  }

  function mqttPub(topic, obj, qos = 0) {
    if (!state.mqtt || !state.mqtt.connected) return;
    try {
      state.mqtt.publish(topic, JSON.stringify(obj), { qos });
    } catch (_) {}
  }

  function stopNetwork() {
    clearInterval(netHeartbeatTimer);
    clearInterval(netJoinRetryTimer);
    clearTimeout(netJoinTimeout);
    clearTimeout(pendingInputTimer);
    netHeartbeatTimer = null;
    netJoinRetryTimer = null;
    netJoinTimeout = null;
    pendingInputTimer = null;
    pendingInputMsg = null;
    lastSnapPhase = null;
    if (state.mqtt) {
      try { state.mqtt.end(true); } catch (_) {}
      state.mqtt = null;
    }
    state.joined = false;
    state.lastSeen = {};
  }

  function setConnDot(online) {
    const dot = $('conn-dot');
    if (!dot) return;
    dot.classList.toggle('online', !!online);
    dot.classList.toggle('offline', !online);
  }

  function sendToHost(msg) {
    if (state.isHost) {
      handleHostMessage(state.myId, msg);
      return;
    }
    if (!state.mqtt || !state.mqtt.connected) return;
    if (!isVolatileInput(msg)) {
      mqttPub(topicToHost(state.roomCode), { s: state.myId, m: msg }, 1);
      return;
    }
    const now = performance.now();
    const wait = 45 - (now - lastInputPubAt);
    if (wait <= 0) {
      lastInputPubAt = now;
      pendingInputMsg = null;
      clearTimeout(pendingInputTimer);
      pendingInputTimer = null;
      mqttPub(topicToHost(state.roomCode), { s: state.myId, m: msg }, 0);
    } else {
      pendingInputMsg = msg;
      if (!pendingInputTimer) {
        pendingInputTimer = setTimeout(() => {
          pendingInputTimer = null;
          if (pendingInputMsg && state.mqtt && state.mqtt.connected) {
            const toSend = pendingInputMsg;
            pendingInputMsg = null;
            lastInputPubAt = performance.now();
            mqttPub(topicToHost(state.roomCode), { s: state.myId, m: toSend }, 0);
          }
        }, wait);
      }
    }
  }

  function broadcast(msg) {
    if (!state.isHost) return;
    const cls = classifyBroadcast(msg);
    if (cls === 'snap') {
      const now = performance.now();
      if (now - lastSnapPubAt >= 50) {
        lastSnapPubAt = now;
        mqttPub(topicFromHost(state.roomCode), msg, 0);
      }
    } else if (cls === 'fast') {
      lastSnapPubAt = performance.now();
      mqttPub(topicFromHost(state.roomCode), msg, 0);
    } else {
      mqttPub(topicFromHost(state.roomCode), msg, 1);
    }
    handleClientMessage(msg);
  }

  function sendToPlayer(playerId, msg) {
    if (playerId === state.myId) {
      handleClientMessage(msg);
    } else if (state.isHost) {
      const cls = classifyBroadcast(msg);
      mqttPub(topicToPlayer(state.roomCode, playerId), msg, cls === 'critical' ? 1 : 0);
    }
  }

  function syncPlayers() {
    broadcast({ type: 'PLAYERS', players: state.players });
  }

  function hostRemovePlayer(pid) {
    const left = state.players.find((p) => p.id === pid);
    if (!left) return;
    delete state.lastSeen[pid];
    state.players = state.players.filter((p) => p.id !== pid);
    showToast(`${left.name}님이 나갔어요`);
    syncPlayers();
    if (activePlugin) {
      const ld = pluginDefs[activePlugin];
      if (ld && ld.hostPlayerLeft) {
        safeCall(() => ld.hostPlayerLeft(gameApi, pluginH, pid));
      }
    }
  }

  function connectHostBroker(brokerIdx) {
    stopNetwork();
    state.brokerIdx = brokerIdx;
    const brokerUrl = MQTT_BROKERS[brokerIdx];
    const code = state.roomCode;
    const myId = state.myId;

    const client = window.mqtt.connect(brokerUrl, {
      clientId: 'fgh_' + myId + '_' + randomHex(4),
      clean: true,
      keepalive: 25,
      reconnectPeriod: 1500,
      connectTimeout: 6000,
      will: {
        topic: topicFromHost(code),
        payload: JSON.stringify({ type: 'HOST_LEFT' }),
        qos: 0,
        retain: false
      }
    });
    state.mqtt = client;

    let openedOnce = false;
    netJoinTimeout = setTimeout(() => {
      if (!openedOnce) {
        if (brokerIdx + 1 < MQTT_BROKERS.length) {
          $('home-status').textContent = '예비 서버로 연결 중...';
          connectHostBroker(brokerIdx + 1);
        } else {
          stopNetwork();
          $('btn-create-room').disabled = false;
          $('home-status').textContent = '서버에 연결할 수 없어요. 인터넷 연결을 확인해 주세요.';
        }
      }
    }, 6500);

    client.on('connect', () => {
      clearTimeout(netJoinTimeout);
      setConnDot(true);
      client.subscribe([topicToHost(code), topicDraw(code)], { qos: 1 }, () => {
        if (!openedOnce) {
          openedOnce = true;
          state.joined = true;
          state.players = [{
            id: myId,
            name: state.myName,
            avatar: state.myAvatar,
            score: 0,
            isHost: true
          }];
          $('btn-create-room').disabled = false;
          $('home-status').textContent = '';
          enterLobby();
          playFanfare();

          clearInterval(netHeartbeatTimer);
          netHeartbeatTimer = setInterval(() => {
            if (!state.isHost || !state.mqtt || !state.mqtt.connected) return;
            mqttPub(topicFromHost(code), { type: 'HOST_PING', screen: state.screen });
            const now = Date.now();
            const stale = state.players
              .filter((p) => !p.isHost && state.lastSeen[p.id] && now - state.lastSeen[p.id] > 35000)
              .map((p) => p.id);
            stale.forEach((pid) => hostRemovePlayer(pid));
          }, 3000);
        } else {
          syncPlayers();
        }
      });
    });

    client.on('message', (topic, payloadBuf) => {
      let env;
      try { env = JSON.parse(payloadBuf.toString()); } catch (_) { return; }
      if (topic === topicDraw(code)) {
        if (env && env.f !== state.myId && Array.isArray(env.b)) {
          drawBatchOnCanvas(env.b);
        }
        return;
      }
      if (!env || !env.s || !env.m) return;
      const senderId = env.s;
      const data = env.m;
      if (senderId === state.myId) return;

      state.lastSeen[senderId] = Date.now();

      if (data.type === 'JOIN') {
        const exists = state.players.find((p) => p.id === senderId);
        if (!exists) {
          state.players.push({
            id: senderId,
            name: data.name || '가족',
            avatar: data.avatar || '🙂',
            score: 0,
            isHost: false
          });
          playTone(660, 0.1, 'sine', 0.12);
          showToast(`${data.avatar || ''} ${data.name || '가족'}님이 입장했어요!`);
        } else {
          exists.name = data.name || exists.name;
          exists.avatar = data.avatar || exists.avatar;
        }
        sendToPlayer(senderId, { type: 'JOIN_ACK', roomCode: code });
        syncPlayers();
        sendToPlayer(senderId, { type: 'SYNC_SCREEN', screen: state.screen });
        if (activePlugin) {
          sendToPlayer(senderId, { type: 'GAME_ENTER', game: activePlugin });
          const jd = pluginDefs[activePlugin];
          if (jd && jd.hostPlayerJoined) {
            safeCall(() => jd.hostPlayerJoined(gameApi, pluginH, senderId));
          }
        }
      } else if (data.type === 'PING') {
        if (!state.players.find((p) => p.id === senderId) && data.name) {
          state.players.push({
            id: senderId,
            name: data.name,
            avatar: data.avatar || '🙂',
            score: 0,
            isHost: false
          });
          syncPlayers();
        }
      } else if (data.type === 'LEAVE') {
        hostRemovePlayer(senderId);
      } else {
        handleHostMessage(senderId, data);
      }
    });

    client.on('offline', () => setConnDot(false));
    client.on('reconnect', () => setConnDot(false));
    client.on('error', () => setConnDot(false));
  }

  function createRoom() {
    if (!window.mqtt) {
      $('home-status').textContent = '네트워크 라이브러리를 불러오는 중이에요. 잠시 후 다시 눌러주세요.';
      return;
    }
    const name = $('input-name').value.trim() || '방장';
    state.myName = name;
    state.isHost = true;
    state.roomCode = randomCode();
    state.myId = 'h_' + randomHex(8);
    saveProfile();

    $('home-status').textContent = '방을 만드는 중...';
    $('btn-create-room').disabled = true;
    connectHostBroker(0);
  }

  function connectGuestBroker(brokerIdx, allowFallback) {
    stopNetwork();
    state.brokerIdx = brokerIdx;
    const brokerUrl = MQTT_BROKERS[brokerIdx];
    const code = state.roomCode;
    const myId = state.myId;

    const client = window.mqtt.connect(brokerUrl, {
      clientId: 'fgg_' + myId + '_' + randomHex(4),
      clean: true,
      keepalive: 25,
      reconnectPeriod: 1500,
      connectTimeout: 6000,
      will: {
        topic: topicToHost(code),
        payload: JSON.stringify({ s: myId, m: { type: 'LEAVE' } }),
        qos: 0,
        retain: false
      }
    });
    state.mqtt = client;

    const sendJoin = () => {
      mqttPub(topicToHost(code), {
        s: myId,
        m: { type: 'JOIN', name: state.myName, avatar: state.myAvatar }
      });
    };

    netJoinTimeout = setTimeout(() => {
      if (!state.joined) {
        if (allowFallback && brokerIdx + 1 < MQTT_BROKERS.length) {
          $('home-status').textContent = `방 #${code} 예비 서버에서 찾는 중...`;
          connectGuestBroker(brokerIdx + 1, true);
        } else {
          stopNetwork();
          $('btn-join-room').disabled = false;
          $('home-status').textContent = '방을 찾을 수 없어요. 방장 화면이 켜져 있는지와 4자리 코드를 확인해 주세요!';
        }
      }
    }, 6500);

    client.on('connect', () => {
      setConnDot(true);
      client.subscribe([topicFromHost(code), topicToPlayer(code, myId), topicDraw(code)], { qos: 1 }, () => {
        if (!state.joined) {
          sendJoin();
          clearInterval(netJoinRetryTimer);
          netJoinRetryTimer = setInterval(() => {
            if (state.joined) {
              clearInterval(netJoinRetryTimer);
              return;
            }
            sendJoin();
          }, 600);
        } else {
          mqttPub(topicToHost(code), {
            s: myId,
            m: { type: 'PING', name: state.myName, avatar: state.myAvatar }
          });
        }
      });
    });

    client.on('message', (topic, payloadBuf) => {
      let data;
      try { data = JSON.parse(payloadBuf.toString()); } catch (_) { return; }
      if (!data) return;

      if (topic === topicDraw(code)) {
        if (data.f !== state.myId && Array.isArray(data.b)) {
          drawBatchOnCanvas(data.b);
        }
        return;
      }

      if (data.type === 'HOST_PING') {
        setConnDot(true);
        if (state.joined && data.screen === 'lobby' && state.screen !== 'lobby') {
          clearAllTimers();
          showScreen('lobby');
        }
        return;
      }
      if (data.type === 'HOST_LEFT') {
        setConnDot(false);
        showToast('방장이 방을 나갔어요 😢', 3500);
        return;
      }

      if (!state.joined && (data.type === 'JOIN_ACK' || data.type === 'PLAYERS')) {
        state.joined = true;
        clearTimeout(netJoinTimeout);
        clearInterval(netJoinRetryTimer);
        $('btn-join-room').disabled = false;
        $('home-status').textContent = '';
        enterLobby();
        playFanfare();

        clearInterval(netHeartbeatTimer);
        netHeartbeatTimer = setInterval(() => {
          if (state.mqtt && state.mqtt.connected) {
            mqttPub(topicToHost(code), {
              s: myId,
              m: { type: 'PING', name: state.myName, avatar: state.myAvatar }
            });
          }
        }, 5000);
      }

      if (data.type !== 'JOIN_ACK') {
        handleClientMessage(data);
      }
    });

    client.on('offline', () => setConnDot(false));
    client.on('reconnect', () => setConnDot(false));
    client.on('error', () => setConnDot(false));
  }

  function joinRoom() {
    if (!window.mqtt) {
      $('home-status').textContent = '네트워크 라이브러리를 불러오는 중이에요. 잠시 후 다시 눌러주세요.';
      return;
    }
    const code = $('input-room-code').value.trim().replace(/\D/g, '');
    if (code.length !== 4) {
      showToast('4자리 방 코드를 입력해 주세요!');
      return;
    }
    const name = $('input-name').value.trim() || '가족';
    state.myName = name;
    state.isHost = false;
    state.roomCode = code;
    state.myId = 'g_' + randomHex(8);
    saveProfile();

    const params = new URLSearchParams(window.location.search);
    const bParam = Number(params.get('b'));
    const startBroker = (bParam >= 0 && bParam < MQTT_BROKERS.length && params.get('b') !== null) ? bParam : 0;

    $('home-status').textContent = `방 #${code}에 연결하는 중...`;
    $('btn-join-room').disabled = true;
    connectGuestBroker(startBroker, true);
  }

  function leaveRoom() {
    if (!confirm('방에서 나갈까요?')) return;
    if (state.mqtt && state.mqtt.connected && state.roomCode) {
      if (state.isHost) {
        mqttPub(topicFromHost(state.roomCode), { type: 'HOST_LEFT' });
      } else {
        mqttPub(topicToHost(state.roomCode), { s: state.myId, m: { type: 'LEAVE' } });
      }
    }
    clearAllTimers();
    stopNetwork();
    state.players = [];
    state.isHost = false;
    state.roomCode = '';
    showScreen('home');
  }

  function clearAllTimers() {
    exitPlugin();
    clearInterval(liarTimerInterval);
    clearTimeout(reactionWaitTimeout);
    clearInterval(drawHostTimer);
    clearInterval(drawUiTimer);
    clearTimeout(drawFlushTimer);
    drawFlushTimer = null;
    drawOutQueue = [];
    clearTimeout(pendingInputTimer);
    pendingInputTimer = null;
    pendingInputMsg = null;
  }

  function getJoinUrl() {
    const extra = state.brokerIdx > 0 ? `&b=${state.brokerIdx}` : '';
    return `${window.location.origin}${window.location.pathname}?room=${state.roomCode}${extra}`;
  }

  // ==================== LOBBY ====================
  function enterLobby() {
    $('top-room-badge').textContent = `방 #${state.roomCode}`;
    $('lobby-room-code').textContent = state.roomCode;
    $('conn-dot').classList.add('online');
    $('conn-dot').classList.remove('offline');

    // Generate QR code
    const qrBox = $('qr-container');
    qrBox.innerHTML = '';
    const joinUrl = getJoinUrl();
    if (window.QRCode) {
      new QRCode(qrBox, {
        text: joinUrl,
        width: 148,
        height: 148,
        colorDark: '#0f172a',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });
    }

    $('host-game-picker').classList.toggle('hidden', !state.isHost);
    $('host-plugin-picker').classList.toggle('hidden', !state.isHost || Object.keys(pluginDefs).length === 0);
    $('guest-wait-msg').classList.toggle('hidden', state.isHost);
    showScreen('lobby');
    renderPlayers();
  }

  function renderPlayers() {
    $('player-count').textContent = state.players.length;
    const ul = $('lobby-player-list');
    ul.innerHTML = '';
    state.players.forEach((p) => {
      const li = document.createElement('li');
      li.className = 'player-item';
      li.innerHTML = `
        <div class="player-left">
          <span class="player-avatar">${escapeHtml(p.avatar)}</span>
          <span>${escapeHtml(p.name)}${p.id === state.myId ? ' (나)' : ''}</span>
        </div>
        <div>
          ${p.isHost ? '<span class="host-tag">방장</span>' : ''}
          <span style="margin-left:6px;color:#fcd34d;font-weight:800;">${p.score}점</span>
        </div>
      `;
      ul.appendChild(li);
    });
    renderScoreboard();
  }

  function renderScoreboard() {
    const list = $('scoreboard-list');
    list.innerHTML = '';
    const sorted = [...state.players].sort((a, b) => b.score - a.score);
    sorted.forEach((p, i) => {
      const medal = i === 0 ? '👑' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}위`;
      const li = document.createElement('li');
      li.className = 'rank-item';
      li.innerHTML = `
        <span>${medal} ${escapeHtml(p.avatar)} ${escapeHtml(p.name)}</span>
        <span class="rank-val">${p.score}점</span>
      `;
      list.appendChild(li);
    });
  }

  function addScore(playerId, delta) {
    const p = state.players.find((x) => x.id === playerId);
    if (p) p.score += delta;
  }

  // ==================== HOST MESSAGE ROUTER ====================
  function handleHostMessage(senderId, msg) {
    if (!state.isHost || !msg) return;

    if (msg.type === 'GAME_INPUT') {
      if (!activePlugin || msg.game !== activePlugin) return;
      const def = pluginDefs[activePlugin];
      if (def && def.hostInput) {
        safeCall(() => def.hostInput(gameApi, pluginH, senderId, msg.data));
      }
      return;
    }

    switch (msg.type) {
      case 'LIAR_VOTE': {
        if (!state.liar || state.liar.phase !== 'vote') return;
        state.liar.votes[senderId] = msg.targetId;
        const count = Object.keys(state.liar.votes).length;
        broadcast({ type: 'LIAR_VOTE_PROGRESS', count, total: state.players.length });
        if (count >= state.players.length) {
          finishLiarVote();
        }
        break;
      }

      case 'REACTION_TAP': {
        if (!state.reaction) return;
        if (state.reaction.phase !== 'go' && !(state.reaction.phase === 'wait' && msg.foul)) return;
        if (state.reaction.results[senderId]) return;
        state.reaction.results[senderId] = {
          ms: msg.ms,
          foul: !!msg.foul
        };
        broadcast({ type: 'REACTION_UPDATE', results: state.reaction.results });
        if (Object.keys(state.reaction.results).length >= state.players.length) {
          clearTimeout(reactionWaitTimeout);
          finishReactionRound();
        }
        break;
      }

      case 'BALANCE_PICK': {
        if (!state.balance || state.balance.revealed) return;
        state.balance.picks[senderId] = msg.choice;
        const count = Object.keys(state.balance.picks).length;
        broadcast({ type: 'BALANCE_PROGRESS', count, total: state.players.length });
        if (count >= state.players.length) {
          revealBalance();
        }
        break;
      }

      case 'DRAW_STROKE': {
        if (!state.draw || state.draw.drawerId !== senderId) return;
        broadcast({ type: 'DRAW_STROKE', stroke: msg.stroke });
        break;
      }

      case 'DRAW_CLEAR': {
        if (!state.draw || state.draw.drawerId !== senderId) return;
        broadcast({ type: 'DRAW_CLEAR' });
        break;
      }

      case 'DRAW_GUESS': {
        if (!state.draw || state.draw.solved) return;
        const guesser = state.players.find((p) => p.id === senderId);
        if (!guesser || senderId === state.draw.drawerId) return;
        const cleanGuess = (msg.text || '').replace(/\s+/g, '').toLowerCase();
        const cleanAnswer = state.draw.word.replace(/\s+/g, '').toLowerCase();
        if (cleanGuess && cleanGuess === cleanAnswer) {
          state.draw.solved = true;
          clearInterval(drawHostTimer);
          addScore(senderId, 3);
          addScore(state.draw.drawerId, 2);
          syncPlayers();
          broadcast({
            type: 'DRAW_SOLVED',
            winnerName: guesser.name,
            winnerAvatar: guesser.avatar,
            word: state.draw.word
          });
        } else {
          broadcast({
            type: 'DRAW_CHAT',
            name: guesser.name,
            avatar: guesser.avatar,
            text: msg.text
          });
        }
        break;
      }
    }
  }

  // ==================== CLIENT MESSAGE ROUTER ====================
  function handleClientMessage(msg) {
    if (!msg) return;

    switch (msg.type) {
      case 'PLAYERS':
        state.players = msg.players;
        renderPlayers();
        break;

      case 'SYNC_SCREEN':
        if (msg.screen === 'lobby') {
          clearAllTimers();
          showScreen('lobby');
        }
        break;

      case 'BACK_LOBBY':
        clearAllTimers();
        showScreen('lobby');
        break;

      // ---- PLUGIN GAMES ----
      case 'GAME_ENTER':
        enterPlugin(msg.game);
        break;

      case 'GAME_MSG': {
        if (!activePlugin || msg.game !== activePlugin) return;
        const def = pluginDefs[activePlugin];
        if (def && def.clientMessage) {
          safeCall(() => def.clientMessage(gameApi, pluginC, msg.data));
        }
        break;
      }

      // ---- LIAR ----
      case 'LIAR_OPEN':
        clearAllTimers();
        showScreen('liar');
        $('liar-setup').classList.toggle('hidden', !state.isHost);
        $('liar-play').classList.add('hidden');
        $('liar-vote').classList.add('hidden');
        $('liar-result').classList.add('hidden');
        if (!state.isHost) {
          showToast('방장이 라이어 주제를 고르고 있어요...');
        }
        break;

      case 'LIAR_START':
        renderLiarPlay(msg);
        break;

      case 'LIAR_VOTE_START':
        renderLiarVote();
        break;

      case 'LIAR_VOTE_PROGRESS':
        $('liar-vote-progress').textContent = `투표 완료: ${msg.count} / ${msg.total}명`;
        break;

      case 'LIAR_RESULT':
        renderLiarResult(msg);
        break;

      case 'LIAR_FINAL':
        playFanfare();
        $('liar-result-banner').textContent = msg.banner;
        $('liar-guess-controls').classList.add('hidden');
        $('liar-next-controls').classList.toggle('hidden', !state.isHost);
        break;

      // ---- REACTION ----
      case 'REACTION_OPEN':
        clearAllTimers();
        showScreen('reaction');
        $('reaction-round-badge').textContent = `${msg.round} / ${msg.maxRounds} 라운드`;
        setReactionPad('idle', '⚡', '준비하세요!', '방장이 시작을 누르면 빨간불이 켜져요');
        $('reaction-results-card').classList.add('hidden');
        $('btn-reaction-start').disabled = false;
        $('btn-reaction-start').textContent = '라운드 시작!';
        break;

      case 'REACTION_WAIT':
        $('reaction-round-badge').textContent = `${msg.round} / ${msg.maxRounds} 라운드`;
        $('reaction-results-card').classList.add('hidden');
        $('btn-reaction-start').disabled = true;
        reactionGoTime = 0;
        setReactionPad('wait', '🔴', '기다리세요...', '아직 누르지 마세요!');
        playTone(330, 0.1, 'sine', 0.1);
        break;

      case 'REACTION_GO':
        reactionGoTime = performance.now();
        setReactionPad('go', '⚡', '지금 터치!!', '가장 빠르게 누르세요!');
        playTone(880, 0.14, 'triangle', 0.16);
        break;

      case 'REACTION_UPDATE':
        renderReactionResults(msg.results, false);
        break;

      case 'REACTION_ROUND_END':
        renderReactionResults(msg.results, true);
        playFanfare();
        if (state.isHost) {
          $('btn-reaction-start').disabled = false;
          $('btn-reaction-start').textContent = msg.isLast ? '새 게임 시작 ⚡' : '다음 라운드 시작 ⚡';
        }
        break;

      // ---- BALANCE ----
      case 'BALANCE_QUESTION':
        clearAllTimers();
        showScreen('balance');
        renderBalanceQuestion(msg);
        break;

      case 'BALANCE_PROGRESS':
        $('balance-progress').textContent = `선택 완료: ${msg.count} / ${msg.total}명`;
        break;

      case 'BALANCE_REVEAL':
        renderBalanceReveal(msg);
        break;

      // ---- DRAW ----
      case 'DRAW_ROUND':
        clearAllTimers();
        showScreen('draw');
        renderDrawRound(msg);
        break;

      case 'DRAW_STROKE':
        drawStrokeOnCanvas(msg.stroke);
        break;

      case 'DRAW_CLEAR':
        clearCanvasLocal();
        break;

      case 'DRAW_CHAT':
        appendDrawFeed(`${msg.avatar} ${msg.name}: ${msg.text}`, false);
        break;

      case 'DRAW_SOLVED':
        clearInterval(drawUiTimer);
        playFanfare();
        appendDrawFeed(`🎉 ${msg.winnerAvatar} ${msg.winnerName}님 정답! 제시어: [${msg.word}]`, true);
        showToast(`🎉 ${msg.winnerName}님 정답! (${msg.word})`, 3000);
        $('draw-word-badge').textContent = `정답: ${msg.word}`;
        $('draw-word-badge').classList.remove('hidden');
        break;

      case 'DRAW_TIMEOUT':
        clearInterval(drawUiTimer);
        playBuzzer();
        appendDrawFeed(`⏰ 시간 종료! 정답은 [${msg.word}] 였어요.`, true);
        $('draw-word-badge').textContent = `정답: ${msg.word}`;
        $('draw-word-badge').classList.remove('hidden');
        break;
    }
  }

  // ==================== 1. LIAR GAME LOGIC ====================
  let selectedLiarCategory = Object.keys(window.GAME_DATA.liarCategories)[0];

  function initLiarCategories() {
    const wrap = $('liar-categories');
    wrap.innerHTML = '';
    Object.keys(window.GAME_DATA.liarCategories).forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-btn' + (cat === selectedLiarCategory ? ' selected' : '');
      btn.textContent = cat;
      btn.onclick = () => {
        selectedLiarCategory = cat;
        qsa('.cat-btn').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        playTone(520, 0.06);
      };
      wrap.appendChild(btn);
    });
  }

  function hostStartLiarRound() {
    if (state.players.length < 2) {
      showToast('최소 2명(추천 3명 이상)이 필요해요!');
      return;
    }
    const words = window.GAME_DATA.liarCategories[selectedLiarCategory];
    const word = words[Math.floor(Math.random() * words.length)];
    const liarIdx = Math.floor(Math.random() * state.players.length);
    const liarId = state.players[liarIdx].id;
    const order = [...state.players].sort(() => Math.random() - 0.5).map((p) => `${p.avatar} ${p.name}`);

    state.liar = {
      phase: 'play',
      category: selectedLiarCategory,
      word,
      liarId,
      votes: {},
      order
    };

    state.players.forEach((p) => {
      const isLiar = p.id === liarId;
      sendToPlayer(p.id, {
        type: 'LIAR_START',
        category: selectedLiarCategory,
        isLiar,
        word: isLiar ? null : word,
        order
      });
    });
  }

  function renderLiarPlay(msg) {
    $('liar-setup').classList.add('hidden');
    $('liar-vote').classList.add('hidden');
    $('liar-result').classList.add('hidden');
    $('liar-play').classList.remove('hidden');

    $('liar-category-badge').textContent = `주제: ${msg.category}`;
    $('liar-secret-cover').classList.remove('hidden');
    $('liar-secret-content').classList.add('hidden');

    const roleLabel = $('liar-role-label');
    const wordText = $('liar-word-text');
    if (msg.isLiar) {
      roleLabel.textContent = '🤫 당신은 라이어입니다!';
      roleLabel.classList.add('is-liar');
      wordText.textContent = '???';
      wordText.classList.add('is-liar');
      $('liar-role-tip').textContent = '정체를 들키지 않게 자연스럽게 설명하세요!';
    } else {
      roleLabel.textContent = '😊 당신은 시민입니다';
      roleLabel.classList.remove('is-liar');
      wordText.textContent = msg.word;
      wordText.classList.remove('is-liar');
      $('liar-role-tip').textContent = '다시 터치하면 제시어가 숨겨져요';
    }

    const orderWrap = $('liar-turn-order');
    orderWrap.innerHTML = '';
    msg.order.forEach((label, idx) => {
      const span = document.createElement('span');
      span.className = 'order-chip';
      span.textContent = `${idx + 1}. ${label}`;
      orderWrap.appendChild(span);
    });

    // 2-minute discussion timer
    clearInterval(liarTimerInterval);
    let sec = 120;
    const updateT = () => {
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = String(sec % 60).padStart(2, '0');
      $('liar-timer').textContent = `${m}:${s}`;
    };
    updateT();
    liarTimerInterval = setInterval(() => {
      sec--;
      if (sec <= 0) {
        clearInterval(liarTimerInterval);
        $('liar-timer').textContent = '00:00';
        playBuzzer();
      } else {
        updateT();
      }
    }, 1000);
    playTone(580, 0.12);
  }

  function renderLiarVote() {
    clearInterval(liarTimerInterval);
    $('liar-play').classList.add('hidden');
    $('liar-vote').classList.remove('hidden');
    $('liar-vote-progress').textContent = `투표 완료: 0 / ${state.players.length}명`;

    const list = $('liar-vote-list');
    list.innerHTML = '';
    state.players.forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vote-btn';
      btn.innerHTML = `<span>${escapeHtml(p.avatar)} ${escapeHtml(p.name)}</span><span>선택</span>`;
      btn.onclick = () => {
        qsa('.vote-btn').forEach((b) => {
          b.classList.remove('voted');
          b.disabled = true;
        });
        btn.classList.add('voted');
        playTone(620, 0.08);
        sendToHost({ type: 'LIAR_VOTE', targetId: p.id });
      };
      list.appendChild(btn);
    });
  }

  function finishLiarVote() {
    const counts = {};
    Object.values(state.liar.votes).forEach((tid) => {
      counts[tid] = (counts[tid] || 0) + 1;
    });
    let maxVotes = 0;
    let accusedId = null;
    let tie = false;
    Object.entries(counts).forEach(([tid, c]) => {
      if (c > maxVotes) {
        maxVotes = c;
        accusedId = tid;
        tie = false;
      } else if (c === maxVotes) {
        tie = true;
      }
    });

    const liarPlayer = state.players.find((p) => p.id === state.liar.liarId);
    const accusedPlayer = state.players.find((p) => p.id === accusedId);
    const caught = !tie && accusedId === state.liar.liarId;

    if (!caught) {
      addScore(state.liar.liarId, 3);
      syncPlayers();
    }

    broadcast({
      type: 'LIAR_RESULT',
      caught,
      tie,
      liarName: liarPlayer ? `${liarPlayer.avatar} ${liarPlayer.name}` : '?',
      accusedName: accusedPlayer ? `${accusedPlayer.avatar} ${accusedPlayer.name}` : '없음',
      word: state.liar.word
    });
  }

  function renderLiarResult(msg) {
    $('liar-vote').classList.add('hidden');
    $('liar-result').classList.remove('hidden');

    if (msg.caught) {
      playFanfare();
      $('liar-result-banner').textContent = `🎯 라이어 검거 성공!`;
      $('liar-result-details').innerHTML = `
        라이어는 <strong>${escapeHtml(msg.liarName)}</strong> 님이었습니다!<br />
        제시어는 <strong>[${escapeHtml(msg.word)}]</strong><br />
        <small style="color:#94a3b8;">라이어에게 제시어를 맞힐 마지막 기회가 있어요!</small>
      `;
      $('liar-guess-controls').classList.toggle('hidden', !state.isHost);
      $('liar-next-controls').classList.add('hidden');
    } else {
      playBuzzer();
      $('liar-result-banner').textContent = `😈 라이어 승리! (+3점)`;
      $('liar-result-details').innerHTML = `
        ${msg.tie ? '동점이 나왔습니다!' : `지목된 사람: ${escapeHtml(msg.accusedName)}`}<br />
        진짜 라이어는 <strong>${escapeHtml(msg.liarName)}</strong> 님!<br />
        제시어는 <strong>[${escapeHtml(msg.word)}]</strong> 였습니다!
      `;
      $('liar-guess-controls').classList.add('hidden');
      $('liar-next-controls').classList.toggle('hidden', !state.isHost);
    }
  }

  // ==================== 2. REACTION DUEL LOGIC ====================
  function setReactionPad(mode, emoji, text, sub) {
    const pad = $('reaction-pad');
    pad.className = 'reaction-pad state-' + mode;
    $('reaction-emoji').textContent = emoji;
    $('reaction-text').innerHTML = text;
    $('reaction-sub').textContent = sub;
  }

  function hostOpenReaction() {
    state.reaction = { round: 1, maxRounds: 3, phase: 'idle', results: {} };
    broadcast({ type: 'REACTION_OPEN', round: 1, maxRounds: 3 });
  }

  function hostStartReactionRound() {
    if (!state.reaction) hostOpenReaction();
    if (state.reaction.phase === 'finished') {
      state.reaction.round = 1;
    }
    state.reaction.phase = 'wait';
    state.reaction.results = {};
    broadcast({ type: 'REACTION_WAIT', round: state.reaction.round, maxRounds: state.reaction.maxRounds });

    const delay = 1800 + Math.floor(Math.random() * 3200);
    clearTimeout(reactionWaitTimeout);
    reactionWaitTimeout = setTimeout(() => {
      if (!state.reaction || state.reaction.phase !== 'wait') return;
      state.reaction.phase = 'go';
      broadcast({ type: 'REACTION_GO' });
    }, delay);
  }

  function handleReactionPadTap() {
    const pad = $('reaction-pad');
    if (pad.classList.contains('state-wait')) {
      playBuzzer();
      setReactionPad('foul', '😅', '부정출발!', '너무 빨리 눌렀어요! 이번 라운드 실격');
      sendToHost({ type: 'REACTION_TAP', ms: 9999, foul: true });
      return;
    }
    if (pad.classList.contains('state-go') && reactionGoTime > 0) {
      const ms = Math.max(1, Math.round(performance.now() - reactionGoTime));
      reactionGoTime = 0;
      playTone(740, 0.1, 'sine', 0.14);
      setReactionPad('done', '🏁', `${ms} ms`, '기록 전송 완료! 다른 가족을 기다리는 중...');
      sendToHost({ type: 'REACTION_TAP', ms, foul: false });
    }
  }

  function finishReactionRound() {
    const entries = Object.entries(state.reaction.results)
      .filter(([, r]) => !r.foul)
      .sort((a, b) => a[1].ms - b[1].ms);

    entries.forEach(([pid], idx) => {
      const pts = idx === 0 ? 3 : idx === 1 ? 2 : 1;
      addScore(pid, pts);
    });
    syncPlayers();

    const isLast = state.reaction.round >= state.reaction.maxRounds;
    broadcast({ type: 'REACTION_ROUND_END', results: state.reaction.results, isLast });

    if (isLast) {
      state.reaction.phase = 'finished';
    } else {
      state.reaction.round += 1;
      state.reaction.phase = 'idle';
    }
  }

  function renderReactionResults(results, isRoundEnd) {
    $('reaction-results-card').classList.remove('hidden');
    const ul = $('reaction-results-list');
    ul.innerHTML = '';

    const list = Object.entries(results).map(([pid, r]) => {
      const p = state.players.find((x) => x.id === pid) || { name: '?', avatar: '🙂' };
      return { pid, name: p.name, avatar: p.avatar, ms: r.ms, foul: r.foul };
    }).sort((a, b) => {
      if (a.foul && !b.foul) return 1;
      if (!a.foul && b.foul) return -1;
      return a.ms - b.ms;
    });

    list.forEach((item, idx) => {
      const li = document.createElement('li');
      li.className = 'rank-item';
      const badge = item.foul ? '😅' : idx === 0 ? '🥇' : idx === 1 ? '🥈' : '🥉';
      const val = item.foul ? '부정출발' : `${item.ms} ms`;
      li.innerHTML = `
        <span>${badge} ${escapeHtml(item.avatar)} ${escapeHtml(item.name)}</span>
        <span class="rank-val">${val}</span>
      `;
      ul.appendChild(li);
    });

    if (isRoundEnd && list.length > 0 && !list[0].foul) {
      setReactionPad('done', '🏆', `${list[0].name} 1등!`, `기록: ${list[0].ms} ms`);
    }
  }

  // ==================== 3. BALANCE GAME LOGIC ====================
  function hostNextBalance() {
    const qsList = window.GAME_DATA.balanceQuestions;
    if (balanceUsedIndices.length >= qsList.length) balanceUsedIndices = [];
    let idx;
    do {
      idx = Math.floor(Math.random() * qsList.length);
    } while (balanceUsedIndices.includes(idx));
    balanceUsedIndices.push(idx);

    const q = qsList[idx];
    state.balance = {
      qNum: balanceUsedIndices.length,
      a: q.a,
      b: q.b,
      picks: {},
      revealed: false
    };
    broadcast({
      type: 'BALANCE_QUESTION',
      qNum: state.balance.qNum,
      a: q.a,
      b: q.b,
      total: state.players.length
    });
  }

  function renderBalanceQuestion(msg) {
    $('balance-q-num').textContent = `질문 #${msg.qNum}`;
    $('balance-text-a').textContent = msg.a;
    $('balance-text-b').textContent = msg.b;
    $('balance-progress').textContent = `선택 완료: 0 / ${msg.total}명`;
    $('balance-result').classList.add('hidden');
    $('balance-telepathy').classList.add('hidden');

    ['btn-balance-a', 'btn-balance-b'].forEach((id) => {
      const b = $(id);
      b.classList.remove('selected');
      b.disabled = false;
    });
    playTone(540, 0.08);
  }

  function pickBalance(choice) {
    $('btn-balance-a').disabled = true;
    $('btn-balance-b').disabled = true;
    $(choice === 'A' ? 'btn-balance-a' : 'btn-balance-b').classList.add('selected');
    playTone(660, 0.08);
    sendToHost({ type: 'BALANCE_PICK', choice });
  }

  function revealBalance() {
    state.balance.revealed = true;
    const picks = state.balance.picks;
    const votersA = [];
    const votersB = [];
    state.players.forEach((p) => {
      if (picks[p.id] === 'A') votersA.push(`${p.avatar} ${p.name}`);
      else if (picks[p.id] === 'B') votersB.push(`${p.avatar} ${p.name}`);
    });

    const telepathy = state.players.length >= 2 && (votersA.length === 0 || votersB.length === 0);
    if (telepathy) {
      state.players.forEach((p) => addScore(p.id, 2));
      syncPlayers();
    }

    broadcast({
      type: 'BALANCE_REVEAL',
      a: state.balance.a,
      b: state.balance.b,
      votersA,
      votersB,
      telepathy
    });
  }

  function renderBalanceReveal(msg) {
    $('balance-result').classList.remove('hidden');
    const total = Math.max(1, msg.votersA.length + msg.votersB.length);
    const pctA = Math.round((msg.votersA.length / total) * 100);
    const pctB = 100 - pctA;

    $('res-label-a').textContent = 'A. ' + msg.a;
    $('res-label-b').textContent = 'B. ' + msg.b;
    $('res-pct-a').textContent = `${pctA}% (${msg.votersA.length}명)`;
    $('res-pct-b').textContent = `${pctB}% (${msg.votersB.length}명)`;
    $('res-bar-a').style.width = pctA + '%';
    $('res-bar-b').style.width = pctB + '%';

    $('res-voters-a').innerHTML = msg.votersA.map((v) => `<span class="voter-chip">${escapeHtml(v)}</span>`).join('');
    $('res-voters-b').innerHTML = msg.votersB.map((v) => `<span class="voter-chip">${escapeHtml(v)}</span>`).join('');

    $('balance-telepathy').classList.toggle('hidden', !msg.telepathy);
    if (msg.telepathy) playFanfare();
    else playTone(520, 0.12);
  }

  // ==================== 4. CATCHMIND (DRAW) LOGIC ====================
  const canvas = $('draw-canvas');
  const ctx = canvas.getContext('2d');
  let isDrawing = false;
  let lastPt = null;
  let brushColor = '#111827';
  let brushSize = 4;
  let isEraser = false;
  let canIDraw = false;
  let drawOutQueue = [];
  let drawFlushTimer = null;

  function flushDrawQueue() {
    clearTimeout(drawFlushTimer);
    drawFlushTimer = null;
    if (drawOutQueue.length === 0) return;
    const batch = drawOutQueue;
    drawOutQueue = [];
    if (state.mqtt && state.mqtt.connected && state.roomCode) {
      mqttPub(topicDraw(state.roomCode), { f: state.myId, b: batch }, 0);
    }
  }

  function queueDrawSeg(s) {
    const r3 = (v) => Math.round(v * 1000) / 1000;
    drawOutQueue.push([r3(s.x0), r3(s.y0), r3(s.x1), r3(s.y1), s.color, s.size]);
    if (drawOutQueue.length >= 14) {
      flushDrawQueue();
    } else if (!drawFlushTimer) {
      drawFlushTimer = setTimeout(flushDrawQueue, 35);
    }
  }

  function drawBatchOnCanvas(batch) {
    for (let i = 0; i < batch.length; i++) {
      const seg = batch[i];
      if (!Array.isArray(seg) || seg.length < 6) continue;
      drawStrokeOnCanvas({
        x0: seg[0], y0: seg[1], x1: seg[2], y1: seg[3], color: seg[4], size: seg[5]
      });
    }
  }

  function initDrawTools() {
    const pal = $('color-palette');
    pal.innerHTML = '';
    window.GAME_DATA.drawColors.forEach((col, i) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'color-dot' + (i === 0 ? ' active' : '');
      dot.style.background = col;
      dot.onclick = () => {
        brushColor = col;
        isEraser = false;
        $('btn-eraser').classList.remove('active');
        qsa('.color-dot').forEach((d) => d.classList.remove('active'));
        dot.classList.add('active');
      };
      pal.appendChild(dot);
    });

    [$('btn-size-s'), $('btn-size-m')].forEach((b) => {
      b.onclick = () => {
        brushSize = Number(b.dataset.size);
        $('btn-size-s').classList.remove('active');
        $('btn-size-m').classList.remove('active');
        b.classList.add('active');
      };
    });

    $('btn-eraser').onclick = () => {
      isEraser = !isEraser;
      $('btn-eraser').classList.toggle('active', isEraser);
    };

    $('btn-clear-canvas').onclick = () => {
      if (!canIDraw) return;
      drawOutQueue = [];
      clearTimeout(drawFlushTimer);
      drawFlushTimer = null;
      clearCanvasLocal();
      sendToHost({ type: 'DRAW_CLEAR' });
    };

    // Pointer events for smooth 0ms local + batched QoS-0 remote drawing
    const getNormPt = (e) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
        y: clamp((e.clientY - rect.top) / rect.height, 0, 1)
      };
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (!canIDraw) return;
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      isDrawing = true;
      const pt = getNormPt(e);
      lastPt = pt;
      const dotStroke = {
        x0: pt.x,
        y0: pt.y,
        x1: pt.x + 0.0005,
        y1: pt.y + 0.0005,
        color: isEraser ? '#ffffff' : brushColor,
        size: isEraser ? 22 : brushSize
      };
      drawStrokeOnCanvas(dotStroke);
      queueDrawSeg(dotStroke);
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!isDrawing || !canIDraw || !lastPt) return;
      e.preventDefault();
      const pt = getNormPt(e);
      if (Math.hypot(pt.x - lastPt.x, pt.y - lastPt.y) < 0.004) return;
      const stroke = {
        x0: lastPt.x,
        y0: lastPt.y,
        x1: pt.x,
        y1: pt.y,
        color: isEraser ? '#ffffff' : brushColor,
        size: isEraser ? 22 : brushSize
      };
      lastPt = pt;
      drawStrokeOnCanvas(stroke);
      queueDrawSeg(stroke);
    });

    const endDraw = () => {
      if (isDrawing) flushDrawQueue();
      isDrawing = false;
      lastPt = null;
    };
    canvas.addEventListener('pointerup', endDraw);
    canvas.addEventListener('pointercancel', endDraw);
  }

  function clearCanvasLocal() {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function drawStrokeOnCanvas(s) {
    ctx.beginPath();
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.moveTo(s.x0 * canvas.width, s.y0 * canvas.height);
    ctx.lineTo(s.x1 * canvas.width, s.y1 * canvas.height);
    ctx.stroke();
  }

  function hostStartDrawRound() {
    const words = window.GAME_DATA.drawWords;
    if (drawUsedWords.length >= words.length) drawUsedWords = [];
    let word;
    do {
      word = words[Math.floor(Math.random() * words.length)];
    } while (drawUsedWords.includes(word));
    drawUsedWords.push(word);

    const drawer = state.players[drawTurnIndex % state.players.length];
    drawTurnIndex++;

    state.draw = {
      drawerId: drawer.id,
      word,
      solved: false
    };

    state.players.forEach((p) => {
      const isDrawer = p.id === drawer.id;
      sendToPlayer(p.id, {
        type: 'DRAW_ROUND',
        drawerId: drawer.id,
        drawerName: `${drawer.avatar} ${drawer.name}`,
        word: isDrawer ? word : null,
        wordLen: word.replace(/\s+/g, '').length
      });
    });

    clearInterval(drawHostTimer);
    let sec = 60;
    drawHostTimer = setInterval(() => {
      sec--;
      if (sec <= 0) {
        clearInterval(drawHostTimer);
        if (state.draw && !state.draw.solved) {
          state.draw.solved = true;
          broadcast({ type: 'DRAW_TIMEOUT', word: state.draw.word });
        }
      }
    }, 1000);
  }

  function renderDrawRound(msg) {
    clearCanvasLocal();
    $('draw-feed').innerHTML = '';
    canIDraw = msg.drawerId === state.myId;

    $('draw-role-info').textContent = canIDraw
      ? '🎨 내가 그릴 차례!'
      : `🎨 출제자: ${msg.drawerName} (${msg.wordLen}글자)`;

    if (canIDraw) {
      $('draw-word-badge').textContent = `제시어: ${msg.word}`;
      $('draw-word-badge').classList.remove('hidden');
      $('draw-tools').classList.remove('hidden');
      $('draw-guess-form').classList.add('hidden');
    } else {
      $('draw-word-badge').classList.add('hidden');
      $('draw-tools').classList.add('hidden');
      $('draw-guess-form').classList.remove('hidden');
    }

    // Local display countdown (60s)
    clearInterval(drawUiTimer);
    let sec = 60;
    $('draw-timer').textContent = `${sec}초`;
    drawUiTimer = setInterval(() => {
      sec--;
      $('draw-timer').textContent = `${Math.max(0, sec)}초`;
      if (sec <= 0) clearInterval(drawUiTimer);
    }, 1000);

    playTone(580, 0.1);
  }

  function appendDrawFeed(text, isCorrect) {
    const feed = $('draw-feed');
    const div = document.createElement('div');
    div.className = 'feed-line' + (isCorrect ? ' correct' : '');
    div.textContent = text;
    feed.appendChild(div);
    feed.scrollTop = feed.scrollHeight;
  }

  // ==================== PLUGIN GAME FRAMEWORK ====================
  const pluginDefs = {};
  (window.FAM_GAMES || []).forEach((d) => { if (d && d.id) pluginDefs[d.id] = d; });
  let activePlugin = null;
  let pluginH = {};
  let pluginC = {};
  let pluginCleanups = [];
  let pluginGen = 0;
  let wakeLock = null;
  const PLAYER_COLORS = ['#f43f5e', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];

  function safeCall(fn) {
    try {
      return fn();
    } catch (err) {
      console.error('[game error]', err);
      showToast('⚠️ 게임 오류: ' + (err && err.message ? err.message : err), 4000);
    }
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function trackCleanup(fn) { pluginCleanups.push(fn); }

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    } catch (_) {}
  }
  function releaseWakeLock() {
    try { if (wakeLock) wakeLock.release(); } catch (_) {}
    wakeLock = null;
  }

  const gameApi = {
    get isHost() { return state.isHost; },
    get myId() { return state.myId; },
    get players() { return state.players.map((p) => Object.assign({}, p)); },
    get root() { return $('plugin-root'); },
    player(id) { return state.players.find((p) => p.id === id) || null; },
    colorOf(id) {
      const idx = state.players.findIndex((p) => p.id === id);
      return PLAYER_COLORS[(idx < 0 ? 0 : idx) % PLAYER_COLORS.length];
    },
    send(data) { sendToHost({ type: 'GAME_INPUT', game: activePlugin, data }); },
    broadcast(data) { if (state.isHost) broadcast({ type: 'GAME_MSG', game: activePlugin, data }); },
    sendTo(pid, data) { if (state.isHost) sendToPlayer(pid, { type: 'GAME_MSG', game: activePlugin, data }); },
    addScore(pid, n) { if (state.isHost) addScore(pid, n); },
    syncScores() { if (state.isHost) syncPlayers(); },
    toast: (m, ms) => showToast(m, ms),
    tone: (f, d, t, v) => playTone(f, d, t, v),
    fanfare: () => playFanfare(),
    buzzer: () => playBuzzer(),
    escape: (s) => escapeHtml(s),
    clamp,
    interval(fn, ms) {
      const gen = pluginGen;
      const id = setInterval(() => { if (gen === pluginGen) safeCall(fn); }, ms);
      trackCleanup(() => clearInterval(id));
      return id;
    },
    timeout(fn, ms) {
      const gen = pluginGen;
      const id = setTimeout(() => { if (gen === pluginGen) safeCall(fn); }, ms);
      trackCleanup(() => clearTimeout(id));
      return id;
    },
    raf(fn) {
      const gen = pluginGen;
      let on = true;
      let failed = false;
      const step = (t) => {
        if (!on || gen !== pluginGen) return;
        try { fn(t); } catch (err) {
          if (!failed) { failed = true; console.error('[game raf error]', err); showToast('⚠️ 게임 오류: ' + err.message, 4000); }
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      const stop = () => { on = false; };
      trackCleanup(stop);
      return stop;
    },
    listen(target, ev, fn, opts) {
      target.addEventListener(ev, fn, opts);
      trackCleanup(() => target.removeEventListener(ev, fn, opts));
    },
    joystick(el, cb) {
      el.classList.add('fg-joy');
      el.innerHTML = '<div class="fg-joy-knob"></div>';
      const knob = el.firstChild;
      let active = null;
      let cx = 0, cy = 0, R = 1;
      const set = (x, y) => {
        knob.style.transform = `translate(${x * R}px, ${y * R}px)`;
        cb({ x, y });
      };
      const move = (e) => {
        if (e.pointerId !== active) return;
        let dx = (e.clientX - cx) / R;
        let dy = (e.clientY - cy) / R;
        const m = Math.hypot(dx, dy);
        if (m > 1) { dx /= m; dy /= m; }
        set(dx, dy);
      };
      const end = (e) => {
        if (e.pointerId !== active) return;
        active = null;
        set(0, 0);
      };
      gameApi.listen(el, 'pointerdown', (e) => {
        e.preventDefault();
        active = e.pointerId;
        try { el.setPointerCapture(e.pointerId); } catch (_) {}
        const r = el.getBoundingClientRect();
        cx = r.left + r.width / 2;
        cy = r.top + r.height / 2;
        R = (r.width / 2) * 0.62;
        move(e);
      });
      gameApi.listen(el, 'pointermove', move);
      gameApi.listen(el, 'pointerup', end);
      gameApi.listen(el, 'pointercancel', end);
    },
    async tilt(cb) {
      try {
        if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
          const r = await DeviceOrientationEvent.requestPermission();
          if (r !== 'granted') return false;
        }
      } catch (_) { return false; }
      if (typeof DeviceOrientationEvent === 'undefined') return false;
      gameApi.listen(window, 'deviceorientation', (e) => {
        if (e.gamma == null || e.beta == null) return;
        cb({ x: clamp(e.gamma / 30, -1, 1), y: clamp((e.beta - 35) / 30, -1, 1) });
      });
      return true;
    },
    async shake(cb) {
      try {
        if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
          const r = await DeviceMotionEvent.requestPermission();
          if (r !== 'granted') return false;
        }
      } catch (_) { return false; }
      if (typeof DeviceMotionEvent === 'undefined') return false;
      let last = 0;
      gameApi.listen(window, 'devicemotion', (e) => {
        const a = e.accelerationIncludingGravity;
        if (!a || a.x == null) return;
        const mag = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
        const now = Date.now();
        if (mag > 24 && now - last > 900) {
          last = now;
          cb(mag);
        }
      });
      return true;
    }
  };
  window.FAM_API = gameApi;

  function enterPlugin(id) {
    const def = pluginDefs[id];
    if (!def) return;
    clearAllTimers();
    lastSnapPhase = null;
    pluginGen++;
    activePlugin = id;
    pluginH = {};
    pluginC = {};
    $('plugin-title').textContent = `${def.emoji || '🎮'} ${def.title || id}`;
    $('plugin-root').innerHTML = '';
    showScreen('plugin');
    requestWakeLock();
    if (def.clientEnter) safeCall(() => def.clientEnter(gameApi, pluginC));
  }

  function exitPlugin() {
    if (!activePlugin) return;
    const def = pluginDefs[activePlugin];
    if (def) {
      if (state.isHost && def.hostStop) safeCall(() => def.hostStop(gameApi, pluginH));
      if (def.clientLeave) safeCall(() => def.clientLeave(gameApi, pluginC));
    }
    pluginCleanups.forEach((fn) => { try { fn(); } catch (_) {} });
    pluginCleanups = [];
    lastSnapPhase = null;
    pluginGen++;
    activePlugin = null;
    $('plugin-root').innerHTML = '';
    releaseWakeLock();
  }

  function hostLaunchPlugin(id) {
    const def = pluginDefs[id];
    if (!def || !state.isHost) return;
    const minP = def.minPlayers || 1;
    if (state.players.length < minP) {
      showToast(`최소 ${minP}명이 필요해요!`);
      return;
    }
    broadcast({ type: 'GAME_ENTER', game: id });
    if (def.hostStart) safeCall(() => def.hostStart(gameApi, pluginH));
  }

  function initPluginTiles() {
    const grid = $('plugin-game-grid');
    grid.innerHTML = '';
    Object.values(pluginDefs).forEach((def) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'game-tile';
      btn.innerHTML = `
        <span class="game-emoji">${escapeHtml(def.emoji || '🎮')}</span>
        <span class="game-title">${escapeHtml(def.title || def.id)}</span>
        <span class="game-desc">${escapeHtml(def.desc || '')}</span>
      `;
      btn.onclick = () => hostLaunchPlugin(def.id);
      grid.appendChild(btn);
    });
  }

  // ==================== PROFILE & INIT ====================
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function saveProfile() {
    try {
      localStorage.setItem('famgame_profile', JSON.stringify({
        name: state.myName,
        avatar: state.myAvatar
      }));
    } catch (_) {}
  }

  function loadProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem('famgame_profile') || 'null');
      if (saved) {
        if (saved.name) $('input-name').value = saved.name;
        if (saved.avatar) state.myAvatar = saved.avatar;
      }
    } catch (_) {}
  }

  function initAvatars() {
    const wrap = $('avatar-picker');
    wrap.innerHTML = '';
    window.GAME_DATA.avatars.forEach((av) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'avatar-opt' + (av === state.myAvatar ? ' selected' : '');
      btn.textContent = av;
      btn.onclick = () => selectAvatar(av);
      wrap.appendChild(btn);
    });
  }

  function selectAvatar(av) {
    state.myAvatar = av;
    qsa('.avatar-opt').forEach((b) => {
      b.classList.toggle('selected', b.textContent === av);
    });
  }

  function bindEvents() {
    // Preset family chips
    qsa('.chip').forEach((c) => {
      c.onclick = () => {
        $('input-name').value = c.dataset.name;
        selectAvatar(c.dataset.avatar);
        playTone(520, 0.06);
      };
    });

    $('btn-create-room').onclick = createRoom;
    $('btn-join-room').onclick = joinRoom;
    $('btn-leave').onclick = leaveRoom;

    $('btn-sound').onclick = () => {
      state.soundOn = !state.soundOn;
      $('btn-sound').textContent = state.soundOn ? '🔊' : '🔇';
      showToast(state.soundOn ? '효과음 켜짐' : '효과음 꺼짐', 1200);
    };

    $('btn-scoreboard').onclick = () => {
      renderScoreboard();
      $('modal-scoreboard').classList.remove('hidden');
    };
    $('btn-close-score').onclick = () => $('modal-scoreboard').classList.add('hidden');
    qs('.modal-backdrop').onclick = () => $('modal-scoreboard').classList.add('hidden');
    $('btn-reset-scores').onclick = () => {
      if (!state.isHost) return;
      state.players.forEach((p) => { p.score = 0; });
      syncPlayers();
      showToast('점수를 초기화했어요');
    };

    $('btn-copy-link').onclick = async () => {
      const url = getJoinUrl();
      try {
        await navigator.clipboard.writeText(url);
        showToast('초대 링크를 복사했어요! 가족 단톡방에 붙여넣으세요 📋');
      } catch (_) {
        showToast('방 코드 ' + state.roomCode + '를 알려주세요!');
      }
    };

    // Game picker (Host)
    qsa('.game-tile[data-game]').forEach((tile) => {
      tile.onclick = () => {
        if (!state.isHost) return;
        const game = tile.dataset.game;
        if (game === 'liar') {
          broadcast({ type: 'LIAR_OPEN' });
        } else if (game === 'reaction') {
          hostOpenReaction();
        } else if (game === 'balance') {
          hostNextBalance();
        } else if (game === 'draw') {
          hostStartDrawRound();
        }
      };
    });

    qsa('.btn-back-lobby').forEach((btn) => {
      btn.onclick = () => {
        if (!state.isHost) return;
        broadcast({ type: 'BACK_LOBBY' });
      };
    });

    // Liar events
    $('btn-liar-start').onclick = hostStartLiarRound;
    $('liar-secret-card').onclick = () => {
      $('liar-secret-cover').classList.toggle('hidden');
      $('liar-secret-content').classList.toggle('hidden');
      playTone(480, 0.06);
    };
    $('btn-liar-to-vote').onclick = () => {
      if (!state.isHost || !state.liar) return;
      state.liar.phase = 'vote';
      state.liar.votes = {};
      broadcast({ type: 'LIAR_VOTE_START' });
    };
    $('btn-liar-guessed-yes').onclick = () => {
      if (!state.isHost || !state.liar) return;
      addScore(state.liar.liarId, 3);
      syncPlayers();
      broadcast({ type: 'LIAR_FINAL', banner: '😈 라이어 역전 성공! (+3점)' });
    };
    $('btn-liar-guessed-no').onclick = () => {
      if (!state.isHost || !state.liar) return;
      state.players.forEach((p) => {
        if (p.id !== state.liar.liarId) addScore(p.id, 2);
      });
      syncPlayers();
      broadcast({ type: 'LIAR_FINAL', banner: '🎉 시민 팀 최종 승리! (전원 +2점)' });
    };
    $('btn-liar-again').onclick = () => {
      if (!state.isHost) return;
      broadcast({ type: 'LIAR_OPEN' });
    };

    // Reaction events
    $('btn-reaction-start').onclick = hostStartReactionRound;
    $('reaction-pad').addEventListener('pointerdown', handleReactionPadTap);

    // Balance events
    $('btn-balance-a').onclick = () => pickBalance('A');
    $('btn-balance-b').onclick = () => pickBalance('B');
    $('btn-balance-next').onclick = hostNextBalance;

    // Draw events
    $('draw-guess-form').onsubmit = (e) => {
      e.preventDefault();
      const input = $('input-guess');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      sendToHost({ type: 'DRAW_GUESS', text });
    };
    $('btn-draw-next').onclick = hostStartDrawRound;
  }

  function checkUrlRoom() {
    const params = new URLSearchParams(window.location.search);
    const room = params.get('room');
    if (room && /^\d{4}$/.test(room)) {
      $('input-room-code').value = room;
      $('home-status').textContent = `방 #${room} 초대를 받았어요! 이름만 고르고 [입장하기]를 누르세요.`;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.mqtt && !state.mqtt.connected && state.roomCode) {
      try { state.mqtt.reconnect(); } catch (_) {}
    }
  });

  // Boot
  loadProfile();
  initAvatars();
  initLiarCategories();
  initDrawTools();
  initPluginTiles();
  bindEvents();
  checkUrlRoom();
})();
