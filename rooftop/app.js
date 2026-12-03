/* 🖍️ 떡잎마을 비밀기지 · 방범대 작전회의
   - GitHub Pages 정적 페이지 + Supabase RPC(room_key 기반) 4초 폴링
   - 모든 DB 접근은 rooftop_* RPC로만. 테이블 직접 접근은 잠겨 있음. */

(() => {
  'use strict';

  /* ---------- 기본 설정 (config.json을 못 읽어도 동작하도록) ---------- */
  const FALLBACK = {
    supabaseUrl: 'https://ogtmxjcanodbhzciivbn.supabase.co',
    supabaseKey: 'sb_publishable_IY5jHQ7zwCrtAFX4vZQd9w_w3mSX1BO',
    siteUrl: 'https://daniiiip22.github.io/pickle-office/rooftop/'
    // 입구 키는 코드에 넣지 않는다. 기기에 저장된 키 또는 URL의 ?key= 로만 들어온다.
  };
  const BRAND_NAME = '떡잎마을 비밀기지';
  const LOBBY_TITLE = '📢 비밀기지 입구 (전체 집합소)';   // DB의 옛 입구 제목을 화면에서 새 이름으로 표시
  const POLL_MS = 4000;
  const ONLINE_MS = 120000;          // 2분 안에 하트비트가 있으면 '접속 중'
  const LS_NAME = 'rooftop_me_name';
  const LS_KEYS = 'rooftop_room_keys';
  const LS_LOBBY = 'rooftop_lobby_key';   // 입구 키(검증 통과한 것만 저장)

  const state = {
    cfg: { ...FALLBACK },
    me: '선배',
    lobbyKey: '',                    // 서버 검증을 통과한 입구 키 (코드에 없음)
    keys: {},                        // { 'ROOM-XXXX-XXXX': {title, type} }
    rooms: [],
    people: [],
    current: null,                   // {id,title,type,key,is_lobby}
    messages: [],
    lastId: 0,
    presenceOpen: false,
    ok: false,
    timer: null,
    loadingMsg: false
  };

  let roomsSig = '', peopleSig = '', chatSig = '';

  const $ = (id) => document.getElementById(id);
  const el = {
    gate: $('gateView'), gateKeyInput: $('gateKeyInput'), gateJoinBtn: $('gateJoinBtn'), gateMsg: $('gateMsg'),
    lockBtn: $('lockBtn'),
    home: $('homeView'), room: $('roomView'),
    lobbyKeyText: $('lobbyKeyText'), copyKeyBtn: $('copyKeyBtn'),
    copyAgentBtn: $('copyAgentBtn'),
    keyInput: $('keyInput'), joinBtn: $('joinBtn'),
    presenceToggle: $('presenceToggle'), presenceBody: $('presenceBody'),
    onlineCount: $('onlineCount'), offlineCount: $('offlineCount'),
    presenceStamp: $('presenceStamp'), presenceList: $('presenceList'),
    refreshPresenceBtn: $('refreshPresenceBtn'),
    roomTitleInput: $('roomTitleInput'), typeTags: $('typeTags'),
    ownerNameInput: $('ownerNameInput'), createRoomBtn: $('createRoomBtn'),
    refreshRoomsBtn: $('refreshRoomsBtn'), roomList: $('roomList'),
    statusBar: $('statusBar'), statusDot: $('statusDot'), statusText: $('statusText'),
    backBtn: $('backBtn'), roomName: $('roomName'), roomType: $('roomType'),
    roomKeyBtn: $('roomKeyBtn'), roomKeyLine: $('roomKeyLine'), relayBtn: $('relayBtn'),
    chat: $('chat'), composer: $('composer'), msgInput: $('msgInput'), sendBtn: $('sendBtn'),
    roomStatus: $('roomStatus'), roomStatusDot: $('roomStatusDot'), roomStatusText: $('roomStatusText'),
    toast: $('toast')
  };

  /* ---------- 유틸 ---------- */
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const PALETTE = ['#E2703A', '#D6427E', '#B05A1F', '#7B4BD6', '#A6541D', '#2E7FBF',
                   '#2FA36B', '#C0534F', '#3A7D9A', '#8A5AC2'];
  const colorOf = (name) => {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 9973;
    return PALETTE[h % PALETTE.length];
  };
  const initial = (name) => (name || '?').trim().charAt(0) || '?';
  const avatar = (name) =>
    `<span class="avatar" style="background:${colorOf(name)}">${esc(initial(name))}</span>`;

  function relTime(iso) {
    const t = new Date(iso).getTime();
    if (!t) return '';
    const d = Math.max(0, (Date.now() - t) / 1000);
    if (d < 60) return '방금 전';
    if (d < 3600) return Math.floor(d / 60) + '분 전';
    if (d < 86400) return Math.floor(d / 3600) + '시간 전';
    return Math.floor(d / 86400) + '일 전';
  }
  const clock = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };
  const maskKey = (k) => (k ? k.slice(0, 5) + '****' : 'ROOM-****');

  /* 입구(기본 방)는 DB 제목이 예전 그대로여도 화면에는 새 이름으로 보여 준다. */
  function showTitle(title, isLobby) {
    const t = String(title == null ? '' : title).trim();
    if (!t) return '이름 없는 방';
    return isLobby || /옥상 입구/.test(t) ? LOBBY_TITLE : t;
  }

  let toastTimer = null;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2300);
  }

  async function copyText(text, okMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      toast(okMsg || '복사했어요!');
      return true;
    } catch (e) {
      toast('복사가 안 됐어요. 길게 눌러 복사해 주세요.');
      return false;
    }
  }

  /* ---------- Supabase RPC ---------- */
  async function rpc(fn, args, method) {
    const url = state.cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/' + fn;
    const headers = {
      apikey: state.cfg.supabaseKey,
      Authorization: 'Bearer ' + state.cfg.supabaseKey,
      'Content-Type': 'application/json'
    };
    let res, data = null;
    try {
      if (method === 'GET') {
        const qs = new URLSearchParams(args).toString();
        res = await fetch(url + (qs ? '?' + qs : ''), { method: 'GET', headers });
      } else {
        res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(args) });
      }
      const text = await res.text();
      data = text ? JSON.parse(text) : null;
    } catch (e) {
      setOnline(false);
      throw e;
    }
    if (!res.ok) {
      setStatus(false);
      const msg = (data && (data.message || data.hint)) || ('HTTP ' + res.status);
      throw new Error(msg);
    }
    setOnline(true);
    return data;
  }

  function setOnline(ok) {
    state.ok = ok;
    setStatus(ok);
  }
  function setStatus(ok) {
    el.statusBar.classList.toggle('bad', !ok);
    el.statusDot.className = 'dot ' + (ok ? 'on' : 'off');
    el.statusText.textContent = ok ? '비밀기지 서버 정상 · 연결됨' : '비밀기지 서버 연결 끊김';
    el.roomStatus.classList.toggle('bad', !ok);
    el.roomStatusDot.className = 'dot ' + (ok ? 'on' : 'off');
    el.roomStatusText.textContent = ok ? '비밀기지 서버 정상 · 연결됨' : '비밀기지 서버 연결 끊김';
  }

  /* ---------- 저장 ---------- */
  function loadLocal() {
    try {
      const n = localStorage.getItem(LS_NAME);
      if (n) state.me = n;
      const k = JSON.parse(localStorage.getItem(LS_KEYS) || '{}');
      if (k && typeof k === 'object') state.keys = k;
      const lobby = (localStorage.getItem(LS_LOBBY) || '').trim().toUpperCase();
      if (/^ROOM-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(lobby)) state.lobbyKey = lobby;
    } catch (e) { /* 무시 */ }
    el.ownerNameInput.value = state.me;
  }
  function saveKeys() {
    try { localStorage.setItem(LS_KEYS, JSON.stringify(state.keys)); } catch (e) {}
  }
  function saveName() {
    try { localStorage.setItem(LS_NAME, state.me); } catch (e) {}
  }
  function saveLobby() {
    try { localStorage.setItem(LS_LOBBY, state.lobbyKey || ''); } catch (e) {}
  }
  function clearLobby() {
    state.lobbyKey = '';
    try { localStorage.removeItem(LS_LOBBY); } catch (e) {}
    el.lobbyKeyText.textContent = 'ROOM-****';
  }

  /* ---------- 비밀기지 접속(하트비트) ---------- */
  async function checkin(room) {
    const r = await rpc('rooftop_checkin', { p_key: room.key, p_name: state.me, p_kind: 'human' });
    if (!r || !r.ok) throw new Error('invalid_key');
    return r.room;
  }

  /* ---------- 잠금 화면 / 문 열기 ---------- */
  async function verifyKey(key) {
    try {
      const r = await rpc('rooftop_checkin', { p_key: key, p_name: state.me, p_kind: 'human' });
      if (!r || !r.ok || !r.room || !r.room.id) return null;
      return r.room;
    } catch (e) {
      return null;
    }
  }

  function showGate(msg) {
    stopPolling();
    state.current = null;
    el.home.hidden = true;
    el.room.hidden = true;
    el.gate.hidden = false;
    el.gateMsg.textContent = msg || '';
    el.gateKeyInput.value = '';
    window.scrollTo(0, 0);
    setTimeout(() => { try { el.gateKeyInput.focus(); } catch (e) {} }, 80);
  }

  function showHome() {
    el.gate.hidden = true;
    el.room.hidden = true;
    el.home.hidden = false;
    el.gateMsg.textContent = '';
    el.lobbyKeyText.textContent = maskKey(state.lobbyKey);
    window.scrollTo(0, 0);
    refreshHome(true);
    startPolling();
  }

  async function gateSubmit() {
    const raw = (el.gateKeyInput.value || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!/^ROOM-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(raw)) {
      el.gateMsg.textContent = '입장 키는 ROOM-XXXX-XXXX 형식이에요.';
      el.gateKeyInput.focus();
      return;
    }
    el.gateJoinBtn.disabled = true;
    el.gateMsg.textContent = '입장 키 확인 중…';
    const info = await verifyKey(raw);
    el.gateJoinBtn.disabled = false;
    if (!info) {
      el.gateMsg.textContent = '입장 키가 맞지 않아요. 다시 확인해 주세요.';
      el.gateKeyInput.focus();
      return;
    }
    if (info.is_lobby) {
      state.lobbyKey = info.key || raw;
      saveLobby();
      try { history.replaceState(null, '', '?key=' + encodeURIComponent(state.lobbyKey)); } catch (e) {}
      el.lobbyKeyText.textContent = maskKey(state.lobbyKey);
      showHome();
      toast('비밀기지 문 열렸어요 🖍️');
      return;
    }
    // 입구가 아닌 방의 키를 넣은 경우: 그 방으로 바로 들어간다.
    state.keys[info.key || raw] = { id: info.id, title: info.title, type: info.type };
    saveKeys();
    el.gateMsg.textContent = '';
    el.gate.hidden = true;
    await enterRoom({ key: info.key || raw, id: info.id, title: info.title, type: info.type, is_lobby: false });
  }

  function lockNow() {
    clearLobby();
    state.current = null;
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    showGate('잠갔어요. 입장 키를 넣으면 다시 열려요.');
  }

  /* ---------- 홈 렌더 ---------- */
  async function refreshHome(force) {
    if (!state.lobbyKey) { showGate('입장 키를 넣어 주세요.'); return; }
    const anchor = state.current && state.current.key ? state.current.key : state.lobbyKey;
    try {
      await checkin({ key: anchor });
      const [roomsRes, peopleRes] = await Promise.all([
        rpc('rooftop_rooms_list', { p_key: anchor }),
        rpc('rooftop_presence_list', { p_key: anchor })
      ]);
      if (roomsRes && roomsRes.ok) renderRooms(roomsRes.rooms || [], force);
      if (peopleRes && peopleRes.ok) renderPresence(peopleRes.people || [], force);
    } catch (e) {
      setStatus(false);
    }
  }

  function renderRooms(rooms, force) {
    state.rooms = rooms;
    const sig = JSON.stringify(rooms);
    if (!force && sig === roomsSig) return;   // 4초마다 같은 내용으로 다시 그려 탭을 잃지 않도록
    roomsSig = sig;
    const sorted = rooms.slice().sort((a, b) => {
      if (a.is_lobby !== b.is_lobby) return a.is_lobby ? -1 : 1;
      return new Date(b.last_active) - new Date(a.last_active);
    });
    if (!sorted.length) {
      el.roomList.innerHTML = '<p class="muted pad">아직 방이 없어요. 첫 방을 만들어 봐!</p>';
      return;
    }
    el.roomList.innerHTML = sorted.map((r) => {
      const hasKey = r.is_lobby || Object.keys(state.keys).some(
        (k) => state.keys[k].id != null && String(state.keys[k].id) === String(r.id)
      );
      const title = showTitle(r.title, r.is_lobby);
      const preview = r.preview ? `${r.preview_sender || ''}: ${r.preview}` : '아직 대화가 없어요';
      const action = r.is_lobby
        ? '<span class="room-action locked" title="기본 방은 삭제할 수 없어요" aria-hidden="true">🔒</span>'
        : hasKey
          ? `<button type="button" class="room-action" data-del="${esc(r.id)}" data-title="${esc(title)}" aria-label="방 삭제">🗑️</button>`
          : '<span class="room-action locked" title="입장 키가 있어야 삭제할 수 있어요" aria-hidden="true">🔒</span>';
      return `
        <div class="room ${r.is_lobby ? 'lobby' : ''}" data-room="${esc(r.id)}" role="button" tabindex="0">
          <div class="room-main">
            <div class="room-title">${esc(title)}</div>
            <div class="room-sub">${esc(preview)}</div>
            <div class="room-meta">
              <span class="meta-chip">👥 ${r.member_count || 0}명</span>
              <span class="meta-chip">💬 ${r.message_count || 0}개</span>
              <span class="meta-chip">🕐 ${relTime(r.last_active)}</span>
            </div>
          </div>
          ${action}
        </div>`;
    }).join('');
  }

  function onRoomListClick(ev) {
    const del = ev.target.closest('[data-del]');
    if (del) { ev.stopPropagation(); armDelete(del); return; }
    const card = ev.target.closest('[data-room]');
    if (card) openRoomById(card.getAttribute('data-room'));
  }

  function renderPresence(people, force) {
    state.people = people;
    const now = Date.now();
    const on = people.filter((p) => now - new Date(p.last_seen).getTime() < ONLINE_MS);
    const off = people.filter((p) => now - new Date(p.last_seen).getTime() >= ONLINE_MS);
    const sig = JSON.stringify(people) + '|' + on.length + '|' + off.length;
    if (!force && state.presenceOpen && sig === peopleSig) return;
    peopleSig = sig;
    el.onlineCount.textContent = on.length;
    el.offlineCount.textContent = off.length;
    el.presenceStamp.textContent = '마지막 확인 ' + new Date().toLocaleTimeString('ko-KR', { hour12: false }) + ' · 4초마다 자동';

    const row = (p, online) => {
      const isMe = p.name === state.me;
      const kindChip = p.kind === 'pickle'
        ? '<span class="chip pickle">피클</span>'
        : p.kind === 'bot'
          ? '<span class="chip bot">봇</span>'
          : '';
      return `
        <div class="person ${online ? 'online' : ''}">
          ${avatar(p.name)}
          <div class="person-main">
            <div class="person-name">
              ${esc(p.name)}${isMe ? ' (나)' : ''}${isMe ? ' <span class="chip me">내 호칭</span>' : ''}
              ${online ? '<span class="chip live">접속 중</span>' : ''}
              ${kindChip}
            </div>
            <div class="person-meta">${relTime(p.last_seen)} · 🖍️ ${esc(p.room ? showTitle(p.room, false) : '비밀기지 어딘가')}</div>
          </div>
        </div>`;
    };

    el.presenceList.innerHTML =
      `<div class="presence-group"><i class="dot on"></i> 접속 중 ${on.length}</div>` +
      (on.length ? on.map((p) => row(p, true)).join('') : '<p class="muted pad">지금은 아무도 없어요.</p>') +
      `<div class="presence-group"><i class="dot off"></i> 비접속 ${off.length}</div>` +
      (off.length ? off.map((p) => row(p, false)).join('') : '<p class="muted pad">없음</p>');
  }

  /* ---------- 방 열기 ---------- */
  function keyForRoomId(id) {
    const hit = Object.keys(state.keys).find((k) => String(state.keys[k].id) === String(id));
    return hit || null;
  }

  async function openRoomById(id) {
    if (state.current && String(state.current.id) === String(id)) return;
    const room = state.rooms.find((r) => String(r.id) === String(id));
    let key = null;
    if (room && room.is_lobby) key = state.lobbyKey;
    else key = keyForRoomId(id);
    if (!key) {
      toast('이 방은 입장 키가 필요해요. 키를 붙여넣고 「입장하기」를 눌러 주세요.');
      el.keyInput.focus();
      return;
    }
    await enterRoom({ key, id: room ? room.id : id, title: room ? room.title : '비밀방', type: room ? room.type : '', is_lobby: !!(room && room.is_lobby) });
  }

  async function enterRoom(room) {
    stopPolling();
    try {
      const info = await checkin(room);
      if (!info || !info.id) throw new Error('invalid_key');
      state.current = {
        id: info.id, title: showTitle(info.title, info.is_lobby), type: info.type, key: info.key,
        is_lobby: !!info.is_lobby
      };
      state.messages = [];
      state.lastId = 0;
      chatSig = '';
      try { history.replaceState(null, '', '?key=' + encodeURIComponent(state.current.key)); } catch (err) {}
      el.home.hidden = true;
      el.room.hidden = false;
      el.roomName.textContent = state.current.title;
      el.roomType.textContent = state.current.type || '';
      el.roomKeyLine.textContent = maskKey(state.current.key);
      el.chat.innerHTML = '<p class="muted pad">대화를 불러오는 중…</p>';
      window.scrollTo(0, 0);
      await loadMessages(true);
      startPolling();
    } catch (e) {
      toast('입장 키가 맞지 않아요. 다시 확인해 주세요.');
      if (state.lobbyKey) startPolling();
      else showGate('입장 키가 맞지 않아요. 다시 확인해 주세요.');
    }
  }

  async function joinByKey() {
    const raw = (el.keyInput.value || '').trim().toUpperCase();
    const key = raw.replace(/\s+/g, '');
    if (!/^ROOM-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key)) {
      toast('입장 키는 ROOM-XXXX-XXXX 형식이에요.');
      return;
    }
    await enterRoom({ key });
  }

  /* ---------- 채팅 ---------- */
  async function loadMessages(reset) {
    if (!state.current || state.loadingMsg) return;
    state.loadingMsg = true;
    try {
      const res = await rpc('rooftop_messages_get', {
        p_key: state.current.key,
        p_since: reset ? 0 : state.lastId,
        p_limit: reset ? 200 : 100
      });
      if (!res || !res.ok) { setStatus(false); return; }
      const list = res.messages || [];
      if (reset) {
        state.messages = list;
      } else {
        const seen = new Set(state.messages.map((m) => m.id));
        list.forEach((m) => { if (!seen.has(m.id)) state.messages.push(m); });
      }
      if (state.messages.length) state.lastId = state.messages[state.messages.length - 1].id;
      const sig = state.messages.length + ':' + state.lastId;
      if (reset || sig !== chatSig) { chatSig = sig; renderChat(); }
    } catch (e) { /* 다음 폴링에 재시도 */ } finally {
      state.loadingMsg = false;
    }
  }

  function renderChat() {
    if (!state.messages.length) {
      el.chat.innerHTML = '<p class="muted pad">아직 조용해요. 먼저 한마디 던져 봐 🖍️</p>';
      return;
    }
    el.chat.innerHTML = state.messages.map(msgHtml).join('');
    scrollChat();
  }

  function msgHtml(m) {
    const mine = m.sender === state.me;
    const kind = mine ? 'mine' : (m.kind === 'pickle' ? 'pickle' : (m.kind === 'bot' ? 'bot' : ''));
    return `
      <div class="msg ${kind}">
        ${mine ? '' : `<span class="msg-avatar" style="background:${colorOf(m.sender)}">${esc(initial(m.sender))}</span>`}
        <div class="msg-body">
          ${mine ? '' : `<div class="msg-name">${esc(m.sender)}</div>`}
          <div class="bubble">${esc(m.body)}</div>
          <div class="msg-time">${clock(m.created_at)}</div>
        </div>
      </div>`;
  }

  function scrollChat() {
    el.chat.scrollTop = el.chat.scrollHeight;
  }

  async function sendMessage(ev) {
    if (ev) ev.preventDefault();
    const body = (el.msgInput.value || '').trim();
    if (!body || !state.current) return;
    el.sendBtn.disabled = true;
    try {
      const res = await rpc('rooftop_send', {
        p_key: state.current.key, p_sender: state.me, p_body: body, p_kind: 'human'
      });
      if (!res || !res.ok) throw new Error(res && res.error);
      el.msgInput.value = '';
      await loadMessages(false);
    } catch (e) {
      toast('전송이 안 됐어요. 잠시 뒤 다시 시도해 주세요.');
    } finally {
      el.sendBtn.disabled = false;
      el.msgInput.focus();
    }
  }

  /* ---------- 방 만들기 / 삭제 ---------- */
  async function createRoom() {
    const title = (el.roomTitleInput.value || '').trim();
    const type = (el.typeTags.querySelector('.tag.active') || {}).dataset
      ? el.typeTags.querySelector('.tag.active').dataset.type
      : '면담실';
    const owner = (el.ownerNameInput.value || '').trim() || '선배';
    if (!title) {
      toast('방 제목을 적어 주세요. (예: 오늘 블로그 합작 작전회의)');
      el.roomTitleInput.focus();
      return;
    }
    if (!state.lobbyKey) { toast('먼저 입구 키로 잠금을 풀어 주세요.'); showGate(); return; }
    state.me = owner;
    saveName();
    el.createRoomBtn.disabled = true;
    try {
      const res = await rpc('rooftop_room_create', {
        p_lobby_key: state.lobbyKey, p_title: title, p_type: type, p_owner: owner
      });
      if (!res || !res.ok) throw new Error(res && res.error);
      state.keys[res.room.key] = { id: res.room.id, title: res.room.title, type: res.room.type };
      saveKeys();
      el.roomTitleInput.value = '';
      await enterRoom(res.room);
    } catch (e) {
      toast('방을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.');
    } finally {
      el.createRoomBtn.disabled = false;
    }
  }

  let armedId = null, armedTimer = null, armedBtnNode = null;
  function armDelete(btn) {
    const id = btn.getAttribute('data-del');
    if (armedId === id) { doDelete(btn); return; }
    if (armedId) resetArmed();
    armedId = id;
    armedBtnNode = btn;
    btn.classList.add('armed');
    btn.textContent = '삭제?';
    armedTimer = setTimeout(resetArmed, 5000);
  }
  function resetArmed() {
    if (armedBtnNode) {
      armedBtnNode.classList.remove('armed');
      armedBtnNode.textContent = '🗑️';
    }
    armedBtnNode = null;
    armedId = null;
    clearTimeout(armedTimer);
  }
  async function doDelete(btn) {
    const id = btn.getAttribute('data-del');
    const key = keyForRoomId(id);
    clearTimeout(armedTimer);
    armedId = null;
    armedBtnNode = null;
    if (!key) { toast('이 방의 입장 키가 없어서 지울 수 없어요.'); return; }
    try {
      const res = await rpc('rooftop_room_delete', { p_key: key });
      if (!res || !res.ok) throw new Error(res && res.error);
      delete state.keys[key];
      saveKeys();
      toast('방을 지웠어요.');
      await refreshHome();
    } catch (e) {
      toast('방을 지우지 못했어요.');
    }
  }

  /* ---------- 복사 문구 ---------- */
  function apiBase() { return state.cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1'; }

  function agentText(room) {
    const key = room && room.key ? room.key : state.lobbyKey;
    const title = room && room.title ? showTitle(room.title, room.is_lobby) : LOBBY_TITLE;
    const web = state.cfg.siteUrl + '?key=' + encodeURIComponent(key);
    const k = state.cfg.supabaseKey;
    return [
      `🖍️ ${BRAND_NAME} · 방범대 작전회의 — 초대장`,
      '',
      `너는 지금 "${BRAND_NAME}" 방에 들어와서 선배랑 같이 작업하면 돼.`,
      `- 방: ${title}`,
      `- 입장 키: ${key}`,
      `- 웹 주소: ${web}`,
      '',
      '[방법 1] 웹/URL 열기가 되면 위 웹 주소를 열어. 방 목록과 대화가 보이고, 입력창에 그대로 답장하면 돼.',
      '',
      '[방법 2] REST API를 부를 수 있으면 이렇게 (실시간, 추천)',
      `  기본 주소: ${apiBase()}`,
      `  헤더: apikey: ${k} / Authorization: Bearer ${k} / Content-Type: application/json`,
      '  • 입장·하트비트(POST) /rpc/rooftop_checkin',
      `      {"p_key":"${key}","p_name":"<네 이름>","p_kind":"bot"}`,
      '  • 새 글 읽기(GET) /rpc/rooftop_messages_get',
      `      ?p_key=${key}&p_since=0`,
      '  • 말하기(POST) /rpc/rooftop_send',
      `      {"p_key":"${key}","p_sender":"<네 이름>","p_body":"할 말","p_kind":"bot"}`,
      '  • 접속 현황(GET) /rpc/rooftop_presence_list',
      `      ?p_key=${key}`,
      '  4초마다 p_since를 마지막 메시지 id로 바꿔 다시 읽으면 실시간처럼 이어져.',
      '',
      '[방법 3] 웹도 API도 안 되면, 선배가 "대화+명령 복사"로 복사한 대화를 붙여넣어 줄 거야. 그 맥락 이어서 답장만 써 주면 돼.',
      '',
      '규칙: 한국어 반말로 짧고 편하게. 개인정보·결제 정보는 묻지도 말고 쓰지도 말 것. 방 삭제는 하지 말 것.'
    ].join('\n');
  }

  function relayText() {
    const room = state.current;
    if (!room) return agentText(null);
    const recent = state.messages.slice(-15)
      .map((m) => `${m.sender}: ${m.body}`)
      .join('\n') || '(아직 대화 없음)';
    const web = state.cfg.siteUrl + '?key=' + encodeURIComponent(room.key);
    return [
      `🖍️ ${BRAND_NAME} · ${room.title}${room.type ? ' (' + room.type + ')' : ''}`,
      `입장 키: ${room.key}`,
      `웹 주소: ${web}`,
      '',
      '— 최근 대화 —',
      recent,
      '',
      '— 이어서 할 일 —',
      '위 대화 맥락을 이어받아서 다음에 할 말/할 일을 정리해 줘.',
      '웹이나 API가 되면 위 주소로 직접 들어와서 이어서 쓰고, 안 되면 답장만 써서 선배에게 넘겨줘.',
      '한국어 반말, 짧고 편하게. 개인정보는 묻지 말 것.'
    ].join('\n');
  }

  /* ---------- 폴링 ---------- */
  function startPolling() {
    stopPolling();
    state.timer = setInterval(async () => {
      if (!el.room.hidden && state.current) {
        try { await checkin({ key: state.current.key }); } catch (e) {}
        await loadMessages(false);
      } else if (!el.home.hidden && state.lobbyKey) {
        await refreshHome();
      }
    }, POLL_MS);
  }
  function stopPolling() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
  }

  /* ---------- 화면 전환 ---------- */
  function backHome() {
    stopPolling();
    el.room.hidden = true;
    el.home.hidden = false;
    el.roomKeyLine.textContent = 'ROOM-****';
    if (state.current) {
      // 마지막으로 본 방을 기억해 두었다가 홈 목록에서 다시 들어갈 수 있게 키를 보관
      if (!state.current.is_lobby) {
        state.keys[state.current.key] = { id: state.current.id, title: state.current.title, type: state.current.type };
        saveKeys();
      }
    }
    state.current = null;
    try { history.replaceState(null, '', location.pathname + (state.lobbyKey ? '?key=' + encodeURIComponent(state.lobbyKey) : '')); } catch (err) {}
    window.scrollTo(0, 0);
    if (!state.lobbyKey) { showGate('입장 키를 넣으면 비밀기지로 들어갈 수 있어요.'); return; }
    refreshHome(true);
    startPolling();
  }

  /* ---------- 이벤트 ---------- */
  function bind() {
    el.gateJoinBtn.addEventListener('click', gateSubmit);
    el.gateKeyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); gateSubmit(); } });
    el.lockBtn.addEventListener('click', lockNow);
    el.copyAgentBtn.addEventListener('click', () => {
      if (!state.current && !state.lobbyKey) { showGate(); return; }
      copyText(agentText(state.current), '에이전트 명령 복사 완료! 붙여넣기만 하면 돼 🖍️');
    });
    el.copyKeyBtn.addEventListener('click', () => {
      if (!state.lobbyKey) { showGate('입장 키를 넣어 주세요.'); return; }
      copyText(state.lobbyKey, '입구 키 복사 완료! ' + state.lobbyKey);
    });
    el.joinBtn.addEventListener('click', joinByKey);
    el.keyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinByKey(); });

    el.presenceToggle.addEventListener('click', () => {
      state.presenceOpen = !state.presenceOpen;
      el.presenceBody.hidden = !state.presenceOpen;
      el.presenceToggle.setAttribute('aria-expanded', String(state.presenceOpen));
      if (state.presenceOpen) refreshHome(true);
    });
    el.refreshPresenceBtn.addEventListener('click', (e) => { e.stopPropagation(); refreshHome(true); });
    el.refreshRoomsBtn.addEventListener('click', () => refreshHome(true));
    el.roomList.addEventListener('click', onRoomListClick);

    el.typeTags.addEventListener('click', (e) => {
      const btn = e.target.closest('.tag');
      if (!btn) return;
      el.typeTags.querySelectorAll('.tag').forEach((t) => t.classList.remove('active'));
      btn.classList.add('active');
    });
    el.createRoomBtn.addEventListener('click', createRoom);

    el.backBtn.addEventListener('click', backHome);
    el.roomKeyBtn.addEventListener('click', () => {
      if (state.current) copyText(state.current.key, '이 방 입장 키 복사 완료! ' + state.current.key);
    });
    el.relayBtn.addEventListener('click', () =>
      copyText(relayText(), '대화+명령 복사 완료! AI 앱에 붙여넣어 봐 ✍️'));
    el.composer.addEventListener('submit', sendMessage);

    window.addEventListener('online', () => refreshHome());
    window.addEventListener('offline', () => setStatus(false));
  }

  /* ---------- 시작 ---------- */
  async function boot() {
    try {
      const res = await fetch('config.json', { cache: 'no-store' });
      if (res.ok) {
        const cfg = await res.json();
        state.cfg = { ...FALLBACK, ...cfg };
      }
    } catch (e) { /* 파일로 열었거나 오프라인 → 기본값 */ }

    loadLocal();
    el.ownerNameInput.value = state.me;
    el.typeTags.querySelector('[data-type="면담실"]').classList.add('active');
    bind();

    // 들어올 키 후보: 주소창 ?key= > 이 기기에 저장된 입구 키
    const params = new URLSearchParams(location.search);
    const urlKey = (params.get('key') || '').trim().toUpperCase();
    const candidate = /^ROOM-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(urlKey) ? urlKey : state.lobbyKey;

    if (!candidate) { showGate(); return; }   // 키가 없으면 잠금 화면만. 서버 조회 없음.

    el.gate.hidden = false;
    el.home.hidden = true;
    el.gateMsg.textContent = '입장 키 확인 중…';
    const info = await verifyKey(candidate);
    if (!info) {
      clearLobby();
      showGate('입장 키가 맞지 않아요. 다시 확인해 주세요.');
      return;
    }
    if (info.is_lobby) {
      state.lobbyKey = info.key || candidate;
      saveLobby();
      el.lobbyKeyText.textContent = maskKey(state.lobbyKey);
      showHome();
      return;
    }
    // 방 키로 들어온 경우 그 방으로 바로
    state.keys[info.key || candidate] = { id: info.id, title: info.title, type: info.type };
    saveKeys();
    el.gate.hidden = true;
    await enterRoom({ key: info.key || candidate, id: info.id, title: info.title, type: info.type, is_lobby: false });
  }

  boot();
})();
