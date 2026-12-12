/* VEP 学习助手：账号、问答、试卷与进度。仅在配置了同源 API 的服务器版启用。 */
(() => {
  "use strict";

  const root = document.getElementById("agent-root");
  if (!root) return;
  const shared = window.VEPAgentClient;
  const isPages = shared?.isPages || /github\.io$/i.test(location.hostname);
  const state = {
    get user() { return shared?.state.user || null; },
    set user(value) { if (shared) shared.state.user = value; },
    configured: false,
    busying: false,
    messages: [],
    sources: [],
    paper: null,
    tab: "chat",
    historyId: null,
    requestSequence: 0,
    actions: new Map(),
  };

  root.innerHTML = `
    <button class="agent-fab" id="agent-fab" type="button" aria-label="打开 AI 学习助手">
      <span class="agent-fab-mark" aria-hidden="true">✦</span>
      <span><strong>AI 学习助手</strong><small>问答 · 出题 · 学习进度</small></span>
    </button>
    <section class="agent-panel" id="agent-panel" hidden aria-label="AI 学习助手">
      <header class="agent-head">
        <div class="agent-title"><span class="agent-spark">✦</span><div><strong>学习助手</strong><small>EXPERIMENT TUTOR</small></div></div>
        <div class="agent-head-actions">
          <button type="button" class="agent-icon-btn" id="agent-new" title="新对话">＋</button>
          <button type="button" class="agent-icon-btn" id="agent-close" title="收起">×</button>
        </div>
      </header>
      <div class="agent-tabs" role="tablist">
        <button type="button" data-agent-tab="chat" class="is-on">问答</button>
        <button type="button" data-agent-tab="paper">出题组卷</button>
        <button type="button" data-agent-tab="progress">学习记录</button>
        <button type="button" data-agent-tab="account">账号</button>
      </div>
      <div class="agent-context" id="agent-context"></div>
      <div class="agent-body" id="agent-body"></div>
      <form class="agent-composer" id="agent-composer">
        <textarea id="agent-input" rows="2" maxlength="4000" placeholder="问一个实验原理、公式或现象…"></textarea>
        <button type="submit" id="agent-send" aria-label="发送">↑</button>
      </form>
    </section>`;

  const $ = (selector) => root.querySelector(selector);
  const panel = $("#agent-panel");
  const body = $("#agent-body");
  const composer = $("#agent-composer");
  const input = $("#agent-input");
  const accountBtn = document.getElementById("account-btn");
  const accountAvatar = document.getElementById("account-avatar");
  const accountLabel = document.getElementById("account-label");
  const escapeHTML = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

  function syncAccountButton() {
    if (!accountBtn) return;
    const name = state.user?.username || "";
    accountBtn.hidden = false;
    accountBtn.classList.toggle("is-guest", !name);
    accountAvatar.textContent = name ? name.slice(0, 1).toUpperCase() : "?";
    accountLabel.textContent = name || "登录";
    accountBtn.title = name ? `账号：${name}` : "登录 / 注册";
  }

  async function api(path, options = {}) {
    if (shared) return shared.api(path, options);
    const response = await fetch(`/api${path}`, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    let data = {};
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(data.message || `请求失败（${response.status}）`);
      error.code = data.error;
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function currentExperiment() {
    const hash = location.hash;
    const match = hash.match(/^#\/experiment\/([^?]+)/);
    if (!match) return null;
    const id = decodeURIComponent(match[1]);
    const variant = new URLSearchParams(hash.split("?")[1] || "").get("exp") || "";
    const item = (window.__EXPERIMENTS__ || []).find((entry) => entry.id === id);
    let variantId = variant;
    if (!variantId && item?.variants?.length) variantId = item.variants[0];
    const capability = item?.capabilities?.length
      ? item.capabilities.find((entry) => (entry.variantId || "") === variantId)
      : item?.capability || null;
    const title = capability?.title
      || document.querySelector(".drawer-lab-title")?.textContent
      || item?.title || id;
    return { id, variant: variantId, title };
  }

  function practiceHTML(paper) {
    if (!paper?.questions?.length) return "";
    const questions = paper.questions.map((question, index) => {
      const options = Array.isArray(question.options)
        ? `<ul>${question.options.map((option) => `<li>${escapeHTML(String(option))}</li>`).join("")}</ul>` : "";
      const answer = Array.isArray(question.answer) ? question.answer.join("、") : question.answer;
      return `<section><b>${index + 1}. ${escapeHTML(question.stem || "")}</b>${options}
        <details><summary>参考答案与解析</summary><p>${escapeHTML(String(answer ?? "见解析"))}</p><small>${escapeHTML(question.explanation || "")}</small></details></section>`;
    }).join("");
    return `<details class="agent-practice" open><summary>AI 练习 · ${paper.questions.length} 题 · 基于本次真实仿真运行</summary>
      <p class="agent-practice-note">AI 生成，不属于审核题库；请结合教材核对。运行编号：${escapeHTML(paper.run_id || "")}</p>
      ${questions}</details>`;
  }

  function labActionHTML(action, summary = "") {
    if (!action?.id) return "";
    state.actions.set(action.id, action);
    const label = action.semantic_action ? "待确认实验动作" : "待确认实验方案";
    const detail = summary || (action.semantic_action ? "点击查看并填写动作参数" : "点击核对实验参数");
    const control = action.auto_execute
      ? `<span class="agent-auto-action-state">已自动确认，等待实验页执行…</span>`
      : `<button type="button" class="agent-primary" data-open-agent-action="${escapeHTML(action.id)}">核对并${action.semantic_action ? "确认执行" : "应用运行"}</button>`;
    return `<div class="agent-lab-action" data-agent-action-id="${escapeHTML(action.id)}"><p><b>${label}</b><small class="agent-action-summary">${escapeHTML(detail)}</small><details class="agent-action-raw"><summary>逐项核对参数与完整 JSON</summary><div class="agent-action-details"></div><pre>${escapeHTML(JSON.stringify(action.args || action.params || {}, null, 2))}</pre></details>${control}</div>`;
  }

  async function hydrateActionSummaries(rootElement = body) {
    const cards = [...rootElement.querySelectorAll("[data-agent-action-id]")];
    if (!cards.length) return;
    try {
      const { formatLabParams, actionCapability, labParamDetailsHTML } = await import("./lab-bridge/format.js?v=20261211d");
      for (const card of cards) {
        const action = state.actions.get(card.dataset.agentActionId);
        if (!action) continue;
        const params = action.semantic_action ? action.args : action.params;
        const capability = await actionCapability(action);
        const summary = formatLabParams(params, capability);
        const target = card.querySelector(".agent-action-summary");
        if (target) target.textContent = summary;
        const details = card.querySelector(".agent-action-details");
        if (details) details.innerHTML = labParamDetailsHTML(params, capability, { showAllDisclosure: true });
      }
    } catch {}
  }

  function renderContext() {
    const exp = currentExperiment();
    $("#agent-context").innerHTML = exp
      ? `<span>当前实验</span><strong>${escapeHTML(exp.title)}</strong>`
      : "<span>当前范围</span><strong>平台全部实验</strong>";
  }

  function setBusy(busy, text = "思考中…") {
    state.busying = busy;
    $("#agent-send").disabled = busy;
    $("#agent-send").textContent = busy ? "…" : "↑";
    if (busy && state.tab === "chat") {
      body.insertAdjacentHTML("beforeend", `<div class="agent-msg assistant pending" id="agent-pending">${escapeHTML(text)}</div>`);
      body.scrollTop = body.scrollHeight;
    }
    const button = $("#agent-generate");
    if (button) { button.disabled = busy; button.textContent = busy ? "正在生成…" : "生成试卷"; }
  }

  function renderMessages() {
    if (!state.messages.length) {
      const exp = currentExperiment();
      body.innerHTML = `<div class="agent-welcome">
        <span class="agent-welcome-mark">✦</span>
        <h3>把实验里的“为什么”问清楚</h3>
        <p>我会结合平台实验资料与高中物理、化学知识回答，并标明检索来源。</p>
        <div class="agent-suggestions">
          <button type="button" data-agent-prompt="${escapeHTML(exp ? `${exp.title}的核心原理是什么？` : "混沌双摆为什么会出现初值敏感？")}">${escapeHTML(exp ? `${exp.title}的核心原理` : "混沌双摆为什么混沌？")}</button>
          <button type="button" data-agent-prompt="帮我出 3 道关于当前实验的练习题，并附答案。">出 3 道练习题</button>
          <button type="button" data-agent-prompt="这个实验有哪些安全注意事项和误差来源？">注意事项与误差分析</button>
        </div>
      </div>`;
      return;
    }
    body.innerHTML = state.messages.map((message) => `<article class="agent-msg ${message.role}">
      <span class="agent-msg-role">${message.role === "user" ? "我" : "AI"}</span>
      <div class="agent-msg-content">${escapeHTML(message.content).replace(/\n/g, "<br>")}</div>
      ${message.lab_action || message.action ? labActionHTML(message.lab_action || message.action) : ""}
      ${practiceHTML(message.practice)}
      ${message.sources?.length ? `<details class="agent-sources"><summary>资料来源 · ${message.sources.length}</summary>${message.sources.map((s, i) => `<p><b>S${i + 1}</b> ${escapeHTML(s.title || s.id)}<small>${escapeHTML(s.source || "")}</small></p>`).join("")}</details>` : ""}
    </article>`).join("");
    body.scrollTop = body.scrollHeight;
    hydrateActionSummaries();
  }

  function renderGate(feature) {
    body.innerHTML = `<div class="agent-gate">
      <span class="agent-welcome-mark">✦</span>
      <h3>登录后使用${escapeHTML(feature)}</h3>
      <p>AI 问答、生成的试卷和学习进度都会保存到你的账号；注册只需要用户名和密码。</p>
      <button type="button" class="agent-primary" data-go-account>去登录 / 注册</button>
    </div>`;
  }

  function renderPaper() {
    const paper = state.paper;
    if (!paper) {
      body.innerHTML = `<div class="agent-paper-form">
        <h3>围绕当前实验生成一份练习</h3>
        <p>生成后可查看答案与解析；登录后试卷会保存到你的账号。</p>
        <label>练习主题<input id="paper-topic" maxlength="160" value="${escapeHTML(currentExperiment()?.title || "高中物理与化学实验")}"></label>
        <div class="agent-form-row"><label>题量<select id="paper-count"><option>5</option><option selected>8</option><option>10</option><option>12</option></select></label>
        <label>难度<select id="paper-difficulty"><option value="easy">基础</option><option value="medium" selected>中等</option><option value="hard">提高</option></select></label></div>
        <button type="button" class="agent-primary" id="agent-generate">生成试卷</button>
        <small class="agent-form-note">题型含选择、判断、填空与简答；AI 生成内容请结合教材核对。</small>
      </div>`;
      return;
    }
    const questions = paper.questions || [];
    body.innerHTML = `<article class="agent-paper">
      <header><p>GENERATED PRACTICE</p><h3>${escapeHTML(paper.title || "实验练习")}</h3><small>${questions.length} 题 · AI 生成，请核对答案</small></header>
      ${questions.map((q, i) => `<section class="agent-question">
        <h4>${i + 1}. ${escapeHTML(q.stem)}</h4>
        ${q.options?.length ? `<ol type="A">${q.options.map((option) => `<li>${escapeHTML(option)}</li>`).join("")}</ol>` : ""}
        <details><summary>查看答案与解析</summary><p><b>答案：</b>${Array.isArray(q.answer) ? q.answer.map(escapeHTML).join("；") : escapeHTML(q.answer)}</p>${q.explanation ? `<p>${escapeHTML(q.explanation)}</p>` : ""}</details>
      </section>`).join("")}
      <button type="button" class="agent-secondary" id="paper-new">再生成一份</button>
    </article>`;
  }

  async function renderAccount() {
    if (!state.user) {
      body.innerHTML = `<div class="agent-account">
        <h3>登录后保存学习轨迹</h3><p>问答、生成的试卷和实验进度会与你的账号绑定。</p>
        <div class="agent-auth-tabs"><button type="button" data-auth-mode="login" class="is-on">登录</button><button type="button" data-auth-mode="register">注册</button></div>
        <form id="agent-auth-form"><label>用户名<input name="username" required minlength="3" maxlength="32" autocomplete="username" placeholder="3–32 位字母、数字或中文"></label>
        <label>密码<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="current-password" placeholder="至少 8 位"></label>
        <button class="agent-primary" type="submit" id="auth-submit">登录</button></form>
        <p class="agent-privacy">密码经 PBKDF2 加盐哈希保存；会话使用 HttpOnly Cookie。</p>
      </div>`;
      return;
    }
    body.innerHTML = `<div class="agent-account">
      <span class="agent-avatar">${escapeHTML(state.user.username.slice(0, 1).toUpperCase())}</span>
      <h3>${escapeHTML(state.user.username)}</h3><p>学习数据已同步到当前服务器账号。</p>
      <div class="agent-stats" id="agent-stats"><span>加载中…</span></div>
      <button type="button" class="agent-secondary" id="agent-logout">退出登录</button>
    </div>`;
    try {
      const [conversations, papers, progress] = await Promise.all([
        api("/conversations"), api("/papers"), api("/progress"),
      ]);
      const conv = conversations.conversations?.length ?? 0;
      const paperCount = papers.papers?.length ?? 0;
      const completed = (progress.progress || []).filter((p) => p.status === "completed").length;
      $("#agent-stats").innerHTML = `<div><b>${conv}</b><span>对话</span></div><div><b>${paperCount}</b><span>试卷</span></div><div><b>${completed}</b><span>已完成实验</span></div>`;
    } catch (error) {
      $("#agent-stats").textContent = error.message;
    }
  }

  async function renderProgress() {
    if (!state.user) {
      body.innerHTML = `<div class="agent-empty"><h3>学习进度需要账号</h3><p>登录后可跨设备保存完成状态；未登录时仍会在本机记录。</p><button type="button" class="agent-primary" data-go-account>去登录</button></div>`;
      return;
    }
    body.innerHTML = `<div class="agent-empty"><h3>正在读取学习记录…</h3></div>`;
    try {
      const data = await api("/progress");
      const items = data.progress || [];
      body.innerHTML = `<div class="agent-progress"><h3>我的实验进度</h3><p>共 ${items.length} 条记录</p>
        ${items.length ? items.map((item) => `<section><span>${escapeHTML(item.experiment_id)}</span><div><i style="width:${Math.max(0, Math.min(100, item.progress))}%"></i></div><small>${Math.round(item.progress)}%</small></section>`).join("") : "<p>打开任意实验并标记完成后，记录会出现在这里。</p>"}
      </div>`;
    } catch (error) {
      body.innerHTML = `<div class="agent-empty"><p>${escapeHTML(error.message)}</p></div>`;
    }
  }

  async function switchTab(tab) {
    state.tab = tab;
    root.querySelectorAll("[data-agent-tab]").forEach((b) => b.classList.toggle("is-on", b.dataset.agentTab === tab));
    composer.hidden = tab !== "chat" || !state.user;
    if (tab === "chat") { if (state.user) renderMessages(); else renderGate("AI 问答"); }
    if (tab === "paper") { if (state.user) renderPaper(); else renderGate("出题组卷"); }
    if (tab === "account") await renderAccount();
    if (tab === "progress") await renderProgress();
  }

  async function sendMessage(message) {
    const text = String(message || input.value).trim();
    if (!text || state.busying) return;
    if (!state.user) {
      await switchTab("account");
      body.insertAdjacentHTML("beforeend", "<p class='agent-form-note'>请先登录后再使用 AI 问答。</p>");
      return;
    }
    state.messages.push({ role: "user", content: text });
    const expectedUserId = state.user.id;
    const requestSequence = ++state.requestSequence;
    input.value = "";
    renderMessages();
    setBusy(true);
    try {
      const exp = currentExperiment();
      const history = state.messages.slice(0, -1).slice(-12).map((m) => ({ role: m.role, content: m.content }));
      const panel = window.__vepLabPanel;
      const revision = panel?.experimentId === exp?.id && (panel?.variantId || "") === (exp?.variant || "")
        ? panel.host?.revision : undefined;
      const data = await api("/agent/chat", { method: "POST", body: JSON.stringify({
        message: text, experiment_id: exp?.id || "", variant_id: exp?.variant || "",
        expected_revision: Number.isInteger(revision) ? revision : undefined,
        client_request_id: shared?.requestId("agent-chat"), history,
      }) });
      if (state.user?.id !== expectedUserId || requestSequence !== state.requestSequence) return;
      const message = {
        role: "assistant", content: data.answer, sources: data.sources || [],
        lab_action: data.lab_action || data.action || null,
        practice: data.practice || null,
        autonomous_session_id: data.session_id || null,
      };
      state.messages.push(message);
      state.sources = data.sources || [];
      renderMessages();
      saveConversation();
      if (data.session_id && window.__vepLabPanel) {
        const panel = window.__vepLabPanel;
        if (panel.experimentId !== exp?.id
            || (panel.variantId || '') !== (exp?.variant || '')) {
          throw new Error('实验已切换，已阻止旧 Agent 动作在新页面执行；请在当前实验重新发送指令。');
        }
        const expectedExperiment = exp.id;
        const expectedVariant = exp.variant || '';
        panel.onAgentSession = (result) => {
          if (panel.experimentId !== expectedExperiment
              || (panel.variantId || '') !== expectedVariant) return;
          message.content = result.answer || message.content;
          message.lab_action = result.action || null;
          message.autonomous_status = result.status;
          if (result.status === "completed") {
            const practiceCall = [...(result.trace || [])].reverse().find(
              (item) => item.tool === "generate_practice" && item.result?.ok);
            if (practiceCall) message.practice = practiceCall.result.paper;
          }
          renderMessages();
          saveConversation();
        };
        panel.setAgentDemo({
          session_id: data.session_id, status: data.status,
          auto_demo: data.auto_demo, action: data.lab_action || data.action,
          revision: data.revision, pending_action_id: data.pending_action_id,
        });
        if (data.status === "waiting_browser" && data.lab_action?.auto_execute) {
          await panel.executeAgentAction(data.lab_action);
        }
      }
    } catch (error) {
      if (state.user?.id !== expectedUserId || requestSequence !== state.requestSequence) return;
      state.messages.push({ role: "assistant", content: `暂时无法回答：${error.message}${error.code === "AGENT_NOT_CONFIGURED" ? "。请在服务器配置 DeepSeek API Key。" : ""}` });
      renderMessages();
    } finally {
      if (requestSequence === state.requestSequence) setBusy(false);
    }
  }

  let saveTimer = 0;
  function saveConversation() {
    if (!state.user || state.messages.length < 2) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        const userId = state.user.id;
        const payload = { title: state.messages[0].content.slice(0, 60), messages: state.messages };
        if (state.historyId) await api(`/conversations/${state.historyId}`, { method: "PUT", body: JSON.stringify(payload) });
        else {
          const data = await api("/conversations", { method: "POST", body: JSON.stringify(payload) });
          if (state.user?.id !== userId) return;
          state.historyId = data.conversation?.id || data.id || null;
        }
      } catch {}
    }, 700);
  }

  async function generatePaper() {
    if (state.busying) return;
    if (!state.user) { await switchTab("account"); return; }
    const topic = $("#paper-topic")?.value.trim() || "高中物理与化学实验";
    const question_count = Number($("#paper-count")?.value || 8);
    const difficulty = $("#paper-difficulty")?.value || "medium";
    setBusy(true, "正在组织题目、答案与解析…");
    try {
      const exp = currentExperiment();
      const data = await api("/agent/paper", { method: "POST", body: JSON.stringify({ topic, question_count, difficulty, experiment_id: exp?.id || "" }) });
      state.paper = data.paper;
      renderPaper();
    } catch (error) {
      body.insertAdjacentHTML("afterbegin", `<p class="agent-error">生成失败：${escapeHTML(error.message)}</p>`);
    } finally { setBusy(false); }
  }

  function openPanel() {
    panel.hidden = false;
    $("#agent-fab").hidden = true;
    renderContext();
    switchTab(state.tab);
    setTimeout(() => input.focus(), 250);
  }
  function closePanel() { panel.hidden = true; $("#agent-fab").hidden = false; }

  $("#agent-fab").addEventListener("click", openPanel);
  $("#agent-close").addEventListener("click", closePanel);
  $("#agent-new").addEventListener("click", () => {
    state.requestSequence += 1;
    clearTimeout(saveTimer);
    state.messages = []; state.paper = null; state.historyId = null;
    setBusy(false);
    switchTab("chat");
  });
  root.querySelectorAll("[data-agent-tab]").forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.agentTab)));
  composer.addEventListener("submit", (event) => { event.preventDefault(); sendMessage(); });
  input.addEventListener("keydown", (event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); } });

  root.addEventListener("click", async (event) => {
    const prompt = event.target.closest("[data-agent-prompt]");
    if (prompt) { sendMessage(prompt.dataset.agentPrompt); return; }
    const openAction = event.target.closest("[data-open-agent-action]");
    if (openAction) {
      const card = openAction.closest("[data-agent-action-id]");
      const actionId = card?.dataset.agentActionId;
      if (!actionId) return;
      openAction.disabled = true;
      try {
        const result = await api(`/lab/actions/${encodeURIComponent(actionId)}`);
        const action = result.action || result;
        closePanel();
        if (action.experiment_id === currentExperiment()?.id
            && (action.variant_id || "") === (currentExperiment()?.variant || "")) {
          sessionStorage.removeItem("vep.pendingLabAction");
          window.VEPLabBridge?.propose(action);
        } else {
          sessionStorage.setItem("vep.pendingLabAction", JSON.stringify(action));
          location.hash = `#/experiment/${encodeURIComponent(action.experiment_id)}${action.variant_id ? `?exp=${encodeURIComponent(action.variant_id)}` : ""}`;
        }
      } catch (error) {
        openAction.disabled = false;
        body.insertAdjacentHTML("beforeend", `<p class="agent-error">${escapeHTML(error.message)}</p>`);
      }
      return;
    }
    if (event.target.closest("[data-go-account]")) { switchTab("account"); return; }
    if (event.target.closest("#agent-generate")) { generatePaper(); return; }
    if (event.target.closest("#paper-new")) { state.paper = null; renderPaper(); return; }
    if (event.target.closest("#agent-logout")) {
      try { await api("/auth/logout", { method: "POST", body: "{}" }); } catch {}
      if (shared) await shared.logout();
      clearTimeout(saveTimer);
      state.user = null; state.messages = []; state.paper = null; state.historyId = null;
      syncAccountButton();
      await switchTab("account");
      return;
    }
    const authMode = event.target.closest("[data-auth-mode]");
    if (authMode) {
      root.querySelectorAll("[data-auth-mode]").forEach((b) => b.classList.toggle("is-on", b === authMode));
      $("#auth-submit").textContent = authMode.dataset.authMode === "register" ? "注册并登录" : "登录";
      $("#agent-auth-form").dataset.mode = authMode.dataset.authMode;
    }
  });

  root.addEventListener("submit", async (event) => {
    if (event.target.id !== "agent-auth-form") return;
    event.preventDefault();
    const form = new FormData(event.target);
    const mode = event.target.dataset.mode || "login";
    const button = $("#auth-submit");
    button.disabled = true;
    try {
      const data = await api(`/auth/${mode}`, { method: "POST", body: JSON.stringify({ username: form.get("username"), password: form.get("password") }) });
      clearTimeout(saveTimer);
      state.messages = []; state.paper = null; state.historyId = null;
      state.user = data.user;
      if (shared) { shared.state.user = data.user; shared.state.status = "ready"; }
      syncAccountButton();
      if (state.tab === "account") await renderAccount();
      else await switchTab(state.tab);
    } catch (error) {
      event.target.insertAdjacentHTML("beforeend", `<p class="agent-error">${escapeHTML(error.message)}</p>`);
    } finally { button.disabled = false; }
  });

  window.addEventListener("hashchange", () => { renderContext(); closePanel(); });

  // 实验进度：每个独立实验打开后记为 visited；完成操作由学习中心手动确认。
  const progressKey = "vep.local-progress";
  function recordLocalVisit() {
    const exp = currentExperiment();
    if (!exp) return;
    try {
      const all = JSON.parse(localStorage.getItem(progressKey) || "{}");
      all[exp.id] = { status: "visited", progress: Math.max(5, all[exp.id]?.progress || 0), updatedAt: Date.now() };
      localStorage.setItem(progressKey, JSON.stringify(all));
      if (state.user) api("/progress/events", { method: "POST", body: JSON.stringify({
        client_event_id: `visit-${exp.id}-${new Date().toISOString().slice(0, 10)}`,
        experiment_id: exp.id,
        kind: "visited",
        evidence_id: "portal_open",
      }) }).catch(() => {});
    } catch {}
  }
  window.addEventListener("hashchange", recordLocalVisit);

  if (isPages) {
    $("#agent-fab").hidden = true;
    const root = document.getElementById("agent-root");
    if (root) root.hidden = true;
    if (accountBtn) accountBtn.hidden = true;
    return;
  }
  accountBtn?.addEventListener("click", () => { openPanel(); switchTab("account"); });
  const finishSession = () => {
    $("#agent-fab").hidden = false;
    syncAccountButton();
    recordLocalVisit();
  };
  if (shared) shared.probe().finally(finishSession);
  else api("/auth/session").then((data) => { state.user = data.user || null; }).catch(() => {}).finally(finishSession);
})();
