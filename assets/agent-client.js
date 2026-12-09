/* Shared session/API client for the learning home, chat, progress and lab panel. */
(() => {
  "use strict";
  const isPages = /github\.io$/i.test(location.hostname);
  const listeners = new Set();
  let probeSequence = 0;
  const state = {
    user: null,
    status: isPages ? "offline" : "loading", // loading | guest | ready | offline
    features: { learning: !isPages, questionBank: false, labControl: false },
    draft: "",
    draftNext: "",
  };

  function emit() { listeners.forEach((fn) => { try { fn(state); } catch {} }); }
  function subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); }

  async function api(path, options = {}) {
    if (isPages) throw Object.assign(new Error("静态演示版不提供账号与云端学习服务"), { status: 0, code: "STATIC_ONLY" });
    const response = await fetch(`/api${path}`, {
      credentials: "same-origin",
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(data.message || `请求失败（${response.status}）`);
      error.code = data.error;
      error.status = response.status;
      error.details = data.details;
      if (response.status === 401 && !path.startsWith("/auth/")) {
        state.user = null;
        state.status = "guest";
        emit();
      }
      throw error;
    }
    return data;
  }

  async function probe() {
    if (isPages) return state;
    const sequence = ++probeSequence;
    try {
      const data = await api("/auth/session");
      if (sequence !== probeSequence) return state;
      state.user = data.user || null;
      state.status = state.user ? "ready" : "guest";
      const features = data.features || {};
      if (features && typeof features === "object") {
        state.features = { ...state.features, ...features };
      }
      try {
        const health = await api("/health");
        if (sequence !== probeSequence) return state;
        if (health.features && typeof health.features === "object") {
          state.features = { ...state.features, ...health.features };
        }
      } catch {}
    } catch (error) {
      if (sequence !== probeSequence) return state;
      state.user = null;
      state.status = error.status ? "guest" : "offline";
    }
    emit();
    return state;
  }

  async function login(mode, username, password) {
    probeSequence += 1; // invalidate an older session probe still in flight
    const data = await api(`/auth/${mode}`, {
      method: "POST", body: JSON.stringify({ username, password }),
    });
    state.user = data.user;
    state.status = "ready";
    if (data.features && typeof data.features === "object") {
      state.features = { ...state.features, ...data.features };
    }
    emit();
    return data.user;
  }

  async function logout() {
    probeSequence += 1;
    try { await api("/auth/logout", { method: "POST", body: "{}" }); } catch {}
    state.user = null;
    state.status = "guest";
    state.draft = "";
    state.draftNext = "";
    emit();
  }

  function requestId(prefix = "req") {
    const value = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return `${prefix}-${value}`;
  }

  function rememberDraft(text, next) {
    state.draft = String(text || "").slice(0, 4000);
    state.draftNext = next || location.hash;
  }

  function requireLogin(next) {
    const target = next || location.hash || "#/home";
    location.hash = `#/login?next=${encodeURIComponent(target)}`;
  }

  function experimentById(id) {
    return (window.__EXPERIMENTS__ || []).find((item) => item.id === id) || null;
  }

  function experimentTitle(id) {
    return experimentById(id)?.title || id || "当前实验";
  }

  window.VEPAgentClient = {
    state, isPages, api, probe, login, logout, subscribe, requestId,
    rememberDraft, requireLogin, experimentById, experimentTitle,
  };
  if (!isPages) probe();
})();
