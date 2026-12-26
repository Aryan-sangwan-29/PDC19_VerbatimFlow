(() => {
  const state = {
    token: localStorage.getItem("vf_token") || "",
    user: null,
    history: [],
    segments: [],
    mode: "exact",
    fileName: "transcript",
    durationSec: 30,
    authMode: "login",
    activeView: "home",
  };

  const $ = (id) => document.getElementById(id);

  function headers(extra = {}) {
    const h = { ...extra };
    if (state.token) h.Authorization = "Bearer " + state.token;
    return h;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function nudgeAuth(msg) {
    const card = $("authCard");
    if ($("authMsg")) $("authMsg").textContent = msg || "Please log in or create an account first.";
    if (card) {
      card.classList.remove("shake");
      void card.offsetWidth;
      card.classList.add("shake");
    }
    $("authEmail")?.focus();
  }

  function updateAuthUI() {
    const loggedIn = Boolean(state.user);
    $("userChip")?.classList.toggle("hidden", !loggedIn);
    $("logoutBtn")?.classList.toggle("hidden", !loggedIn);
    $("openAuthBtn")?.classList.toggle("hidden", loggedIn);
    $("lockBanner")?.classList.toggle("hidden", loggedIn);
    if (loggedIn && $("userChip")) {
      $("userChip").textContent = state.user.name || state.user.email || "Account";
    }
    document.querySelectorAll(".nav-link").forEach((el) => {
      const isHome = el.dataset.nav === "home";
      el.classList.toggle("locked", !loggedIn && !isHome);
    });
  }

  function showView(view, opts = {}) {
    if (view === "auth-focus") {
      showView("home", { scroll: false });
      nudgeAuth("Please log in or create a new account.");
      return;
    }

    if (view !== "home" && !state.user) {
      showView("home", { scroll: false });
      nudgeAuth("Page switching is locked: please log in or create an account first.");
      return;
    }

    state.activeView = view;
    document.querySelectorAll(".page-view").forEach((el) => {
      el.classList.toggle("active", el.id === "view-" + view);
    });
    document.querySelectorAll(".nav-link").forEach((el) => {
      el.classList.toggle("active", el.dataset.nav === view);
    });
    if ((view === "videos" || view === "scripts") && state.user) {
      loadHistory();
    }
    if (opts.scroll !== false) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function setProgress(pct, status, sub) {
    const panel = $("progressPanel");
    if (!panel) return;
    panel.classList.remove("hidden");
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    $("progressPercent").textContent = clamped + "%";
    $("progressFill").style.width = clamped + "%";
    if (status) $("progressStatus").textContent = status;
    if (sub) $("progressSub").textContent = sub;
  }

  function renderSegments(segments, headingText) {
    state.segments = segments || [];
    if (headingText && $("transcriptHeading")) {
      $("transcriptHeading").textContent = headingText;
    }
    const list = $("transcriptList");
    if (!list) return;
    if (!state.segments.length) {
      list.innerHTML = '<p class="empty-state">No segments in this transcript yet.</p>';
      return;
    }
    list.innerHTML = state.segments
      .map((s) => {
        const ts = (s.startSrt || "00:00:00,000").slice(0, 8);
        return `<div class="transcript-row"><span class="ts-badge">[${ts}]</span><p>${escapeHtml(s.text || "")}</p></div>`;
      })
      .join("");
  }

  async function restoreSession() {
    if (!state.token) {
      state.user = null;
      updateAuthUI();
      showView("home", { scroll: false });
      return;
    }
    try {
      const res = await fetch("/api/auth/me", { headers: headers() });
      if (!res.ok) {
        localStorage.removeItem("vf_token");
        state.token = "";
        state.user = null;
        updateAuthUI();
        showView("home", { scroll: false });
        return;
      }
      const data = await res.json();
      state.user = data.user || { email: "Member" };
      updateAuthUI();
      await loadHistory();
    } catch (_) {
      updateAuthUI();
      showView("home", { scroll: false });
    }
  }

  async function loadHistory() {
    if (!state.user) return;
    const res = await fetch("/api/history", { headers: headers() });
    if (res.status === 401) {
      localStorage.removeItem("vf_token");
      state.token = "";
      state.user = null;
      updateAuthUI();
      showView("home", { scroll: false });
      nudgeAuth("Session expired. Please log in again.");
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    state.history = Array.isArray(data) ? data : (data.items || data.history || []);
    renderLibraries();
  }

  function renderLibraries() {
    const items = state.history;
    const vidBox = $("myVideosList");
    const scrBox = $("myScriptsList");
    if (!vidBox || !scrBox) return;
    if (!items.length) {
      vidBox.innerHTML = '<p class="empty-state">No videos yet.</p>';
      scrBox.innerHTML = '<p class="empty-state">No scripts saved yet.</p>';
      return;
    }
    vidBox.innerHTML = items.map((item) => {
      const id = item.id || item._id;
      const name = item.filename || item.title || "Untitled Video";
      const date = item.createdAt ? new Date(item.createdAt).toLocaleString() : "";
      return `<article class="glass-card lib-card"><h3>${escapeHtml(name)}</h3><p class="lib-meta">${escapeHtml(item.mode || "exact")} • ${escapeHtml(date)}</p><div class="lib-actions"><button class="btn btn-outline" type="button" data-open-id="${escapeHtml(id)}">Open Script</button><button class="btn btn-danger" type="button" data-del-id="${escapeHtml(id)}">Delete</button></div></article>`;
    }).join("");
    scrBox.innerHTML = items.map((item) => {
      const id = item.id || item._id;
      const segs = item.segments || [];
      const preview = segs.map((s) => s.text).join(" ").slice(0, 160) || "Empty script";
      return `<article class="glass-card lib-card"><h3>${escapeHtml(item.filename || item.title || "Script")}</h3><p class="lib-meta">${segs.length} segments • ${escapeHtml(preview)}...</p><div class="lib-actions"><button class="btn btn-gradient" type="button" data-open-id="${escapeHtml(id)}">Load in Studio</button><button class="btn btn-danger" type="button" data-del-id="${escapeHtml(id)}">Delete</button></div></article>`;
    }).join("");
  }

  async function deleteHistoryItem(id) {
    if (!id || !state.user) return nudgeAuth("Login required.");
    const res = await fetch(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE", headers: headers() });
    if (res.ok) {
      state.history = state.history.filter((x) => (x.id || x._id) !== id);
      renderLibraries();
    }
  }

  function detectDuration(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const vid = document.createElement("video");
      vid.preload = "metadata";
      vid.onloadedmetadata = () => {
        const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 30;
        URL.revokeObjectURL(url);
        resolve(dur);
      };
      vid.onerror = () => { URL.revokeObjectURL(url); resolve(30); };
      vid.src = url;
    });
  }

  async function startTranscribe(mode) {
    if (!state.user) {
      showView("home", { scroll: false });
      return nudgeAuth("Please log in or create an account before transcribing.");
    }
    const file = $("videoInput")?.files && $("videoInput").files[0];
    if (!file) return alert("Please select a video file first.");

    state.mode = mode;
    state.fileName = file.name.replace(/\.[^.]+$/, "");
    state.durationSec = await detectDuration(file);
    renderSegments([], mode === "polish" ? "Live Transcript (Grammatical)" : "Live Transcript (Exact)");
    setProgress(8, "Uploading video...", file.name);

    const formData = new FormData();
    formData.append("video", file);
    formData.append("mode", mode);

    const res = await fetch("/api/transcribe-stream", { method: "POST", headers: headers(), body: formData });
    if (res.status === 401) {
      localStorage.removeItem("vf_token");
      state.token = "";
      state.user = null;
      updateAuthUI();
      showView("home", { scroll: false });
      return nudgeAuth("Session expired. Please log in again.");
    }
    if (!res.ok || !res.body) return setProgress(0, "Transcription failed", `HTTP ${res.status}`);

    setProgress(22, "Extracting & normalizing audio...", "Streaming segments live");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const liveSegs = [];

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";
      for (const block of parts) {
        let eventName = "message";
        const dataLines = [];
        for (const l of block.split("\n")) {
          if (l.startsWith("event:")) eventName = l.replace(/^event:\s*/, "").trim();
          else if (l.startsWith("data:")) dataLines.push(l.replace(/^data:\s*/, ""));
        }
        if (!dataLines.length) continue;
        try {
          const rawPayload = JSON.parse(dataLines.join("\n"));
          const payload = rawPayload && rawPayload.type ? rawPayload : { type: eventName, ...(eventName === "segment" ? { segment: rawPayload } : rawPayload) };
          if (payload.type === "segment" && payload.segment) {
            liveSegs.push(payload.segment);
            renderSegments(liveSegs);
            const pct = Math.min(95, Math.max(25, Math.round((Number(payload.segment.end || 0) / state.durationSec) * 95)));
            setProgress(pct, "Transcribing live...", `${liveSegs.length} segments captured`);
          } else if (payload.type === "done") {
            if (Array.isArray(payload.segments) && payload.segments.length) renderSegments(payload.segments);
            setProgress(100, "Transcription complete!", "Saved to My Videos & My Scripts");
            loadHistory();
          } else if (payload.type === "error") {
            setProgress(0, "Error during transcription", payload.message || "Check server logs");
          }
        } catch (_) {}
      }
    }
  }

  function downloadFile(content, ext, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${state.fileName}.${ext}`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function buildSrt(segs) {
    return segs.map((s, i) => `${i + 1}\n${s.startSrt || "00:00:00,000"} --> ${s.endSrt || "00:00:05,000"}\n${s.text}\n`).join("\n");
  }

  document.querySelectorAll(".auth-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.authMode = tab.dataset.authTab;
      document.querySelectorAll(".auth-tab").forEach((b) => b.classList.toggle("active", b === tab));
      $("authName")?.classList.toggle("hidden", state.authMode !== "register");
      if ($("authSubmitBtn")) {
        $("authSubmitBtn").textContent = state.authMode === "register" ? "Create Account" : "Login";
      }
      if ($("authMsg")) $("authMsg").textContent = "";
    });
  });

  $("authForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const endpoint = state.authMode === "register" ? "/api/auth/register" : "/api/auth/login";
    const payload = { email: $("authEmail").value.trim(), password: $("authPassword").value };
    if (state.authMode === "register") payload.name = $("authName").value.trim();

    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if ($("authMsg")) $("authMsg").textContent = data.error || "Authentication failed";
      return;
    }
    state.token = data.token || "";
    state.user = data.user || { email: payload.email, name: payload.name };
    if (state.token) localStorage.setItem("vf_token", state.token);
    if ($("authMsg")) $("authMsg").textContent = "Logged in! You can now open Transcribe, My Videos, and My Scripts.";
    updateAuthUI();
    await loadHistory();
  });

  $("openAuthBtn")?.addEventListener("click", () => {
    showView("home", { scroll: false });
    nudgeAuth("Please log in or create a new account.");
  });

  $("logoutBtn")?.addEventListener("click", () => {
    localStorage.removeItem("vf_token");
    state.token = "";
    state.user = null;
    state.history = [];
    updateAuthUI();
    showView("home", { scroll: false });
    if ($("authMsg")) $("authMsg").textContent = "Logged out.";
  });

  document.addEventListener("click", (e) => {
    const navEl = e.target.closest("[data-nav]");
    if (navEl) {
      e.preventDefault();
      return showView(navEl.dataset.nav);
    }
    const openId = e.target.dataset.openId;
    if (openId) {
      const item = state.history.find((x) => (x.id || x._id) === openId);
      if (item) {
        state.fileName = (item.filename || "transcript").replace(/\.[^.]+$/, "");
        renderSegments(item.segments || [], `Transcript — ${item.filename || ""}`);
        showView("studio");
      }
      return;
    }
    const delId = e.target.dataset.delId;
    if (delId) deleteHistoryItem(delId);
  });

  $("videoInput")?.addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    if ($("fileNameLabel")) $("fileNameLabel").textContent = f ? f.name : "No file selected";
  });

  $("btnExact")?.addEventListener("click", () => startTranscribe("exact"));
  $("btnPolish")?.addEventListener("click", () => startTranscribe("polish"));
  $("btnCopy")?.addEventListener("click", () => navigator.clipboard?.writeText(state.segments.map((s) => s.text).join("\n")));
  $("btnTxt")?.addEventListener("click", () => downloadFile(state.segments.map((s) => `[${(s.startSrt || "").slice(0, 8)}] ${s.text}`).join("\n"), "txt", "text/plain"));
  $("btnSrt")?.addEventListener("click", () => downloadFile(buildSrt(state.segments), "srt", "text/plain"));
  $("btnJson")?.addEventListener("click", () => downloadFile(JSON.stringify(state.segments, null, 2), "json", "application/json"));

  restoreSession();
})();
