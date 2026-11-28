(function () {
  "use strict";

  /* ---------------- 설정 & DB 모드 ---------------- */
  var CONFIG_PATH = "./config.json";
  var LS_KEY = "damongi-office-messages-v1";
  var AUTH_KEY = "pickle_office_auth";
  var POLL_MS = 4000;
  var TABLE = "/rest/v1/office_messages";

  var supabaseUrl = "";
  var supabaseKey = "";
  var messages = [];
  var pollTimer = null;
  var dbState = "checking"; // checking | live | local | error

  var auth = null;        // { access_token, refresh_token, expires_at }
  var lockMode = "login"; // login | signup
  var authBusy = false;
  var relocking = false;

  var $ = function (id) { return document.getElementById(id); };
  var dbBadge = $("dbBadge"), dbBadgeText = $("dbBadgeText");
  var dbBadge2 = $("dbBadge2"), dbBadge2Text = $("dbBadge2Text");
  var noticeEl = $("notice");
  var messagesEl = $("messages");
  var form = $("composer");
  var input = $("memoInput");
  var sendBtn = $("sendBtn");

  var appEl = $("app");
  var lockScreen = $("lockScreen");
  var lockForm = $("lockForm");
  var lockEmail = $("lockEmail");
  var lockPassword = $("lockPassword");
  var lockSubmit = $("lockSubmit");
  var lockHint = $("lockHint");
  var lockMsg = $("lockMsg");
  var lockSub = $("lockSub");
  var tabLogin = $("tabLogin");
  var tabSignup = $("tabSignup");
  var lockBtn = $("lockBtn");

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function normalizeUrl(u) {
    if (!u) return "";
    u = String(u).trim().replace(/\/+$/, "");
    return /^https?:\/\/[^\s]+$/i.test(u) ? u : "";
  }

  function setDbState(state) {
    dbState = state;
    var map = {
      checking: { text: "DB 확인 중…", cls: "off" },
      live: { text: "🟢 실시간 DB 연결됨", cls: "on" },
      local: { text: "임시 저장 모드", cls: "off" },
      error: { text: "DB 연결 오류", cls: "err" }
    };
    var s = map[state] || map.checking;
    [[dbBadge, dbBadgeText], [dbBadge2, dbBadge2Text]].forEach(function (pair) {
      pair[0].className = "badge " + s.cls + (state === "live" ? " no-dot" : "");
      pair[1].textContent = s.text;
    });
  }

  function setNotice(text, kind) {
    if (!text) { noticeEl.hidden = true; noticeEl.textContent = ""; return; }
    noticeEl.hidden = false;
    noticeEl.className = "notice" + (kind === "warn" ? " warn" : "");
    noticeEl.textContent = text;
  }

  /* ---------------- localStorage (DB 없을 때 임시 저장) ---------------- */
  function lsRead() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function lsWrite(arr) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(arr.slice(-200))); } catch (e) {}
  }

  /* ---------------- 렌더 ---------------- */
  function fmtTime(value) {
    if (!value) return "";
    var d = new Date(value);
    if (isNaN(d.getTime())) return "";
    try {
      return d.toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      return d.getHours() + ":" + ("0" + d.getMinutes()).slice(-2);
    }
  }

  function renderMessages(scroll) {
    var list = messages.slice(-120);
    if (!list.length) {
      messagesEl.innerHTML = '<div class="empty">아직 남긴 메모가 없어요.<br>피클에게 하고 싶은 말을 적어보세요 🖍️</div>';
      return;
    }
    var html = list.map(function (m) {
      var fromPickle = (m.sender || m.from) === "pickle";
      return '<div class="msg ' + (fromPickle ? "from-pickle" : "from-user") + '">' +
        '<div class="who">' + (fromPickle ? "피클 ㅍ" : "다몽이") + '</div>' +
        '<div class="body">' + esc(m.body || m.text) + '</div>' +
        '<time>' + esc(fmtTime(m.created_at || m.ts)) + '</time>' +
        '</div>';
    }).join("");
    messagesEl.innerHTML = html;
    if (scroll !== false) messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  /* ---------------- Supabase REST ---------------- */
  function apiHeaders(extra) {
    var h = {
      apikey: supabaseKey,
      Authorization: "Bearer " + (auth && auth.access_token ? auth.access_token : supabaseKey),
      Accept: "application/json"
    };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  function fetchRemote() {
    var path = TABLE + "?select=id,created_at,sender,body&order=id.asc&limit=200";
    return restRequest(path)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (rows) {
        if (!Array.isArray(rows)) throw new Error("bad payload");
        return rows.filter(function (m) {
          return m && typeof m.body === "string" && m.body.trim() !== "";
        });
      });
  }

  function refreshRemote(silent) {
    if (!supabaseUrl || !supabaseKey) return Promise.resolve();
    return fetchRemote().then(function (rows) {
      messages = rows;
      setDbState("live");
      if (dbState === "live") setNotice("");
      renderMessages();
    }).catch(function () {
      if (!auth) return; // 잠금 화면으로 돌아간 상태
      if (!silent) setDbState("error");
      setNotice("실시간 DB에 연결하지 못했어요. 잠시 뒤 다시 시도할게요.", "warn");
    });
  }

  function startPolling() {
    refreshRemote();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      if (document.hidden || !auth) return;
      refreshRemote(true);
    }, POLL_MS);
  }

  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  /* ---------------- 보내기 ---------------- */
  function sendMessage(text) {
    sendBtn.disabled = true;
    var done = function () { sendBtn.disabled = false; input.focus(); };

    if (supabaseUrl && supabaseKey) {
      restRequest(TABLE, {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "return=representation" },
        body: JSON.stringify({ sender: "damongi", body: text })
      }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return refreshRemote(true);
      }).then(done).catch(function () {
        if (!auth) { done(); return; } // 로그인이 풀려 잠금 화면으로 돌아간 경우
        messages.push({ id: "local-" + Date.now(), created_at: new Date().toISOString(), sender: "damongi", body: text });
        renderMessages();
        setNotice("DB에 바로 저장하지 못해 이 기기에만 남겨뒀어요. 연결되면 다시 확인해볼게요.", "warn");
        done();
      });
    } else {
      messages.push({ id: "local-" + Date.now(), created_at: new Date().toISOString(), sender: "damongi", body: text });
      lsWrite(messages);
      renderMessages();
      done();
    }
  }

  /* ---------------- 로그인 (Supabase Auth) ---------------- */
  function readAuth() {
    try {
      var raw = localStorage.getItem(AUTH_KEY);
      if (!raw) return null;
      var a = JSON.parse(raw);
      if (!a || !a.access_token) return null;
      return a;
    } catch (e) { return null; }
  }

  function saveAuth(data) {
    var prev = auth || {};
    auth = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || prev.refresh_token || "",
      expires_at: Number(data.expires_at) || (Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600))
    };
    try { localStorage.setItem(AUTH_KEY, JSON.stringify(auth)); } catch (e) {}
    return auth;
  }

  function clearAuth() {
    auth = null;
    try { localStorage.removeItem(AUTH_KEY); } catch (e) {}
  }

  function authExpired() {
    if (!auth || !auth.expires_at) return true;
    return Number(auth.expires_at) - Math.floor(Date.now() / 1000) < 45;
  }

  function authPost(path, payload) {
    return fetch(supabaseUrl + path, {
      method: "POST",
      headers: {
        apikey: supabaseKey,
        Authorization: "Bearer " + supabaseKey,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify(payload),
      cache: "no-store"
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        return { ok: r.ok, status: r.status, data: data || {} };
      });
    });
  }

  function authErrorText(res) {
    var d = res.data || {};
    var code = String(d.error_code || d.code || d.error || "");
    var msg = String(d.msg || d.message || d.error_description || "");
    var all = (code + " " + msg).toLowerCase();
    if (res.status === 429 || all.indexOf("rate") >= 0) return "시도가 너무 잦았어요. 1분쯤 뒤에 다시 해주세요.";
    if (all.indexOf("invalid login credentials") >= 0 || all.indexOf("invalid_credentials") >= 0) return "이메일이나 비밀번호가 맞지 않아요. 다시 확인해 주세요.";
    if (all.indexOf("email not confirmed") >= 0) return "이메일 확인이 아직 안 됐어요. 받은 메일의 확인 링크를 눌러 주세요.";
    if (all.indexOf("already registered") >= 0 || all.indexOf("user_already_exists") >= 0) return "이미 설정된 이메일이에요. '로그인' 탭에서 들어와 주세요!";
    if (all.indexOf("at least 6") >= 0 || all.indexOf("password_length") >= 0 || all.indexOf("weak_password") >= 0) return "비밀번호는 6자 이상으로 정해 주세요.";
    if (all.indexOf("invalid email") >= 0 || all.indexOf("email_address_invalid") >= 0) return "이메일 주소를 다시 확인해 주세요.";
    if (all.indexOf("signups not allowed") >= 0 || all.indexOf("signup_disabled") >= 0) return "지금은 새로 설정할 수 없어요. 잠시 뒤 다시 시도해 주세요.";
    if (msg) return "들어가지 못했어요: " + msg;
    return "들어가지 못했어요. 잠시 뒤 다시 시도해 주세요.";
  }

  function signIn(emailValue, passwordValue) {
    return authPost("/auth/v1/token?grant_type=password", { email: emailValue, password: passwordValue })
      .then(function (res) {
        if (!res.ok || !res.data || !res.data.access_token) throw new Error(authErrorText(res));
        return saveAuth(res.data);
      });
  }

  function signUp(emailValue, passwordValue) {
    return authPost("/auth/v1/signup", { email: emailValue, password: passwordValue })
      .then(function (res) {
        if (!res.ok) throw new Error(authErrorText(res));
        if (res.data && res.data.access_token) return saveAuth(res.data);
        var err = new Error("확인 메일을 보냈어요. 메일함에서 링크를 누른 뒤 '로그인' 탭으로 들어와 주세요!");
        err.notice = true;
        throw err;
      });
  }

  function refreshAuth() {
    if (!auth || !auth.refresh_token) return Promise.reject(new Error("no refresh token"));
    return authPost("/auth/v1/token?grant_type=refresh_token", { refresh_token: auth.refresh_token })
      .then(function (res) {
        if (!res.ok || !res.data || !res.data.access_token) throw new Error("refresh failed");
        return saveAuth(res.data);
      });
  }

  function ensureToken() {
    if (!auth || !auth.access_token) return Promise.reject(new Error("no auth"));
    if (!authExpired()) return Promise.resolve(auth);
    return refreshAuth();
  }

  /* REST 호출: 401/403이면 토큰 한 번 새로 받아 재시도, 그래도 안 되면 잠금 화면으로 */
  function restRequest(path, opts) {
    opts = opts || {};
    var send = function () {
      return ensureToken().then(function () {
        return fetch(supabaseUrl + path, {
          method: opts.method || "GET",
          headers: apiHeaders(opts.headers),
          body: opts.body,
          cache: "no-store"
        });
      });
    };
    return send().then(function (r) {
      if (r.status !== 401 && r.status !== 403) return r;
      return refreshAuth().then(send).catch(function () { return r; });
    }).then(function (r) {
      if (r.status === 401 || r.status === 403) {
        lockOut("로그인이 풀렸어요. 열쇠로 다시 문을 열어 주세요 🔒");
        throw new Error("unauthorized");
      }
      return r;
    });
  }

  /* ---------------- 잠금 화면 ---------------- */
  function setLockMsg(text, kind) {
    if (!lockMsg) return;
    if (!text) {
      lockMsg.hidden = true;
      lockMsg.textContent = "";
      lockMsg.className = "lock-msg";
      return;
    }
    lockMsg.hidden = false;
    lockMsg.className = "lock-msg" + (kind === "good" ? " good" : "");
    lockMsg.textContent = text;
  }

  function setLockMode(mode) {
    lockMode = mode === "signup" ? "signup" : "login";
    var isSignup = lockMode === "signup";
    if (tabLogin) {
      tabLogin.classList.toggle("active", !isSignup);
      tabLogin.setAttribute("aria-selected", isSignup ? "false" : "true");
    }
    if (tabSignup) {
      tabSignup.classList.toggle("active", isSignup);
      tabSignup.setAttribute("aria-selected", isSignup ? "true" : "false");
    }
    if (lockHint) lockHint.hidden = !isSignup;
    if (lockSubmit) lockSubmit.textContent = isSignup ? "비밀번호 설정하고 시작" : "비서실 들어가기";
    if (lockSub) lockSub.textContent = isSignup
      ? "처음 한 번만 열쇠를 만들어 두면 돼요!"
      : "피클이 문을 지키고 있어요. 열쇠로 열어 주세요!";
    if (lockPassword) lockPassword.setAttribute("autocomplete", isSignup ? "new-password" : "current-password");
    setLockMsg("", "");
  }

  function showLock(message, kind) {
    if (appEl) appEl.hidden = true;
    if (lockScreen) lockScreen.hidden = false;
    setLockMsg(message || "", kind || "");
  }

  function hideLock() {
    if (lockScreen) lockScreen.hidden = true;
    if (appEl) appEl.hidden = false;
    setLockMsg("", "");
  }

  function lockOut(message) {
    if (relocking) return;
    relocking = true;
    stopPolling();
    clearAuth();
    messages = [];
    renderMessages(false);
    showLock(message || "비서실을 잠갔어요. 열쇠로 다시 열어 주세요 🔒", "warn");
    setTimeout(function () { relocking = false; }, 900);
  }

  function enterOffice() {
    hideLock();
    if (!supabaseUrl || !supabaseKey) {
      setDbState("local");
      setNotice("지금은 열쇠 서버에 연결하지 못해 이 기기에만 임시 저장돼요.");
      messages = lsRead();
      renderMessages(false);
      return;
    }
    setDbState("live");
    startPolling();
    setTimeout(function () {
      if (!auth) return;
      var z = ZONES[currentZone];
      say("다몽이 님, 오늘 할 일 정리해 뒀어요! 🖍️", z.x, z.y);
    }, 700);
  }

  function wireLockUi() {
    if (tabLogin) tabLogin.addEventListener("click", function () { setLockMode("login"); });
    if (tabSignup) tabSignup.addEventListener("click", function () { setLockMode("signup"); });

    if (lockBtn) lockBtn.addEventListener("click", function () {
      var ok = window.confirm("비서실을 잠글까요? 다시 들어오려면 열쇠가 필요해요.");
      if (!ok) return;
      lockOut("비서실을 잠갔어요. 열쇠로 다시 열어 주세요 🔒", "");
    });

    if (!lockForm) return;
    lockForm.addEventListener("submit", function (e) {
      e.preventDefault();
      if (authBusy) return;
      var emailValue = String(lockEmail && lockEmail.value || "").trim();
      var passwordValue = String(lockPassword && lockPassword.value || "");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
        setLockMsg("이메일 주소를 정확히 적어 주세요. 예) name@example.com");
        if (lockEmail) lockEmail.focus();
        return;
      }
      if (passwordValue.length < 6) {
        setLockMsg("비밀번호는 6자 이상으로 해 주세요.");
        if (lockPassword) lockPassword.focus();
        return;
      }
      authBusy = true;
      lockSubmit.disabled = true;
      var label = lockSubmit.textContent;
      lockSubmit.textContent = lockMode === "signup" ? "만드는 중…" : "여는 중…";
      setLockMsg(lockMode === "signup" ? "열쇠를 만들고 있어요…" : "문을 열고 있어요…", "good");

      var task = lockMode === "signup" ? signUp(emailValue, passwordValue) : signIn(emailValue, passwordValue);
      task.then(function () {
        if (lockPassword) lockPassword.value = "";
        enterOffice();
      }).catch(function (err) {
        var msg = err && err.message ? err.message : "들어가지 못했어요. 잠시 뒤 다시 시도해 주세요.";
        setLockMsg(msg, err && err.notice ? "good" : "");
      }).then(function () {
        authBusy = false;
        lockSubmit.disabled = false;
        lockSubmit.textContent = label;
      });
    });
  }

  /* ---------------- 초기화 ---------------- */
  function loadConfig() {
    return fetch(CONFIG_PATH, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (cfg) {
        supabaseUrl = normalizeUrl(cfg && cfg.supabaseUrl);
        supabaseKey = cfg && cfg.supabaseKey ? String(cfg.supabaseKey).trim() : "";
      })
      .catch(function () {
        supabaseUrl = "";
        supabaseKey = "";
      });
  }

  function boot() {
    setLockMode(lockMode);
    setDbState("checking");
    loadConfig().then(function () {
      if (!supabaseUrl || !supabaseKey) {
        showLock("지금은 열쇠 서버에 연결할 수 없어요. 잠시 뒤 다시 열어 주세요.");
        return;
      }
      auth = readAuth();
      if (!auth) { showLock(""); return; }
      if (lockSubmit) lockSubmit.disabled = true;
      ensureToken().then(function () {
        enterOffice();
      }).catch(function () {
        clearAuth();
        showLock("로그인 시간이 지났어요. 열쇠로 다시 열어 주세요 🔒");
      }).then(function () {
        if (lockSubmit) lockSubmit.disabled = false;
      });
    });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text) { input.focus(); return; }
    input.value = "";
    sendMessage(text);
  });

  Array.prototype.forEach.call(document.querySelectorAll(".memo-foot .chip[data-text]"), function (btn) {
    btn.addEventListener("click", function () {
      input.value = btn.getAttribute("data-text");
      input.focus();
    });
  });

  $("clearBtn").addEventListener("click", function () {
    if (!messages.length) return;
    var ok = window.confirm("이 기기에 남은 메모 기록을 지울까요? (실시간 DB에 저장된 메모는 지워지지 않아요)");
    if (!ok) return;
    messages = [];
    lsWrite([]);
    renderMessages(false);
  });

  /* ---------------- 방 안 캐릭터 ---------------- */
  var ZONES = {
    desk: {
      x: 516, y: 506, label: "책상",
      caption: "피클이 책상에서 일하고 있어요. 업무 처리 중!",
      chip: "desk",
      lines: [
        "다몽이 님, 오늘 할 일 정리해 뒀어요! 🖍️",
        "지금 처리할 일부터 하나씩 같이 해봐요!",
        "새 메모는 제가 읽고 정리해둘게요!",
        "책상 위 크레파스는 제 거예요. 자랑."
      ]
    },
    board: {
      x: 226, y: 474, label: "메모 보드",
      caption: "메모 보드 앞에서 할 일을 다시 정리하고 있어요.",
      chip: "board",
      lines: [
        "메모 보드에 해야 할 일 붙여놨어요!",
        "오늘 꼭 할 일 두 개만 골라볼까요?",
        "쪽지 순서대로 하면 금방 끝나요! ✏️",
        "끝난 일은 여기서 떼어낼게요!"
      ]
    },
    sofa: {
      x: 640, y: 530, label: "간식 코너",
      caption: "소파에서 초코비를 까먹고 있어요. 잠깐 쉬는 시간!",
      chip: "sofa",
      lines: [
        "초코비 먹고 힘내요 🖍️",
        "잠깐 쉬었다가 다시 해요~",
        "간식 코너에 초코비 채워뒀어요!",
        "쉬는 것도 일이에요. 5분만요!"
      ]
    },
    mail: {
      x: 190, y: 494, label: "우체통",
      caption: "우체통에서 새 알림을 확인하고 있어요.",
      chip: "mail",
      lines: [
        "새 알림이 도착했어요! 📮",
        "오전 9시 뉴스 요약, 제가 잘 보내고 있어요!",
        "적금 가입일 알림도 잊지 않을게요!",
        "우체통에 편지 넣어두면 제가 읽어요!"
      ]
    }
  };

  var GENERAL = [
    "다몽이 님, 저 여기 있어요! ㅍ",
    "오늘도 화이팅이에요! 🖍️",
    "필요한 건 언제든 불러주세요!"
  ];

  var pickleEl = $("pickle");
  var bubbleEl = $("bubble");
  var captionEl = $("caption");
  var zoneHintEl = $("zoneHint");
  var currentZone = "desk";
  var lastLine = "";
  var bubbleTimer = null;
  var lastInteract = Date.now();

  function placeBubble(x, y) {
    var leftPct = (x / 800) * 100;
    var topPct = ((y - 112) / 600) * 100;
    var shift = "-50%", tail = "50%";
    if (leftPct < 30) { shift = "-8%"; tail = "16%"; }
    else if (leftPct > 70) { shift = "-92%"; tail = "84%"; }
    bubbleEl.style.left = leftPct + "%";
    bubbleEl.style.top = Math.max(topPct, 6) + "%";
    bubbleEl.style.transform = "translate(" + shift + ",-100%)";
    bubbleEl.style.setProperty("--tail", tail);
  }

  function say(text, x, y) {
    bubbleEl.textContent = text;
    placeBubble(x, y);
    bubbleEl.classList.add("show");
    if (bubbleTimer) clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(function () { bubbleEl.classList.remove("show"); }, 8000);
  }

  function pickLine(lines) {
    var pool = lines.filter(function (l) { return l !== lastLine; });
    if (!pool.length) pool = lines;
    var line = pool[Math.floor(Math.random() * pool.length)];
    lastLine = line;
    return line;
  }

  function goTo(zoneKey, opts) {
    var z = ZONES[zoneKey];
    if (!z) return;
    opts = opts || {};
    lastInteract = Date.now();
    var moving = zoneKey !== currentZone;
    pickleEl.style.transform = "translate(" + z.x + "px," + z.y + "px)";
    if (moving) {
      pickleEl.classList.add("walk");
      setTimeout(function () { pickleEl.classList.remove("walk"); }, 1050);
    }
    currentZone = zoneKey;
    captionEl.textContent = z.caption;
    if (zoneHintEl) zoneHintEl.textContent = "피클이는 지금 " + (z.label || "비서실") + "에 있어요";
    Array.prototype.forEach.call(document.querySelectorAll("#zoneChips .chip"), function (c) {
      c.classList.toggle("active", c.getAttribute("data-zone") === zoneKey);
    });
    say(opts.text || pickLine(z.lines), z.x, z.y);
  }

  Array.prototype.forEach.call(document.querySelectorAll(".scene .zone"), function (g) {
    var key = g.getAttribute("data-zone");
    g.addEventListener("click", function () { goTo(key); });
    g.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goTo(key); }
    });
  });

  Array.prototype.forEach.call(document.querySelectorAll("#zoneChips .chip"), function (btn) {
    btn.addEventListener("click", function () { goTo(btn.getAttribute("data-zone")); });
  });

  pickleEl.addEventListener("click", function () {
    var z = ZONES[currentZone];
    lastInteract = Date.now();
    say(pickLine(z.lines), z.x, z.y);
    pickleEl.classList.add("walk");
    setTimeout(function () { pickleEl.classList.remove("walk"); }, 500);
  });

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && supabaseUrl && auth) refreshRemote(true);
  });

  /* 가끔 혼잣말 (잠금 화면에서는 쉬어요) */
  setInterval(function () {
    if (document.hidden || !auth || (appEl && appEl.hidden)) return;
    if (Date.now() - lastInteract < 26000) return;
    var z = ZONES[currentZone];
    say(pickLine(GENERAL.concat(z.lines)), z.x, z.y);
    lastInteract = Date.now() - 14000;
  }, 14000);

  /* 시작 */
  wireLockUi();
  boot();
})();
