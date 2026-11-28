(function () {
  "use strict";

  /* ---------------- 설정 & DB 모드 ---------------- */
  var CONFIG_PATH = "./config.json";
  var LS_KEY = "damongi-office-messages-v1";
  var POLL_MS = 4000;
  var TABLE = "/rest/v1/office_messages";

  var supabaseUrl = "";
  var supabaseKey = "";
  var messages = [];
  var pollTimer = null;
  var dbState = "checking"; // checking | live | local | error

  var $ = function (id) { return document.getElementById(id); };
  var dbBadge = $("dbBadge"), dbBadgeText = $("dbBadgeText");
  var dbBadge2 = $("dbBadge2"), dbBadge2Text = $("dbBadge2Text");
  var noticeEl = $("notice");
  var messagesEl = $("messages");
  var form = $("composer");
  var input = $("memoInput");
  var sendBtn = $("sendBtn");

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
    var h = { apikey: supabaseKey, Authorization: "Bearer " + supabaseKey };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  function fetchRemote() {
    var url = supabaseUrl + TABLE + "?select=id,created_at,sender,body&order=id.asc&limit=200";
    return fetch(url, { headers: apiHeaders(), cache: "no-store" })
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
      if (!silent) setDbState("error");
      setNotice("실시간 DB에 연결하지 못했어요. 잠시 뒤 다시 시도할게요.", "warn");
    });
  }

  function startPolling() {
    refreshRemote();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(function () {
      if (document.hidden) return;
      refreshRemote(true);
    }, POLL_MS);
  }

  /* ---------------- 보내기 ---------------- */
  function sendMessage(text) {
    sendBtn.disabled = true;
    var done = function () { sendBtn.disabled = false; input.focus(); };

    if (supabaseUrl && supabaseKey) {
      fetch(supabaseUrl + TABLE, {
        method: "POST",
        headers: apiHeaders({ "Content-Type": "application/json", Prefer: "return=representation" }),
        body: JSON.stringify({ sender: "damongi", body: text })
      }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return refreshRemote(true);
      }).then(done).catch(function () {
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
    setDbState("checking");
    loadConfig().then(function () {
      if (supabaseUrl && supabaseKey) {
        setDbState("live");
        startPolling();
      } else {
        setDbState("local");
        setNotice("실시간 DB 연결 전이라 지금은 이 기기에만 임시 저장돼요. config.json 에 supabaseUrl / supabaseKey 를 채우면 피클이 바로 읽을 수 있어요!");
        messages = lsRead();
        renderMessages(false);
      }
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
    if (!document.hidden && supabaseUrl) refreshRemote(true);
  });

  /* 가끔 혼잣말 */
  setInterval(function () {
    if (document.hidden) return;
    if (Date.now() - lastInteract < 26000) return;
    var z = ZONES[currentZone];
    say(pickLine(GENERAL.concat(z.lines)), z.x, z.y);
    lastInteract = Date.now() - 14000;
  }, 14000);

  /* 시작 */
  window.addEventListener("load", function () {
    setTimeout(function () {
      var z = ZONES[currentZone];
      say("다몽이 님, 오늘 할 일 정리해 뒀어요! 🖍️", z.x, z.y);
    }, 700);
  });

  boot();
})();
