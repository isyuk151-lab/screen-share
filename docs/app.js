const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

const RESOLUTION_MAP = {
  '720': { width: 1280, height: 720 },
  '1080': { width: 1920, height: 1080 },
  '1440': { width: 2560, height: 1440 },
  'source': {}
};

const state = {
  roomId: '',
  hostPeerId: '',
  name: '',
  peer: null,
  clientId: '',
  isHost: false,
  hostConn: null,
  guestConns: new Map(), // guestId -> DataConnection
  participants: [], // { id, name, isSharing }
  localStream: null,
  isSharing: false,
  outgoingPeers: new Map(), // viewerId -> RTCPeerConnection
  incomingPeers: new Map(), // sharerId -> RTCPeerConnection
  pendingIce: new Map(), // key -> RTCIceCandidateInit[]
  remoteStreams: new Map(), // sharerId -> MediaStream
  activeStreamId: null, // 'local' | sharerId | null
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
  appShell: document.getElementById('appShell'),
  roomTitle: document.getElementById('roomTitle'),
  copyInviteBtn: document.getElementById('copyInviteBtn'),
  participantCount: document.getElementById('participantCount'),
  participantList: document.getElementById('participantList'),
  resolutionSelect: document.getElementById('resolutionSelect'),
  fpsSelect: document.getElementById('fpsSelect'),
  bitrateSelect: document.getElementById('bitrateSelect'),
  codecSelect: document.getElementById('codecSelect'),
  degradationSelect: document.getElementById('degradationSelect'),
  bufferSelect: document.getElementById('bufferSelect'),
  audioToggle: document.getElementById('audioToggle'),
  disablePreviewToggle: document.getElementById('disablePreviewToggle'),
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
  emptyTitle: document.getElementById('emptyTitle'),
  emptyDesc: document.getElementById('emptyDesc'),
  unmutePrompt: document.getElementById('unmutePrompt'),
  statsOverlay: document.getElementById('statsOverlay'),
  statsToggleBtn: document.getElementById('statsToggleBtn'),
  statConn: document.getElementById('statConn'),
  statCodec: document.getElementById('statCodec'),
  statRes: document.getElementById('statRes'),
  statFps: document.getElementById('statFps'),
  statBitrate: document.getElementById('statBitrate'),
  statLimit: document.getElementById('statLimit'),
  statLoss: document.getElementById('statLoss'),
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
  return `sc-v2-${hex}-host`;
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
    if (el.disablePreviewToggle.checked) {
      el.stageVideo.srcObject = null;
      el.emptyTitle.textContent = '내 화면 송출 중 (미리보기 꺼짐)';
      el.emptyDesc.textContent = '송출 성능을 높이기 위해 내 화면 미리보기가 비활성화되어 있습니다.';
      el.emptyShareBtn.classList.add('hidden');
      el.emptyStage.classList.remove('hidden');
      el.playerControls.classList.add('hidden');
    } else {
      el.stageVideo.srcObject = state.localStream;
      el.stageVideo.muted = true;
      el.stageVideo.disableRemotePlayback = true;
      el.emptyStage.classList.add('hidden');
      el.playerControls.classList.remove('hidden');
      playVideoSafely();
    }
    el.unmutePrompt.classList.add('hidden');
    el.liveBadge.classList.remove('hidden');
    el.activeStreamerLabel.textContent = `${state.name} (내 화면)`;
    el.changeSourceBtn.classList.remove('hidden');
  } else if (key && state.remoteStreams.has(key)) {
    state.activeStreamId = key;
    el.stageVideo.srcObject = state.remoteStreams.get(key);
    el.stageVideo.muted = false;
    el.stageVideo.volume = Number(el.volumeSlider.value);
    el.stageVideo.disableRemotePlayback = true;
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
    el.emptyTitle.textContent = '현재 공유 중인 화면이 없습니다';
    el.emptyDesc.innerHTML = '왼쪽 설정을 확인한 뒤 <strong>화면 공유 시작</strong>을 눌러 창이나 화면을 공유해보세요.';
    el.emptyShareBtn.classList.remove('hidden');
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

// ---------- Signaling Relay ----------
function sendSignal(targetId, signalType, payload) {
  const msg = {
    type: 'rtc-signal',
    fromId: state.clientId,
    targetId,
    signalType,
    payload
  };
  if (state.isHost) {
    const conn = state.guestConns.get(targetId);
    if (conn && conn.open) conn.send(msg);
  } else if (state.hostConn && state.hostConn.open) {
    state.hostConn.send(msg);
  }
}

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

        conn.send({ type: 'welcome', participants: state.participants });
        hostSyncParticipants(`${guestName} 님이 입장했습니다.`, conn.peer);

        if (state.isSharing && state.localStream) {
          createOutgoingOffer(conn.peer);
        }
      } else if (data.type === 'rtc-signal') {
        if (data.targetId === state.clientId) {
          handleRtcSignal(data);
        } else {
          const targetConn = state.guestConns.get(data.targetId);
          if (targetConn && targetConn.open) {
            targetConn.send(data);
          }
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
      closeOutgoingPeer(conn.peer);
      closeIncomingPeer(conn.peer);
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

      for (const sharerId of Array.from(state.remoteStreams.keys())) {
        const p = state.participants.find((x) => x.id === sharerId);
        if (!p || !p.isSharing) {
          closeIncomingPeer(sharerId);
        }
      }

      if (state.isSharing && data.joinedId && data.joinedId !== state.clientId && !prevIds.has(data.joinedId)) {
        createOutgoingOffer(data.joinedId);
      }

      renderParticipants();
      if (data.systemText) {
        appendSystemMessage(data.systemText);
      }
    } else if (data.type === 'rtc-signal') {
      handleRtcSignal(data);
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

  const hostCandidate = new Peer(state.hostPeerId);

  hostCandidate.on('open', () => {
    state.peer = hostCandidate;
    setupHostMode(hostCandidate);
  });

  hostCandidate.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      hostCandidate.destroy();
      const guestPeer = new Peer();
      state.peer = guestPeer;
      guestPeer.on('open', () => setupGuestMode(guestPeer, state.hostPeerId));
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

// ---------- Native WebRTC Media Engine ----------
function applyPreferredCodec(pc) {
  if (!pc || typeof RTCRtpSender === 'undefined' || !RTCRtpSender.getCapabilities) return;
  const caps = RTCRtpSender.getCapabilities('video');
  if (!caps || !caps.codecs) return;

  const choice = el.codecSelect.value || 'h264';
  const targetMime = `video/${choice}`;
  const primary = [];
  const secondary = [];
  const others = [];

  for (const codec of caps.codecs) {
    const mime = (codec.mimeType || '').toLowerCase();
    if (mime === targetMime) primary.push(codec);
    else if (mime === 'video/h264' || mime === 'video/vp9' || mime === 'video/vp8') secondary.push(codec);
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

function tuneSdpBitrate(sdp, bitrateKbps) {
  const minKbps = Math.max(2000, Math.round(bitrateKbps * 0.4));
  const startKbps = Math.max(3000, Math.round(bitrateKbps * 0.8));
  const lines = sdp.split('\r\n');
  const out = [];
  let inVideo = false;
  let insertedB = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('m=video')) {
      inVideo = true;
      insertedB = false;
      out.push(line);
      continue;
    }
    if (line.startsWith('m=') && !line.startsWith('m=video')) {
      inVideo = false;
    }

    if (inVideo && line.startsWith('b=AS:')) {
      continue; // replace existing b=AS
    }

    if (inVideo && !insertedB && line.startsWith('c=')) {
      out.push(line);
      out.push(`b=AS:${bitrateKbps}`);
      insertedB = true;
      continue;
    }

    if (inVideo && line.startsWith('a=fmtp:')) {
      const cleaned = line
        .replace(/;?x-google-(min|start|max)-bitrate=\d+/g, '')
        .trim();
      const sep = cleaned.includes(' ') ? ';' : ' ';
      out.push(
        `${cleaned}${sep}x-google-min-bitrate=${minKbps};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${bitrateKbps}`
      );
      continue;
    }

    out.push(line);
  }
  return out.join('\r\n');
}

async function applySenderParams(pc) {
  const bitrateKbps = Number(el.bitrateSelect.value) || 12000;
  const fps = Number(el.fpsSelect.value) || 60;
  const degradation = el.degradationSelect.value || 'maintain-resolution';

  for (const sender of pc.getSenders()) {
    if (sender.track && sender.track.kind === 'video') {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.degradationPreference = degradation;
      params.encodings[0].maxBitrate = bitrateKbps * 1000;
      params.encodings[0].maxFramerate = fps;
      params.encodings[0].scaleResolutionDownBy = 1.0;
      params.encodings[0].priority = 'high';
      params.encodings[0].networkPriority = 'high';
      try {
        await sender.setParameters(params);
      } catch (_) {}
    }
  }
}

function applyReceiverBuffer(pc) {
  if (!pc || !pc.getReceivers) return;
  const delay = Number(el.bufferSelect.value);
  for (const receiver of pc.getReceivers()) {
    if ('playoutDelayHint' in receiver) {
      try {
        receiver.playoutDelayHint = Number.isFinite(delay) ? delay : 0.08;
      } catch (_) {}
    }
  }
}

async function createOutgoingOffer(viewerId) {
  if (!state.localStream || viewerId === state.clientId) return;
  closeOutgoingPeer(viewerId);

  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  state.outgoingPeers.set(viewerId, pc);

  for (const track of state.localStream.getTracks()) {
    pc.addTrack(track, state.localStream);
  }

  applyPreferredCodec(pc);

  pc.onicecandidate = (e) => {
    if (e.candidate) {
      sendSignal(viewerId, 'ice', { role: 'from-sharer', candidate: e.candidate });
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') {
      applySenderParams(pc);
    } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      closeOutgoingPeer(viewerId);
    }
  };

  const offer = await pc.createOffer();
  const bitrateKbps = Number(el.bitrateSelect.value) || 12000;
  const tunedSdp = tuneSdpBitrate(offer.sdp, bitrateKbps);
  await pc.setLocalDescription({ type: 'offer', sdp: tunedSdp });
  await applySenderParams(pc);
  sendSignal(viewerId, 'offer', { sdp: pc.localDescription });
}

async function handleIncomingOffer(sharerId, sdp) {
  closeIncomingPeer(sharerId);

  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  state.incomingPeers.set(sharerId, pc);

  const remoteStream = new MediaStream();
  state.remoteStreams.set(sharerId, remoteStream);

  pc.ontrack = (e) => {
    if (e.receiver && 'playoutDelayHint' in e.receiver) {
      try {
        const delay = Number(el.bufferSelect.value);
        e.receiver.playoutDelayHint = Number.isFinite(delay) ? delay : 0.08;
      } catch (_) {}
    }
    remoteStream.addTrack(e.track);
    if (!state.activeStreamId || state.activeStreamId === sharerId) {
      selectStream(sharerId);
    } else {
      renderStreamSwitcher();
    }
  };

  pc.onicecandidate = (e) => {
    if (e.candidate) {
      sendSignal(sharerId, 'ice', { role: 'from-viewer', candidate: e.candidate });
    }
  };

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      closeIncomingPeer(sharerId);
    }
  };

  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  await flushPendingIce(`in:${sharerId}`, pc);

  const answer = await pc.createAnswer();
  const bitrateKbps = Number(el.bitrateSelect.value) || 12000;
  const tunedSdp = tuneSdpBitrate(answer.sdp, bitrateKbps);
  await pc.setLocalDescription({ type: 'answer', sdp: tunedSdp });
  sendSignal(sharerId, 'answer', { sdp: pc.localDescription });
}

async function handleRtcSignal({ fromId, signalType, payload }) {
  if (signalType === 'offer') {
    await handleIncomingOffer(fromId, payload.sdp);
  } else if (signalType === 'answer') {
    const pc = state.outgoingPeers.get(fromId);
    if (pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      await flushPendingIce(`out:${fromId}`, pc);
      await applySenderParams(pc);
    }
  } else if (signalType === 'ice') {
    const isFromSharer = payload.role === 'from-sharer';
    const pc = isFromSharer ? state.incomingPeers.get(fromId) : state.outgoingPeers.get(fromId);
    const key = `${isFromSharer ? 'in' : 'out'}:${fromId}`;

    if (pc && pc.remoteDescription) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch (_) {}
    } else {
      if (!state.pendingIce.has(key)) state.pendingIce.set(key, []);
      state.pendingIce.get(key).push(payload.candidate);
    }
  }
}

async function flushPendingIce(key, pc) {
  const queue = state.pendingIce.get(key);
  if (!queue || queue.length === 0) return;
  state.pendingIce.delete(key);
  for (const c of queue) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(c));
    } catch (_) {}
  }
}

function closeOutgoingPeer(viewerId) {
  const pc = state.outgoingPeers.get(viewerId);
  if (pc) {
    pc.close();
    state.outgoingPeers.delete(viewerId);
  }
  state.pendingIce.delete(`out:${viewerId}`);
}

function closeIncomingPeer(sharerId) {
  const pc = state.incomingPeers.get(sharerId);
  if (pc) {
    pc.close();
    state.incomingPeers.delete(sharerId);
  }
  state.remoteStreams.delete(sharerId);
  state.pendingIce.delete(`in:${sharerId}`);
  if (state.activeStreamId === sharerId) {
    selectStream(null);
  }
}

function getCaptureConstraints() {
  const resKey = el.resolutionSelect.value;
  const fps = Number(el.fpsSelect.value) || 60;
  const preset = RESOLUTION_MAP[resKey] || RESOLUTION_MAP['1080'];

  const videoConstraints = {
    frameRate: { ideal: fps, max: fps }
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
        videoTrack.contentHint =
          el.degradationSelect.value === 'maintain-resolution' ? 'detail' : 'motion';
      }
      videoTrack.onended = () => stopShare();
    }

    el.shareBtn.classList.add('hidden');
    el.stopShareBtn.classList.remove('hidden');

    notifyShareState(true);

    for (const p of state.participants) {
      if (p.id !== state.clientId) {
        await createOutgoingOffer(p.id);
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

  for (const vid of Array.from(state.outgoingPeers.keys())) {
    closeOutgoingPeer(vid);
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
  if (videoTrack) {
    if ('contentHint' in videoTrack) {
      videoTrack.contentHint =
        el.degradationSelect.value === 'maintain-resolution' ? 'detail' : 'motion';
    }
    const { video } = getCaptureConstraints();
    try {
      await videoTrack.applyConstraints(video);
    } catch (_) {}
  }

  for (const pc of state.outgoingPeers.values()) {
    await applySenderParams(pc);
  }
  showToast('송출 품질 설정이 실시간으로 반영되었습니다.');
}

function leaveRoom() {
  stopShare();
  for (const sid of Array.from(state.incomingPeers.keys())) {
    closeIncomingPeer(sid);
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
    pc = state.outgoingPeers.values().next().value || null;
    isOutbound = true;
  } else {
    pc = state.incomingPeers.get(state.activeStreamId) || null;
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
    el.statCodec.textContent = '-';
    el.statBitrate.textContent = '-';
    el.statLimit.textContent = '-';
    el.statLoss.textContent = '-';
    return;
  }

  el.statConn.textContent = pc.connectionState || 'connected';

  try {
    const stats = await pc.getStats();
    const codecs = new Map();
    stats.forEach((r) => {
      if (r.type === 'codec') codecs.set(r.id, r.mimeType || '');
    });

    let totalBytes = 0;
    let fps = null;
    let width = null;
    let height = null;
    let codecName = '-';
    let limitReason = '-';
    let lossText = '-';

    stats.forEach((report) => {
      if (isOutbound && report.type === 'outbound-rtp' && report.kind === 'video') {
        totalBytes += report.bytesSent || 0;
        fps = report.framesPerSecond || fps;
        width = report.frameWidth || width;
        height = report.frameHeight || height;
        if (report.codecId && codecs.has(report.codecId)) {
          codecName = codecs.get(report.codecId).replace('video/', '');
        }
        const reasonMap = {
          none: '제한 없음',
          cpu: 'CPU 부족',
          bandwidth: '대역폭 부족',
          other: '기타'
        };
        limitReason = reasonMap[report.qualityLimitationReason] || report.qualityLimitationReason || '-';
      } else if (!isOutbound && report.type === 'inbound-rtp' && report.kind === 'video') {
        totalBytes += report.bytesReceived || 0;
        fps = report.framesPerSecond || fps;
        width = report.frameWidth || width;
        height = report.frameHeight || height;
        if (report.codecId && codecs.has(report.codecId)) {
          codecName = codecs.get(report.codecId).replace('video/', '');
        }
        lossText = `손실 ${report.packetsLost || 0} / 드랍 ${report.framesDropped || 0}`;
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

    el.statCodec.textContent = codecName;
    if (width && height) el.statRes.textContent = `${width}x${height}`;
    if (fps) el.statFps.textContent = `${Math.round(fps)} FPS`;
    el.statLimit.textContent = isOutbound ? limitReason : '수신 모드';
    el.statLoss.textContent = isOutbound ? '-' : lossText;
  } catch (_) {}
}

// ---------- Event Listeners ----------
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
el.bitrateSelect.addEventListener('change', updateLiveConstraints);
el.degradationSelect.addEventListener('change', updateLiveConstraints);

el.codecSelect.addEventListener('change', async () => {
  if (!state.isSharing) return;
  for (const viewerId of Array.from(state.outgoingPeers.keys())) {
    await createOutgoingOffer(viewerId);
  }
  showToast(`코덱을 ${el.codecSelect.value.toUpperCase()}로 재연결했습니다.`);
});

el.bufferSelect.addEventListener('change', () => {
  for (const pc of state.incomingPeers.values()) {
    applyReceiverBuffer(pc);
  }
  showToast('수신 버퍼 설정이 적용되었습니다.');
});

el.disablePreviewToggle.addEventListener('change', () => {
  if (state.activeStreamId === 'local') {
    selectStream('local');
  }
});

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
