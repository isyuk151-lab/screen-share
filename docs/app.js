const PEER_CONFIG = {
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  }
};

const RESOLUTION_MAP = {
  '720': { width: 1280, height: 720, bitrate: 6_000_000 },
  '1080': { width: 1920, height: 1080, bitrate: 12_000_000 },
  '1440': { width: 2560, height: 1440, bitrate: 18_000_000 },
  'source': { bitrate: 25_000_000 }
};

const state = {
  roomId: '',
  hostPeerId: '',
  name: '',
  peer: null,
  clientId: '',
  isHost: false,
  hostConn: null, // Guest -> Host DataConnection
  guestConns: new Map(), // Host -> Guest DataConnection
  participants: [], // { id, name, isSharing }
  localStream: null,
  isSharing: false,
  outgoingCalls: new Map(), // viewerPeerId -> MediaConnection
  incomingCalls: new Map(), // sharerPeerId -> MediaConnection
  remoteStreams: new Map(), // sharerPeerId -> MediaStream
  activeStreamId: null, // 'local' | sharerPeerId | null
  statsVisible: false,
  lastBytes: 0,
  lastStatsTime: 0
};

const el = {
  joinOverlay: document.getElementById('joinOverlay'),
  joinForm: document.getElementById('joinForm'),
  nicknameInput: document.getElementById('nicknameInput'),
  roomInput: document.getElementById('roomInput'),
  randomRoomBtn: document.getElementById('randomRoomBtn'),
  joinSubmitBtn: document.getElementById('joinSubmitBtn'),
  appShell: document.getElementById('appShell'),
  roomTitle: document.getElementById('roomTitle'),
  copyInviteBtn: document.getElementById('copyInviteBtn'),
  participantCount: document.getElementById('participantCount'),
  participantList: document.getElementById('participantList'),
  resolutionSelect: document.getElementById('resolutionSelect'),
  fpsSelect: document.getElementById('fpsSelect'),
  codecSelect: document.getElementById('codecSelect'),
  audioToggle: document.getElementById('audioToggle'),
  shareBtn: document.getElementById('shareBtn'),
  stopShareBtn: document.getElementById('stopShareBtn'),
  emptyShareBtn: document.getElementById('emptyShareBtn'),
  changeSourceBtn: document.getElementById('changeSourceBtn'),
  myAvatar: document.getElementById('myAvatar'),
  myNameLabel: document.getElementById('myNameLabel'),
  connectionLabel: document.getElementById('connectionLabel'),
  leaveBtn: document.getElementById('leaveBtn'),
  liveBadge: document.getElementById('liveBadge'),
  activeStreamerLabel: document.getElementById('activeStreamerLabel'),
  streamMetaLabel: document.getElementById('streamMetaLabel'),
  streamSwitcher: document.getElementById('streamSwitcher'),
  playerContainer: document.getElementById('playerContainer'),
  stageVideo: document.getElementById('stageVideo'),
  emptyStage: document.getElementById('emptyStage'),
  unmutePrompt: document.getElementById('unmutePrompt'),
  statsOverlay: document.getElementById('statsOverlay'),
  statsToggleBtn: document.getElementById('statsToggleBtn'),
  statConn: document.getElementById('statConn'),
  statRes: document.getElementById('statRes'),
  statFps: document.getElementById('statFps'),
  statBitrate: document.getElementById('statBitrate'),
  playerControls: document.getElementById('playerControls'),
  playPauseBtn: document.getElementById('playPauseBtn'),
  muteBtn: document.getElementById('muteBtn'),
  volumeSlider: document.getElementById('volumeSlider'),
  pipBtn: document.getElementById('pipBtn'),
  fullscreenBtn: document.getElementById('fullscreenBtn'),
  toggleChatBtn: document.getElementById('toggleChatBtn'),
  chatMessages: document.getElementById('chatMessages'),
  chatForm: document.getElementById('chatForm'),
  chatInput: document.getElementById('chatInput'),
  toast: document.getElementById('toast')
};

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.toast.classList.add('hidden'), 2600);
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function encodeHostId(roomId) {
  const bytes = new TextEncoder().encode(roomId);
  let hex = '';
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, '0');
  }
  return `sc-v1-${hex}-host`;
}

function initFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const roomParam = params.get('room');
  el.roomInput.value = roomParam ? roomParam.trim() : generateRoomCode();
  const savedName = localStorage.getItem('streamcord_name');
  if (savedName) el.nicknameInput.value = savedName;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getParticipantName(id) {
  const found = state.participants.find((p) => p.id === id);
  return found ? found.name : '알 수 없음';
}

function renderParticipants() {
  el.participantCount.textContent = String(state.participants.length);
  el.participantList.innerHTML = '';

  for (const p of state.participants) {
    const li = document.createElement('li');
    li.className = 'participant-item';
    const isMe = p.id === state.clientId;
    const streamKey = isMe ? 'local' : p.id;
    const isActive = state.activeStreamId === streamKey;

    if (p.isSharing) {
      li.classList.add('clickable');
      if (isActive) li.classList.add('active-stream');
      li.title = '클릭해서 이 화면 보기';
      li.addEventListener('click', () => selectStream(streamKey));
    }

    const left = document.createElement('div');
    left.className = 'participant-left';

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    avatar.textContent = (p.name || '?')[0].toUpperCase();

    const nameSpan = document.createElement('span');
    nameSpan.className = 'participant-name';
    nameSpan.textContent = isMe ? `${p.name} (나)` : p.name;

    left.appendChild(avatar);
    left.appendChild(nameSpan);
    li.appendChild(left);

    if (p.isSharing) {
      const badge = document.createElement('span');
      badge.className = 'live-pill';
      badge.textContent = 'LIVE';
      li.appendChild(badge);
    }

    el.participantList.appendChild(li);
  }

  renderStreamSwitcher();
}

function renderStreamSwitcher() {
  const sharers = state.participants.filter((p) => p.isSharing);
  if (sharers.length <= 1) {
    el.streamSwitcher.classList.add('hidden');
    el.streamSwitcher.innerHTML = '';
    return;
  }

  el.streamSwitcher.classList.remove('hidden');
  el.streamSwitcher.innerHTML = '';

  for (const s of sharers) {
    const key = s.id === state.clientId ? 'local' : s.id;
    const btn = document.createElement('button');
    btn.className = `stream-chip ${state.activeStreamId === key ? 'active' : ''}`;
    btn.innerHTML = `<span class="live-pill">LIVE</span> ${escapeHtml(s.name)}`;
    btn.addEventListener('click', () => selectStream(key));
    el.streamSwitcher.appendChild(btn);
  }
}

function selectStream(key) {
  if (key === 'local' && state.localStream) {
    state.activeStreamId = 'local';
    el.stageVideo.srcObject = state.localStream;
    el.stageVideo.muted = true;
    el.unmutePrompt.classList.add('hidden');
    el.liveBadge.classList.remove('hidden');
    el.activeStreamerLabel.textContent = `${state.name} (내 화면)`;
    el.emptyStage.classList.add('hidden');
    el.playerControls.classList.remove('hidden');
    el.changeSourceBtn.classList.remove('hidden');
    playVideoSafely();
  } else if (key && state.remoteStreams.has(key)) {
    state.activeStreamId = key;
    el.stageVideo.srcObject = state.remoteStreams.get(key);
    el.stageVideo.muted = false;
    el.stageVideo.volume = Number(el.volumeSlider.value);
    el.liveBadge.classList.remove('hidden');
    el.activeStreamerLabel.textContent = getParticipantName(key);
    el.emptyStage.classList.add('hidden');
    el.playerControls.classList.remove('hidden');
    el.changeSourceBtn.classList.add('hidden');
    playVideoSafely();
  } else {
    const firstRemote = state.remoteStreams.keys().next().value;
    if (firstRemote) {
      selectStream(firstRemote);
      return;
    }
    if (state.localStream) {
      selectStream('local');
      return;
    }
    state.activeStreamId = null;
    el.stageVideo.srcObject = null;
    el.liveBadge.classList.add('hidden');
    el.unmutePrompt.classList.add('hidden');
    el.activeStreamerLabel.textContent = '대기 중';
    el.streamMetaLabel.textContent = '';
    el.emptyStage.classList.remove('hidden');
    el.playerControls.classList.add('hidden');
    el.changeSourceBtn.classList.add('hidden');
  }
  renderParticipants();
}

async function playVideoSafely() {
  try {
    await el.stageVideo.play();
    el.unmutePrompt.classList.add('hidden');
  } catch (_) {
    el.stageVideo.muted = true;
    el.unmutePrompt.classList.remove('hidden');
    try {
      await el.stageVideo.play();
    } catch (_) {}
  }
}

function appendSystemMessage(text) {
  const div = document.createElement('div');
  div.className = 'chat-system';
  div.textContent = text;
  el.chatMessages.appendChild(div);
  el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
}

function appendChatMessage({ name, text, timestamp }) {
  const wrap = document.createElement('div');
  wrap.className = 'chat-msg';

  const meta = document.createElement('div');
  meta.className = 'chat-msg-meta';

  const author = document.createElement('span');
  author.className = 'chat-author';
  author.textContent = name;

  const time = document.createElement('span');
  time.className = 'chat-time';
  const d = new Date(timestamp || Date.now());
  time.textContent = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });

  const body = document.createElement('div');
  body.className = 'chat-text';
  body.textContent = text;

  meta.appendChild(author);
  meta.appendChild(time);
  wrap.appendChild(meta);
  wrap.appendChild(body);
  el.chatMessages.appendChild(wrap);
  el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
}

// Host-side broadcast helpers
function hostBroadcast(msg, excludeId = null) {
  for (const [gid, conn] of state.guestConns.entries()) {
    if (gid !== excludeId && conn.open) {
      conn.send(msg);
    }
  }
}

function hostSyncParticipants(systemText = null, joinedId = null) {
  renderParticipants();
  hostBroadcast({
    type: 'participants-update',
    participants: state.participants,
    systemText,
    joinedId
  });
  if (systemText) {
    appendSystemMessage(systemText);
  }
}

function applyLowLatencyReceiver(pc) {
  if (!pc || !pc.getReceivers) return;
  for (const receiver of pc.getReceivers()) {
    if ('playoutDelayHint' in receiver) {
      try {
        receiver.playoutDelayHint = 0;
      } catch (_) {}
    }
  }
}

function setupPeerMediaHandlers(peer) {
  peer.on('call', (call) => {
    const sharerId = call.peer;
    closeIncomingCall(sharerId);

    state.incomingCalls.set(sharerId, call);
    call.answer(); // receive-only
    applyLowLatencyReceiver(call.peerConnection);

    call.on('stream', (remoteStream) => {
      applyLowLatencyReceiver(call.peerConnection);
      state.remoteStreams.set(sharerId, remoteStream);
      if (!state.activeStreamId || state.activeStreamId === sharerId) {
        selectStream(sharerId);
      } else {
        renderStreamSwitcher();
      }
    });

    call.on('close', () => {
      closeIncomingCall(sharerId);
    });

    call.on('error', () => {
      closeIncomingCall(sharerId);
    });
  });
}

function setupHostMode(peer) {
  state.isHost = true;
  state.clientId = peer.id;
  state.participants = [{ id: peer.id, name: state.name, isSharing: false }];
  el.connectionLabel.textContent = '연결됨 (방장)';
  renderParticipants();
  appendSystemMessage(`방 #${state.roomId}을 생성하고 입장했습니다.`);

  peer.on('connection', (conn) => {
    conn.on('data', (data) => {
      if (!data || typeof data !== 'object') return;

      if (data.type === 'hello') {
        const guestName = String(data.name || '익명').trim().slice(0, 24);
        state.guestConns.set(conn.peer, conn);
        state.participants = state.participants.filter((p) => p.id !== conn.peer);
        state.participants.push({ id: conn.peer, name: guestName, isSharing: false });

        conn.send({
          type: 'welcome',
          participants: state.participants
        });

        hostSyncParticipants(`${guestName} 님이 입장했습니다.`, conn.peer);

        if (state.isSharing && state.localStream) {
          callViewer(conn.peer);
        }
      } else if (data.type === 'chat') {
        const msg = {
          type: 'chat',
          name: getParticipantName(conn.peer),
          text: String(data.text || '').trim().slice(0, 500),
          timestamp: Date.now()
        };
        if (!msg.text) return;
        appendChatMessage(msg);
        hostBroadcast(msg);
      } else if (data.type === 'stream-state') {
        const target = state.participants.find((p) => p.id === conn.peer);
        if (target) {
          target.isSharing = Boolean(data.isSharing);
          const text = target.isSharing
            ? `${target.name} 님이 화면 공유를 시작했습니다.`
            : `${target.name} 님이 화면 공유를 종료했습니다.`;
          hostSyncParticipants(text);
        }
      }
    });

    conn.on('close', () => {
      const leaving = state.participants.find((p) => p.id === conn.peer);
      state.guestConns.delete(conn.peer);
      state.participants = state.participants.filter((p) => p.id !== conn.peer);
      closeOutgoingCall(conn.peer);
      closeIncomingCall(conn.peer);
      if (leaving) {
        hostSyncParticipants(`${leaving.name} 님이 퇴장했습니다.`);
      }
    });
  });
}

function setupGuestMode(peer, hostId) {
  state.isHost = false;
  state.clientId = peer.id;
  const conn = peer.connect(hostId, { reliable: true });
  state.hostConn = conn;

  conn.on('open', () => {
    conn.send({ type: 'hello', name: state.name });
  });

  conn.on('data', (data) => {
    if (!data || typeof data !== 'object') return;

    if (data.type === 'welcome') {
      state.participants = data.participants || [];
      el.connectionLabel.textContent = '연결됨';
      renderParticipants();
      appendSystemMessage(`방 #${state.roomId}에 입장했습니다.`);
    } else if (data.type === 'participants-update') {
      const prevIds = new Set(state.participants.map((p) => p.id));
      state.participants = data.participants || [];

      // Close incoming streams if sharer stopped or left
      for (const sharerId of Array.from(state.remoteStreams.keys())) {
        const p = state.participants.find((x) => x.id === sharerId);
        if (!p || !p.isSharing) {
          closeIncomingCall(sharerId);
        }
      }

      // If I am sharing and a new viewer joined, call them
      if (state.isSharing && data.joinedId && data.joinedId !== state.clientId && !prevIds.has(data.joinedId)) {
        callViewer(data.joinedId);
      }

      renderParticipants();
      if (data.systemText) {
        appendSystemMessage(data.systemText);
      }
    } else if (data.type === 'chat') {
      appendChatMessage(data);
    }
  });

  conn.on('close', () => {
    el.connectionLabel.textContent = '방장 연결 끊김';
    appendSystemMessage('방장과의 연결이 종료되었습니다.');
  });

  conn.on('error', () => {
    el.connectionLabel.textContent = '연결 오류';
  });
}

function connectToRoom(roomId, name) {
  state.roomId = roomId;
  state.name = name;
  state.hostPeerId = encodeHostId(roomId);
  localStorage.setItem('streamcord_name', name);

  const newUrl = `${window.location.pathname}?room=${encodeURIComponent(roomId)}`;
  window.history.replaceState({}, '', newUrl);

  el.roomTitle.textContent = roomId;
  el.myNameLabel.textContent = name;
  el.myAvatar.textContent = name[0].toUpperCase();
  el.connectionLabel.textContent = '연결 중...';

  el.joinOverlay.classList.add('hidden');
  el.appShell.classList.remove('hidden');

  // Try becoming host first
  const hostCandidate = new Peer(state.hostPeerId, PEER_CONFIG);

  hostCandidate.on('open', () => {
    state.peer = hostCandidate;
    setupPeerMediaHandlers(hostCandidate);
    setupHostMode(hostCandidate);
  });

  hostCandidate.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      // Room host already exists -> join as guest
      hostCandidate.destroy();
      const guestPeer = new Peer(PEER_CONFIG);
      state.peer = guestPeer;
      guestPeer.on('open', () => {
        setupPeerMediaHandlers(guestPeer);
        setupGuestMode(guestPeer, state.hostPeerId);
      });
      guestPeer.on('error', (gErr) => {
        el.connectionLabel.textContent = '연결 실패';
        showToast('시그널링 서버 연결 오류: ' + gErr.type);
      });
    } else {
      el.connectionLabel.textContent = '연결 실패';
      showToast('연결 오류: ' + err.type);
    }
  });
}

function getCaptureConstraints() {
  const resKey = el.resolutionSelect.value;
  const fps = Number(el.fpsSelect.value) || 60;
  const preset = RESOLUTION_MAP[resKey] || RESOLUTION_MAP['1080'];

  const videoConstraints = {
    frameRate: { ideal: fps, max: fps },
    resizeMode: 'none'
  };
  if (preset.width && preset.height) {
    videoConstraints.width = { ideal: preset.width, max: preset.width };
    videoConstraints.height = { ideal: preset.height, max: preset.height };
  }

  const includeAudio = el.audioToggle.checked;
  const audioConstraints = includeAudio
    ? {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    : false;

  return {
    video: videoConstraints,
    audio: audioConstraints,
    systemAudio: includeAudio ? 'include' : 'exclude',
    surfaceSwitching: 'include',
    selfBrowserSurface: 'exclude'
  };
}

function preferHardwareCodec(pc) {
  if (!pc || typeof RTCRtpSender === 'undefined' || !RTCRtpSender.getCapabilities) return;
  const caps = RTCRtpSender.getCapabilities('video');
  if (!caps || !caps.codecs) return;

  const choice = el.codecSelect ? el.codecSelect.value : 'h264';
  const targetMime = `video/${choice}`;
  const primary = [];
  const secondary = [];
  const others = [];
  for (const codec of caps.codecs) {
    const mime = (codec.mimeType || '').toLowerCase();
    if (mime === targetMime) primary.push(codec);
    else if (mime === 'video/h264' || mime === 'video/vp8' || mime === 'video/vp9') secondary.push(codec);
    else others.push(codec);
  }
  const preferred = [...primary, ...secondary, ...others];

  for (const transceiver of pc.getTransceivers()) {
    if (transceiver.sender?.track?.kind === 'video' && transceiver.setCodecPreferences) {
      try {
        transceiver.setCodecPreferences(preferred);
      } catch (_) {}
    }
  }
}

async function applyCallBitrate(call) {
  const pc = call.peerConnection;
  if (!pc) return;
  const resKey = el.resolutionSelect.value;
  const preset = RESOLUTION_MAP[resKey] || RESOLUTION_MAP['1080'];
  for (const sender of pc.getSenders()) {
    if (sender.track && sender.track.kind === 'video') {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.degradationPreference = 'maintain-framerate';
      params.encodings[0].maxBitrate = preset.bitrate;
      params.encodings[0].maxFramerate = Number(el.fpsSelect.value) || 60;
      params.encodings[0].scaleResolutionDownBy = 1.0;
      params.encodings[0].priority = 'high';
      params.encodings[0].networkPriority = 'high';
      try {
        await sender.setParameters(params);
      } catch (_) {}
    }
  }
}

function callViewer(viewerId) {
  if (!state.peer || !state.localStream || viewerId === state.clientId) return;
  closeOutgoingCall(viewerId);
  const call = state.peer.call(viewerId, state.localStream);
  if (!call) return;
  state.outgoingCalls.set(viewerId, call);
  if (call.peerConnection) {
    preferHardwareCodec(call.peerConnection);
  }
  setTimeout(() => applyCallBitrate(call), 400);
  call.on('close', () => closeOutgoingCall(viewerId));
  call.on('error', () => closeOutgoingCall(viewerId));
}

function closeOutgoingCall(viewerId) {
  const call = state.outgoingCalls.get(viewerId);
  if (call) {
    try { call.close(); } catch (_) {}
    state.outgoingCalls.delete(viewerId);
  }
}

function closeIncomingCall(sharerId) {
  const call = state.incomingCalls.get(sharerId);
  if (call) {
    try { call.close(); } catch (_) {}
    state.incomingCalls.delete(sharerId);
  }
  state.remoteStreams.delete(sharerId);
  if (state.activeStreamId === sharerId) {
    selectStream(null);
  }
}

function notifyShareState(isSharing) {
  if (state.isHost) {
    const me = state.participants.find((p) => p.id === state.clientId);
    if (me) me.isSharing = isSharing;
    const text = isSharing
      ? `${state.name} 님이 화면 공유를 시작했습니다.`
      : `${state.name} 님이 화면 공유를 종료했습니다.`;
    hostSyncParticipants(text);
  } else if (state.hostConn && state.hostConn.open) {
    state.hostConn.send({ type: 'stream-state', isSharing });
  }
}

async function startShare() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    showToast('이 브라우저는 화면 공유 API를 지원하지 않습니다.');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia(getCaptureConstraints());
    if (state.localStream) {
      state.localStream.getTracks().forEach((t) => t.stop());
    }

    state.localStream = stream;
    state.isSharing = true;

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      if ('contentHint' in videoTrack) {
        videoTrack.contentHint = 'motion';
      }
      videoTrack.onended = () => stopShare();
    }

    el.shareBtn.classList.add('hidden');
    el.stopShareBtn.classList.remove('hidden');

    notifyShareState(true);

    for (const p of state.participants) {
      if (p.id !== state.clientId) {
        callViewer(p.id);
      }
    }

    selectStream('local');
    showToast('화면 공유를 시작했습니다.');
  } catch (err) {
    if (err.name !== 'NotAllowedError') {
      showToast('화면 공유를 시작할 수 없습니다: ' + err.message);
    }
  }
}

function stopShare() {
  if (!state.isSharing && !state.localStream) return;
  state.isSharing = false;

  if (state.localStream) {
    state.localStream.getTracks().forEach((t) => t.stop());
    state.localStream = null;
  }

  for (const vid of Array.from(state.outgoingCalls.keys())) {
    closeOutgoingCall(vid);
  }

  el.shareBtn.classList.remove('hidden');
  el.stopShareBtn.classList.add('hidden');

  if (state.activeStreamId === 'local') {
    selectStream(null);
  }

  notifyShareState(false);
}

async function updateLiveConstraints() {
  if (!state.isSharing || !state.localStream) return;
  const videoTrack = state.localStream.getVideoTracks()[0];
  if (!videoTrack) return;

  const { video } = getCaptureConstraints();
  try {
    await videoTrack.applyConstraints(video);
  } catch (_) {}

  for (const call of state.outgoingCalls.values()) {
    await applyCallBitrate(call);
  }
  showToast(`화질 설정 적용: ${el.resolutionSelect.value} / ${el.fpsSelect.value} FPS`);
}

function leaveRoom() {
  stopShare();
  for (const sid of Array.from(state.incomingCalls.keys())) {
    closeIncomingCall(sid);
  }
  if (state.hostConn) {
    try { state.hostConn.close(); } catch (_) {}
    state.hostConn = null;
  }
  for (const conn of state.guestConns.values()) {
    try { conn.close(); } catch (_) {}
  }
  state.guestConns.clear();
  if (state.peer) {
    try { state.peer.destroy(); } catch (_) {}
    state.peer = null;
  }
  state.clientId = '';
  state.participants = [];
  el.chatMessages.innerHTML = '';
  el.appShell.classList.add('hidden');
  el.joinOverlay.classList.remove('hidden');
}

async function pollStats() {
  if (!state.statsVisible || !state.activeStreamId) return;

  let pc = null;
  let isOutbound = false;

  if (state.activeStreamId === 'local') {
    const firstCall = state.outgoingCalls.values().next().value;
    pc = firstCall ? firstCall.peerConnection : null;
    isOutbound = true;
  } else {
    const call = state.incomingCalls.get(state.activeStreamId);
    pc = call ? call.peerConnection : null;
  }

  const videoTrack = el.stageVideo.srcObject?.getVideoTracks?.()[0];
  const settings = videoTrack ? videoTrack.getSettings() : {};
  if (settings.width && settings.height) {
    el.statRes.textContent = `${settings.width}x${settings.height}`;
    el.streamMetaLabel.textContent = `${settings.width}x${settings.height}`;
  }
  if (settings.frameRate) {
    el.statFps.textContent = `${Math.round(settings.frameRate)} FPS`;
  }

  if (!pc) {
    el.statConn.textContent = state.activeStreamId === 'local' ? '송출 대기 중' : '-';
    el.statBitrate.textContent = '-';
    return;
  }

  el.statConn.textContent = pc.connectionState || 'connected';

  try {
    const stats = await pc.getStats();
    let totalBytes = 0;
    let fps = null;
    let width = null;
    let height = null;

    stats.forEach((report) => {
      if (isOutbound && report.type === 'outbound-rtp' && report.kind === 'video') {
        totalBytes += report.bytesSent || 0;
        fps = report.framesPerSecond || fps;
        width = report.frameWidth || width;
        height = report.frameHeight || height;
      } else if (!isOutbound && report.type === 'inbound-rtp' && report.kind === 'video') {
        totalBytes += report.bytesReceived || 0;
        fps = report.framesPerSecond || fps;
        width = report.frameWidth || width;
        height = report.frameHeight || height;
      }
    });

    const now = performance.now();
    if (state.lastStatsTime > 0 && totalBytes >= state.lastBytes) {
      const dt = (now - state.lastStatsTime) / 1000;
      const kbps = Math.round(((totalBytes - state.lastBytes) * 8) / dt / 1000);
      el.statBitrate.textContent = kbps >= 1000 ? `${(kbps / 1000).toFixed(2)} Mbps` : `${kbps} kbps`;
    }
    state.lastBytes = totalBytes;
    state.lastStatsTime = now;

    if (width && height) el.statRes.textContent = `${width}x${height}`;
    if (fps) el.statFps.textContent = `${Math.round(fps)} FPS`;
  } catch (_) {}
}

// Event Listeners
el.randomRoomBtn.addEventListener('click', () => {
  el.roomInput.value = generateRoomCode();
});

el.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = el.nicknameInput.value.trim();
  const room = el.roomInput.value.trim();
  if (!name || !room) return;
  connectToRoom(room, name);
});

el.copyInviteBtn.addEventListener('click', async () => {
  const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(state.roomId)}`;
  try {
    await navigator.clipboard.writeText(url);
    showToast('초대 링크가 클립보드에 복사되었습니다!');
  } catch (_) {
    showToast(url);
  }
});

el.shareBtn.addEventListener('click', startShare);
el.emptyShareBtn.addEventListener('click', startShare);
el.changeSourceBtn.addEventListener('click', startShare);
el.stopShareBtn.addEventListener('click', stopShare);
el.leaveBtn.addEventListener('click', leaveRoom);

el.resolutionSelect.addEventListener('change', updateLiveConstraints);
el.fpsSelect.addEventListener('change', updateLiveConstraints);

el.unmutePrompt.addEventListener('click', () => {
  el.stageVideo.muted = false;
  el.stageVideo.volume = Number(el.volumeSlider.value) || 1;
  el.unmutePrompt.classList.add('hidden');
});

el.playPauseBtn.addEventListener('click', () => {
  if (el.stageVideo.paused) {
    el.stageVideo.play();
    el.playPauseBtn.textContent = '❚❚';
  } else {
    el.stageVideo.pause();
    el.playPauseBtn.textContent = '▶';
  }
});

el.muteBtn.addEventListener('click', () => {
  el.stageVideo.muted = !el.stageVideo.muted;
  el.muteBtn.textContent = el.stageVideo.muted ? '🔇' : '🔊';
});

el.volumeSlider.addEventListener('input', () => {
  const v = Number(el.volumeSlider.value);
  el.stageVideo.volume = v;
  if (state.activeStreamId !== 'local') {
    el.stageVideo.muted = v === 0;
  }
  el.muteBtn.textContent = el.stageVideo.muted ? '🔇' : '🔊';
});

el.pipBtn.addEventListener('click', async () => {
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else if (el.stageVideo.requestPictureInPicture) {
      await el.stageVideo.requestPictureInPicture();
    }
  } catch (_) {
    showToast('PIP 모드를 사용할 수 없습니다.');
  }
});

el.fullscreenBtn.addEventListener('click', () => {
  if (document.fullscreenElement) {
    document.exitFullscreen();
  } else {
    el.playerContainer.requestFullscreen().catch(() => {});
  }
});

el.statsToggleBtn.addEventListener('click', () => {
  state.statsVisible = !state.statsVisible;
  el.statsOverlay.classList.toggle('hidden', !state.statsVisible);
  state.lastBytes = 0;
  state.lastStatsTime = 0;
});

el.toggleChatBtn.addEventListener('click', () => {
  el.appShell.classList.toggle('chat-collapsed');
});

el.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = el.chatInput.value.trim();
  if (!text || !state.clientId) return;
  el.chatInput.value = '';

  if (state.isHost) {
    const msg = { type: 'chat', name: state.name, text, timestamp: Date.now() };
    appendChatMessage(msg);
    hostBroadcast(msg);
  } else if (state.hostConn && state.hostConn.open) {
    state.hostConn.send({ type: 'chat', text });
  } else {
    showToast('채팅 연결이 끊어졌습니다.');
  }
});

window.addEventListener('beforeunload', () => {
  if (state.peer) {
    try { state.peer.destroy(); } catch (_) {}
  }
});

setInterval(pollStats, 1000);
initFromUrl();
