/* Learning home, chat, login and my-learning views. Uses VEPAgentClient. */
(() => {
  "use strict";
  const client = window.VEPAgentClient;
  if (!client) return;
  const app = document.getElementById("app");
  const esc = (v) => String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
  const state = { route: null, token: 0, conversations: [], nextCursor: "", query: "", papers: [], progress: [], pollTimer: 0, pollAttempts: 0, sending: new Set(), chatContexts: {} };
  const statusLabel = {
    visited: "已浏览", run_succeeded: "已运行", completed: "已完成",
    completion_reset: "继续探索", failed: "回答失败", pending: "等待回答", running: "正在回答",
  };

  function sessionNote() {
    const el = document.getElementById("learning-session-note");
    if (!el) return;
    if (client.isPages) {
      el.textContent = "当前为静态演示版，可自由浏览全部实验";
      return;
    }
    const s = client.state;
    el.textContent = s.status === "offline" ? "学习服务暂未连接；实验库仍可正常使用"
      : s.status === "ready" ? `已登录：${s.user.username}，学习记录会自动保存`
      : "登录后保存对话、试卷与实验进度";
  }

  function mountHome() {
    sessionNote();
    const input = document.getElementById("learning-question");
    if (input && client.state.draft) {
      input.value = client.state.draft;
      const note = document.createElement("p");
      note.className = "draft-restore";
      note.innerHTML = `已恢复登录前未发送的问题。<button type="button" id="draft-send">发送</button><button type="button" id="draft-discard">丢弃</button>`;
      input.closest(".learning-hero-copy")?.appendChild(note);
      note.querySelector("#draft-send").addEventListener("click", () => startQuestion(input.value));
      note.querySelector("#draft-discard").addEventListener("click", () => {
        client.state.draft = ""; note.remove();
      });
    }
    document.getElementById("draft-send")?.addEventListener("click", () => startQuestion(input.value));
  }

  function currentExperimentContext() {
    const match = location.hash.match(/^#\/experiment\/([^?]+)/);
    if (!match) return { experiment_id: "", variant_id: "" };
    const experimentId = decodeURIComponent(match[1]);
    const variant = new URLSearchParams(location.hash.split("?")[1] || "").get("exp") || "";
    const item = (window.__EXPERIMENTS__ || []).find((entry) => entry.id === experimentId);
    let variantId = variant;
    if (!variantId && item?.variants?.length) variantId = item.variants[0];
    return { experiment_id: experimentId, variant_id: variantId };
  }

  function rememberChatContext(conversationId, context) {
    if (!conversationId || !context?.experiment_id) return;
    state.chatContexts[conversationId] = {
      experiment_id: context.experiment_id,
      variant_id: context.variant_id || "",
    };
  }

  function chatContext(conversation, turns) {
    const cached = state.chatContexts[conversation?.id];
    if (cached) return cached;
    const submitted = [...(turns || [])].reverse().find((turn) => turn.experiment_id)
      || [...((conversation?.messages || []))].reverse().find((message) => message.experiment_id);
    return {
      experiment_id: submitted?.experiment_id || "",
      variant_id: submitted?.variant_id || "",
    };
  }

  async function startQuestion(text) {
    const question = String(text || "").trim();
    if (!question || state.creatingConversation) return;
    const context = currentExperimentContext();
    if (client.isPages) {
      location.hash = `#/search?q=${encodeURIComponent(question)}`;
      return;
    }
    if (!client.state.user) {
      client.rememberDraft(question, location.hash);
      client.requireLogin("#/home");
      return;
    }
    state.creatingConversation = true;
    try {
      const data = await client.api("/conversations", {
        method: "POST", body: JSON.stringify({ title: question.slice(0, 60), messages: [] }),
      });
      const id = data.conversation?.id || data.id;
      client.state.pendingQuestion = question;
      rememberChatContext(id, context);
      client.state.draft = "";
      location.hash = `#/chat/${id}`;
    } catch (error) {
      showToast(error.message);
    } finally {
      state.creatingConversation = false;
    }
  }

  function showToast(message) {
    let el = document.getElementById("learning-toast");
    if (!el) {
      el = document.createElement("div"); el.id = "learning-toast"; el.className = "learning-toast";
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => el.classList.remove("show"), 3600);
  }

  function pageHead(eyebrow, title, description = "") {
    return `<header class="learning-page-head"><p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ""}</header>`;
  }

  function empty(title, text, action = "") {
    return `<div class="learning-empty"><span>∅</span><h2>${esc(title)}</h2><p>${esc(text)}</p>${action}</div>`;
  }

  function gate(title = "登录后继续", text = "对话、试卷与实验进度会保存在你的账号中。") {
    if (client.isPages) return empty("静态演示版", "云端学习功能仅在服务器版本提供；全部实验仍可直接打开。", '<a class="button" href="#/physics/general">浏览实验</a>');
    return `<div class="learning-gate"><span>✦</span><h2>${esc(title)}</h2><p>${esc(text)}</p><a class="button button-primary" href="#/login?next=${encodeURIComponent(location.hash)}">登录 / 注册</a></div>`;
  }

  function paperTitle(paper) { return paper.title || paper.payload?.title || "实验练习"; }
  function paperQuestions(paper) { return paper.items || paper.questions || paper.payload?.questions || []; }
  function paperMode(paper) {
    return paper.mode || paper.payload?.mode || paper.payload?.paper_mode || "legacy";
  }
  function isBankPaper(paper) { return paperMode(paper) === "question_bank"; }
  function paperCount(paper) {
    return paper.question_count ?? paperQuestions(paper).length;
  }
  function paperTotal(paper) {
    return paper.totalScore ?? paper.total_score ?? paper.payload?.totalScore ?? paper.payload?.total_score;
  }
  function paperMeta(paper) {
    const count = paperCount(paper);
    const total = paperTotal(paper);
    return `${count} 题${total != null ? ` · 总分 ${total}` : ""} · ${isBankPaper(paper) ? "题库卷" : "AI 练习"}`;
  }

  function downloadPaper(paperId, variant, button) {
    if (!client.state.user) { client.requireLogin(`#/learn/papers/${paperId}`); return; }
    if (button) { button.disabled = true; button.dataset.originalText = button.textContent; button.textContent = "正在生成…"; }
    // A top-level navigation keeps the HttpOnly session cookie and lets the
    // browser handle the DOCX attachment without exposing blob URLs.
    const iframe = document.createElement("iframe");
    iframe.hidden = true;
    iframe.title = "试卷下载";
    iframe.src = `/api/papers/${encodeURIComponent(paperId)}/export.docx?variant=${encodeURIComponent(variant)}`;
    document.body.appendChild(iframe);
    setTimeout(() => iframe.remove(), 60000);
    if (button) setTimeout(() => { button.disabled = false; button.textContent = button.dataset.originalText; }, 1800);
  }

  async function renderLogin(route) {
    if (client.isPages) {
      app.innerHTML = `<div class="learning-page login-page">
        ${pageHead("STATIC DEMO", "静态演示版", "账号、云端对话和个人学习记录仅在服务器版提供。")}
        ${empty("实验库仍可完整使用", "无需登录即可浏览全部实验；此静态页面不会连接学习服务。", '<a class="button button-primary" href="#/physics/general">浏览实验</a>')}
        <p class="login-back"><a href="#/home">← 返回学习首页</a></p>
      </div>`;
      return;
    }
    if (client.state.user) {
      const next = route.next && route.next.startsWith("#/") ? route.next : "#/learn";
      location.replace(next);
      return;
    }
    app.innerHTML = `<div class="learning-page login-page">
      ${pageHead("ACCOUNT / 学习账号", "登录或注册", "登录后回到刚才的学习位置；未发送草稿只保留在当前页面内存中。")}
      <form class="learning-auth-form" id="learning-auth-form" data-mode="login">
        <div class="learning-auth-tabs"><button type="button" data-mode="login" class="is-on">登录</button><button type="button" data-mode="register">注册</button></div>
        <label>用户名<input name="username" required minlength="3" maxlength="32" autocomplete="username" placeholder="3–32 位字母、数字、下划线或中文"></label>
        <label>密码<input name="password" type="password" required minlength="8" maxlength="128" autocomplete="current-password" placeholder="至少 8 位"></label>
        <p class="form-error" id="login-error" role="alert"></p>
        <button class="button button-primary" type="submit" id="login-submit">登录</button>
        <small>密码经 PBKDF2 加盐哈希保存，会话使用 HttpOnly Cookie。</small>
      </form>
      <p class="login-back"><a href="${esc(route.next || "#/home")}">← 返回刚才的页面</a></p>
    </div>`;
    const form = document.getElementById("learning-auth-form");
    form.querySelectorAll("[data-mode]").forEach((btn) => btn.addEventListener("click", () => {
      form.dataset.mode = btn.dataset.mode;
      form.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("is-on", b === btn));
      document.getElementById("login-submit").textContent = btn.dataset.mode === "register" ? "注册并登录" : "登录";
      form.password.autocomplete = btn.dataset.mode === "register" ? "new-password" : "current-password";
    }));
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = document.getElementById("login-submit");
      button.disabled = true;
      document.getElementById("login-error").textContent = "";
      try {
        const data = new FormData(form);
        await client.login(form.dataset.mode, String(data.get("username")), String(data.get("password")));
        const next = route.next && route.next.startsWith("#/") ? route.next : (client.state.draftNext || "#/home");
        client.state.draftNext = next;
        location.replace(next);
      } catch (error) {
        document.getElementById("login-error").textContent = error.message;
      } finally { button.disabled = false; }
    });
  }

  async function renderLearn(route) {
    if (!client.state.user) { app.innerHTML = `<div class="learning-page">${pageHead("MY LEARNING", "我的学习")}${gate()}</div>`; return; }
    const name = route.name;
    app.innerHTML = `<div class="learning-page">${pageHead("MY LEARNING / 我的学习", name === "learn" ? "继续你的学习" : name === "learn/conversations" ? "对话记录" : name === "learn/papers" ? "我的试卷" : "实验探索")}<nav class="learning-tabs"><a href="#/learn" class="${name === "learn" ? "is-on" : ""}">总览</a><a href="#/learn/conversations" class="${name === "learn/conversations" ? "is-on" : ""}">对话</a><a href="#/learn/papers" class="${name === "learn/papers" ? "is-on" : ""}">试卷</a><a href="#/learn/progress" class="${name === "learn/progress" ? "is-on" : ""}">实验进度</a></nav><div id="learning-content"><p class="learning-loading">正在读取学习记录…</p></div></div>`;
    const target = document.getElementById("learning-content");
    try {
      if (name === "learn") return renderOverview(target);
      if (name === "learn/conversations") return renderConversations(target);
      if (name === "learn/papers") return renderPapers(target, route.compose);
      if (name === "learn/progress") return renderProgress(target);
    } catch (error) {
      target.innerHTML = empty("读取失败", error.message, '<button class="button" type="button" onclick="location.reload()">重试</button>');
    }
  }

  async function renderOverview(target) {
    const [conv, papers, progress] = await Promise.all([
      client.api("/conversations?limit=5"), client.api("/papers"), client.api("/progress"),
    ]);
    const conversations = conv.conversations || [];
    const paperList = papers.papers || [];
    const items = progress.progress || [];
    target.innerHTML = `<div class="learn-stats"><a href="#/learn/conversations"><b>${conversations.length}</b><span>最近对话</span></a><a href="#/learn/papers"><b>${paperList.length}</b><span>保存试卷</span></a><a href="#/learn/progress"><b>${items.filter((p) => p.status === "completed").length}</b><span>已完成实验</span></a></div>
      <div class="learn-overview-grid"><section class="learn-panel"><header><h2>接着问</h2><a href="#/learn/conversations">全部 →</a></header>${conversations.length ? conversations.map(conversationRow).join("") : empty("还没有对话", "从首页的一个问题开始。", '<a class="button" href="#/home">去提问</a>')}</section>
      <section class="learn-panel"><header><h2>最近试卷</h2><a href="#/learn/papers">全部 →</a></header>${paperList.length ? paperList.slice(0, 4).map(paperRow).join("") : empty("还没有试卷", "AI 练习与后续题库卷会保存在这里。")}</section>
      <section class="learn-panel"><header><h2>继续实验</h2><a href="#/learn/progress">全部 →</a></header>${items.length ? items.slice(0, 5).map(progressRow).join("") : empty("还没有探索记录", "打开一个实验后会记录浏览与运行状态。", '<a class="button" href="#/physics/general">选实验</a>')}</section></div>`;
  }

  function conversationRow(item) {
    return `<div class="learn-row"><a class="learn-row-main" href="#/chat/${item.id}"><strong>${esc(item.title || "新对话")}</strong><small>${esc(item.last_question || "暂无消息")}</small></a><span>${esc((item.updated_at || "").replace("T", " ").slice(0, 16))}</span><button type="button" data-delete-conversation="${item.id}" aria-label="删除对话">×</button></div>`;
  }
  function paperRow(item) {
    return `<a class="learn-row" href="#/learn/papers/${item.id}"><span class="learn-row-main"><strong>${esc(paperTitle(item))}</strong><small>${esc(paperMeta(item))}</small></span><span>${esc((item.created_at || "").slice(0, 10))}</span><b>→</b></a>`;
  }
  function progressRow(item) {
    const title = client.experimentTitle(item.experiment_id) + (item.variant_id ? ` · ${item.variant_id}` : "");
    const exp = client.experimentById(item.experiment_id);
    const href = exp ? `#/experiment/${encodeURIComponent(item.experiment_id)}${item.variant_id ? `?exp=${encodeURIComponent(item.variant_id)}` : ""}` : "#/learn/progress";
    return `<div class="learn-row"><a class="learn-row-main" href="${esc(href)}"><strong>${esc(title)}</strong><small>${esc(statusLabel[item.status] || item.status)}${item.run_count ? ` · ${item.run_count} 次运行` : ""} · ${esc(item.completion_source === "legacy" ? "历史标记" : item.completion_source === "manual" ? "手动完成" : "浏览/运行记录")}</small></a><span class="status-pill">${esc(statusLabel[item.status] || item.status)}</span>${item.status === "completed" ? `<button type="button" data-progress-reset="${esc(item.experiment_id)}" data-variant="${esc(item.variant_id)}">撤销完成</button>` : `<button type="button" data-progress-complete="${esc(item.experiment_id)}" data-variant="${esc(item.variant_id)}">标记完成</button>`}</div>`;
  }

  async function renderConversations(target, append = false) {
    if (!append) { state.conversations = []; state.nextCursor = ""; }
    const params = new URLSearchParams({ limit: "20" });
    if (state.query) params.set("q", state.query);
    if (state.nextCursor) params.set("cursor", state.nextCursor);
    const data = await client.api(`/conversations?${params}`);
    state.conversations = append ? [...state.conversations, ...data.conversations] : data.conversations;
    state.nextCursor = data.next_cursor || "";
    target.innerHTML = `<div class="learn-toolbar"><input id="conversation-search" type="search" value="${esc(state.query)}" placeholder="搜索标题或对话内容"><button class="button" id="conversation-search-btn">搜索</button></div><div class="learn-list">${state.conversations.length ? state.conversations.map(conversationRow).join("") : empty("没有找到对话", "换个关键词，或从首页开始新问题。")}</div>${state.nextCursor ? '<button class="button learn-more" id="conversation-more">加载更多</button>' : ""}`;
    const search = () => { state.query = document.getElementById("conversation-search").value.trim(); renderConversations(target).catch((e) => showToast(e.message)); };
    document.getElementById("conversation-search-btn").onclick = search;
    document.getElementById("conversation-search").onkeydown = (e) => { if (e.key === "Enter") search(); };
    const more = document.getElementById("conversation-more");
    if (more) more.onclick = () => renderConversations(target, true).catch((e) => showToast(e.message));
  }

  async function renderPapers(target, showComposer = false) {
    if (showComposer) return renderComposer(target);
    const data = await client.api("/papers");
    state.papers = data.papers || [];
    const allowed = client.state.features.questionBank;
    target.innerHTML = `<div class="paper-bank-entry"><div><strong>按条件组一份标准练习</strong><small>${allowed ? "题库卷保存题目快照，可导出相同编号的学生版与教师版。" : "题库组卷仅对已授权测试账号开放；已有 AI 练习不受影响。"}</small></div><button class="button button-primary" type="button" id="open-compose" ${allowed ? "" : "disabled"}>${allowed ? "题库组卷" : "尚未开放"}</button></div>
      <div class="learn-list">${state.papers.length ? state.papers.map(paperRow).join("") : empty("还没有保存的试卷", allowed ? "从学科、题型、难度和题量开始组卷。" : "可先使用实验助手生成 AI 练习；真实题库经审核与授权后开放。")}</div>`;
    const button = document.getElementById("open-compose");
    if (allowed) button.onclick = () => renderComposer(target);
  }

  async function renderComposer(target) {
    target.innerHTML = `<form class="paper-composer" id="paper-compose-form"><header><div><p class="eyebrow">QUESTION BANK / 受控题库</p><h2>组一份练习卷</h2><p id="compose-source">正在读取可用题源…</p></div><button class="back-link" type="button" id="compose-cancel">返回试卷夹</button></header>
      <div class="compose-grid"><label>学科<select name="subject" id="compose-subject"><option value="">全部学科</option></select></label>
      <label>题量<input name="count" type="number" min="1" max="100" value="5" required></label>
      <label>难度<select name="difficulty" id="compose-difficulty"><option value="">不限难度</option></select></label>
      <label>题型<select name="type" id="compose-type"><option value="">不限题型</option></select></label>
      <label>每题分值（可选）<input name="points" type="number" min="0" max="1000" step="0.5" placeholder="沿用题目分值"></label>
      <label>随机种子（可选）<input name="seed" maxlength="80" placeholder="同条件可复现"></label></div>
      <label>知识点（可选）<select name="knowledge" id="compose-knowledge"><option value="">不限知识点</option></select></label>
      <div class="compose-actions"><button class="button button-primary" type="submit" id="compose-submit">生成试卷</button><span>不足时会列出具体缺口，不会自动补入未审核题目。</span></div>
      <div class="form-error" id="compose-error" role="alert"></div><div id="compose-gaps"></div></form>`;
    document.getElementById("compose-cancel").onclick = () => renderPapers(target).catch((e) => showToast(e.message));
    const form = document.getElementById("paper-compose-form");
    let facets;
    try {
      facets = await client.api("/question-bank/facets");
    } catch (error) {
      document.getElementById("compose-error").textContent = error.message;
      return;
    }
    const fill = (id, entries, allLabel) => {
      const select = document.getElementById(id);
      select.insertAdjacentHTML("beforeend", (entries || []).map((item) => `<option value="${esc(item.value)}">${esc(item.label || item.value)}（${item.count}）</option>`).join(""));
      if (allLabel && id === "compose-subject") select.options[0].textContent = allLabel;
    };
    fill("compose-subject", facets.subjects, "全部学科");
    fill("compose-difficulty", facets.difficulties, "不限难度");
    fill("compose-type", facets.types, "不限题型");
    fill("compose-knowledge", facets.knowledge_points, "不限知识点");
    document.getElementById("compose-source").textContent = `当前可用 ${facets.total} 道已审核、授权题目 · 题库版本 ${facets.questionBankVersion}${facets.synthetic_only ? " · 仅原创合成验收夹具，不是正式题源" : ""}`;
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = document.getElementById("compose-submit");
      const errorBox = document.getElementById("compose-error");
      const gapsBox = document.getElementById("compose-gaps");
      errorBox.textContent = ""; gapsBox.innerHTML = "";
      const data = new FormData(form);
      const payload = {
        title: `智能组卷 · ${data.get("subject") || "综合"} · ${data.get("count")} 题`,
        count: Number(data.get("count")),
        client_request_id: client.requestId("compose"),
      };
      for (const key of ["subject", "difficulty", "type", "knowledge", "seed"]) {
        const value = String(data.get(key) || "").trim();
        if (!value) continue;
        if (key === "knowledge") payload.knowledge_points = [value];
        else if (key === "type") payload.question_types = { [value]: { count: payload.count } };
        else payload[key] = value;
      }
      if (payload.question_types) delete payload.count;
      const points = String(data.get("points") || "").trim();
      if (points) payload.points = Number(points);
      button.disabled = true; button.textContent = "正在选题…";
      try {
        const result = await client.api("/papers/compose", { method: "POST", body: JSON.stringify(payload) });
        const paper = result.paper || result;
        location.hash = `#/learn/papers/${paper.id}`;
      } catch (error) {
        errorBox.textContent = error.message;
        const gaps = error.details?.gaps || [];
        gapsBox.innerHTML = gaps.length ? `<ul class="compose-gap-list">${gaps.map((gap) => `<li>${esc(gap.label || gap.bucket)}：需要 ${gap.requested}，可用 ${gap.available}，缺 ${gap.missing}</li>`).join("")}</ul>` : "";
      } finally {
        button.disabled = false; button.textContent = "生成试卷";
      }
    };
  }

  async function renderProgress(target) {
    const data = await client.api("/progress");
    state.progress = data.progress || [];
    target.innerHTML = `<div class="learn-list">${state.progress.length ? state.progress.map(progressRow).join("") : empty("还没有实验记录", "打开实验后会自动记录浏览；试点实验还可记录运行结果。", '<a class="button" href="#/physics/general">去探索</a>')}</div>`;
  }

  async function renderPaperDetail(id) {
    if (!client.state.user) { app.innerHTML = `<div class="learning-page">${pageHead("PAPER", "试卷详情")}${gate()}</div>`; return; }
    app.innerHTML = `<div class="learning-page"><p class="learning-loading">正在读取试卷…</p></div>`;
    try {
      const data = await client.api(`/papers/${encodeURIComponent(id)}`);
      const paper = data.paper || data;
      const qs = paperQuestions(paper);
      const payload = paper.payload || {};
      const bank = isBankPaper(paper);
      const canExport = client.state.features.questionBank || !bank;
      const conversationId = paper.conversation_id || payload.conversation_id;
      app.innerHTML = `<div class="learning-page paper-detail">
        <a class="back-link" href="#/learn/papers">← 返回试卷夹</a>
        ${pageHead(bank ? "QUESTION BANK PAPER" : "AI PRACTICE", paperTitle(paper), `${esc(paperMeta(paper))} · ${(paper.created_at || "").slice(0, 10)} · ${bank ? "题库冻结快照" : "AI 生成，请结合教材核对"}`)}
        <div class="paper-detail-actions"><span>${bank ? `题库版本 ${esc(paper.questionBankVersion || payload.questionBankVersion || "—")} · 师生版题目编号一致` : "旧 AI 练习按原快照预览；Word 导出沿用同一内容。"}</span><div class="paper-download-actions">${canExport ? `<button class="button" type="button" data-download-paper="${paper.id}" data-variant="student">下载学生卷</button><button class="button button-primary" type="button" data-download-paper="${paper.id}" data-variant="teacher">下载教师卷</button>` : `<button class="button" type="button" disabled>题库下载未开放</button>`}${conversationId ? `<a class="button" href="#/chat/${conversationId}">返回原对话</a>` : ""}</div></div>
        <article class="paper-preview">${qs.map((q, i) => `<section><h2>${i + 1}. ${esc(q.stem)}</h2>${q.options?.length ? `<ol type="A">${q.options.map((o) => `<li>${esc(typeof o === "string" ? o : o.text || o.content || "")}</li>`).join("")}</ol>` : ""}<details><summary>答案与解析</summary><p><b>答案：</b>${esc(Array.isArray(q.answer) ? q.answer.join("；") : q.answer)}</p>${q.explanation ? `<p>${esc(q.explanation)}</p>` : ""}</details></section>`).join("")}</article>
      </div>`;
    } catch (error) {
      app.innerHTML = `<div class="learning-page">${pageHead("PAPER", "试卷不可用")}${empty("无法打开试卷", error.message, '<a class="button" href="#/learn/papers">返回试卷夹</a>')}</div>`;
    }
  }

  function stopChatPolling() {
    if (state.pollTimer) clearTimeout(state.pollTimer);
    state.pollTimer = 0;
    state.pollAttempts = 0;
  }

  function renderTurnStatus(turns, conversationId) {
    const form = document.getElementById("chat-composer");
    document.getElementById("chat-turn-status")?.remove();
    const turn = [...(turns || [])].reverse().find((item) =>
      ["failed", "timeout", "pending", "running"].includes(item.state));
    if (!form || !turn) return;
    const active = ["pending", "running"].includes(turn.state);
    const box = document.createElement("div");
    box.id = "chat-turn-status";
    box.className = "chat-turn-error";
    box.innerHTML = active
      ? `<p class="chat-pending">正在结合实验资料思考…</p>`
      : `<p>回答未完成：${esc(turn.error_message || turn.error_code || "请重试")}</p>
        ${turn.error_code === "AGENT_NOT_CONFIGURED" ? `<p class="chat-error-hint">当前服务器未配置通用 AI 模型。你仍可打开对应实验手动运行；若问题属于小车或双星 M6，可直接发送明确参数，受控实验流程不依赖通用模型。</p><a class="button" href="#/physics/general">浏览实验</a>` : ""}
        <button class="button" type="button" data-retry-turn="${esc(turn.id)}">重试本轮</button>`;
    form.insertAdjacentElement("beforebegin", box);
    if (active) scheduleChatPoll(conversationId, turn.id);
  }

  function scheduleChatPoll(conversationId, turnId) {
    if (state.pollTimer || state.pollAttempts >= 120 || client.isPages || !client.state.user) return;
    if (location.hash !== `#/chat/${conversationId}`) return;
    const token = state.token;
    state.pollAttempts += 1;
    state.pollTimer = setTimeout(async () => {
      state.pollTimer = 0;
      if (token !== state.token || location.hash !== `#/chat/${conversationId}`) return;
      try {
        const data = await client.api(`/conversations/${encodeURIComponent(conversationId)}`);
        if (token !== state.token || location.hash !== `#/chat/${conversationId}`) return;
        const conversation = data.conversation || data;
        const turns = data.turns || [];
        const active = turns.some((turn) => ["pending", "running"].includes(turn.state));
        const renderedCount = document.querySelectorAll("#chat-messages .chat-message").length;
        if (!active || renderedCount !== (conversation.messages || []).length) {
          const input = document.getElementById("chat-input");
          const draft = input?.value || "";
          drawChat(conversation, []);
          const nextInput = document.getElementById("chat-input");
          if (nextInput) nextInput.value = draft;
        }
        renderTurnStatus(turns, conversationId);
        if (!active) stopChatPolling();
      } catch (error) {
        if (token !== state.token) return;
        if (state.pollAttempts < 8) scheduleChatPoll(conversationId, turnId);
        else showToast(`暂时无法刷新回答状态：${error.message}`);
      }
    }, 2000);
  }

  async function renderChat(id) {
    if (!client.state.user) { app.innerHTML = `<div class="learning-page">${pageHead("CHAT", "学习对话")}${gate()}</div>`; return; }
    const token = ++state.token;
    stopChatPolling();
    app.innerHTML = `<div class="learning-page chat-page"><div id="chat-root"><p class="learning-loading">正在恢复对话…</p></div></div>`;
    try {
      const data = await client.api(`/conversations/${encodeURIComponent(id)}`);
      if (token !== state.token) return;
      const conversation = data.conversation || data;
      const turns = data.turns || [];
      const context = chatContext(conversation, turns);
      rememberChatContext(conversation.id, context);
      drawChat(conversation, []);
      renderTurnStatus(turns, conversation.id);
      if (client.state.pendingQuestion && !(conversation.messages || []).length) {
        const question = client.state.pendingQuestion;
        client.state.pendingQuestion = "";
        await sendTurn(conversation.id, question, context);
      }
    } catch (error) {
      document.getElementById("chat-root").innerHTML = empty("无法打开对话", error.message, '<a class="button" href="#/learn/conversations">返回对话列表</a>');
    }
  }

  function drawChat(conversation, turns) {
    const root = document.getElementById("chat-root");
    if (!root) return;
    const messages = conversation.messages || [];
    root.innerHTML = `<header class="chat-head"><a href="#/learn/conversations" aria-label="返回对话列表">←</a><div><p>LEARNING DIALOGUE</p><h1>${esc(conversation.title || "新对话")}</h1></div><button type="button" class="button" id="chat-rename">重命名</button></header>
      <div class="chat-messages" id="chat-messages">${messages.length ? messages.map(messageHTML).join("") : '<div class="chat-welcome"><h2>这个实验，你想弄懂什么？</h2><p>可以问原理、变量、误差或现象；回答会尽量附上来历。</p></div>'}</div>
      <form class="chat-composer" id="chat-composer"><textarea id="chat-input" rows="2" maxlength="4000" placeholder="继续追问…（Enter 发送，Shift+Enter 换行）"></textarea><button class="button button-primary" type="submit">发送 ↗</button></form>`;
    const form = document.getElementById("chat-composer");
    const input = document.getElementById("chat-input");
    const context = chatContext(conversation, []);
    form.addEventListener("submit", (e) => { e.preventDefault(); sendTurn(conversation.id, input.value, context); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
    });
    for (const message of messages) {
      if (!message.lab_action?.id) continue;
      const card = root.querySelector(`[data-lab-action-id="${CSS.escape(message.lab_action.id)}"]`);
      if (card) card._labAction = message.lab_action;
    }
    hydrateChatActionSummaries();
    document.getElementById("chat-rename").onclick = async () => {
      const title = window.prompt("新的对话名称", conversation.title || "");
      if (!title || !title.trim()) return;
      try {
        const data = await client.api(`/conversations/${conversation.id}`, { method: "PUT", body: JSON.stringify({ title: title.trim().slice(0, 200) }) });
        const updated = data.conversation || data;
        document.querySelector(".chat-head h1").textContent = updated.title;
      } catch (error) { showToast(error.message); }
    };
    scrollChat();
  }

  function labActionHTML(action) {
    if (!action?.id) return "";
    const label = action.semantic_action ? "待确认实验动作" : "待确认实验方案";
    const summary = action.semantic_action ? "点击查看并填写动作参数" : "点击核对实验参数";
    return `<div class="chat-lab-action" data-lab-action-id="${esc(action.id)}"><p><b>${label}</b><small class="chat-action-summary">${esc(summary)}</small><details class="chat-action-raw"><summary>逐项核对参数与完整 JSON</summary><div class="chat-action-details"></div><pre>${esc(JSON.stringify(action.args || action.params || {}, null, 2))}</pre></details><button class="button button-primary" type="button" data-open-lab-action="${esc(action.id)}">核对并${action.semantic_action ? "确认执行" : "应用运行"}</button></div>`;
  }

  async function hydrateChatActionSummaries() {
    const cards = [...document.querySelectorAll("#chat-root [data-lab-action-id]")];
    if (!cards.length) return;
    try {
      const { formatLabParams, actionCapability, labParamDetailsHTML } = await import("./lab-bridge/format.js?v=20261211a");
      for (const card of cards) {
        const action = card._labAction;
        if (!action) continue;
        const params = action.semantic_action ? action.args : action.params;
        const capability = actionCapability(action);
        const target = card.querySelector(".chat-action-summary");
        if (target) target.textContent = formatLabParams(params, capability);
        const details = card.querySelector(".chat-action-details");
        if (details) details.innerHTML = labParamDetailsHTML(params, capability, { showAllDisclosure: true });
      }
    } catch {}
  }

  function messageHTML(message) {
    const role = message.role === "user" ? "user" : "assistant";
    const sources = message.sources || [];
    return `<article class="chat-message ${role}"><span>${role === "user" ? "我" : "AI"}</span><div><p>${esc(message.content).replaceAll("\n", "<br>")}</p>${message.lab_action ? labActionHTML(message.lab_action) : ""}${sources.length ? `<details class="chat-sources"><summary>资料来源 · ${sources.length}</summary>${sources.map((s, i) => `<p><b>S${i + 1}</b> ${esc(s.title || s.id)}<small>${esc(s.source || "")}</small></p>`).join("")}</details>` : ""}</div></article>`;
  }

  function turnHTML(turn) {
    let html = "";
    if (turn.user_message) html += messageHTML(turn.user_message);
    if (turn.assistant_message) html += messageHTML(turn.assistant_message);
    if (["pending", "running"].includes(turn.state)) html += `<div class="chat-message assistant"><span>AI</span><div><p class="chat-pending">正在结合实验资料思考…</p></div></div>`;
    if (turn.state === "failed") html += `<div class="chat-turn-error"><p>回答失败：${esc(turn.error_message || turn.error_code || "请重试")}</p><button class="button" type="button" data-retry-turn="${esc(turn.id)}">重试本轮</button></div>`;
    return html;
  }

  function scrollChat() { const box = document.getElementById("chat-messages"); if (box) box.scrollTop = box.scrollHeight; }

  async function sendTurn(conversationId, text, context = null) {
    const question = String(text || "").trim();
    if (!question || state.sending.has(conversationId)) return;
    state.sending.add(conversationId);
    const form = document.getElementById("chat-composer");
    const submit = form?.querySelector("button[type=submit]");
    const input = document.getElementById("chat-input");
    if (submit) submit.disabled = true;
    if (input) input.value = "";
    const box = document.getElementById("chat-messages");
    if (box) {
      if (box.querySelector(".chat-welcome")) box.innerHTML = "";
      box.insertAdjacentHTML("beforeend", messageHTML({ role: "user", content: question }) + '<div class="chat-message assistant chat-pending-row"><span>AI</span><div><p class="chat-pending">正在结合实验资料思考…</p></div></div>');
      scrollChat();
    }
    const submitContext = context || chatContext({ id: conversationId }, []);
    rememberChatContext(conversationId, submitContext);
    const panel = window.__vepLabPanel;
    const revision = panel?.experimentId === submitContext.experiment_id
      && (panel?.variantId || "") === (submitContext.variant_id || "")
      && Number.isInteger(panel.host?.revision) ? panel.host.revision : undefined;
    try {
      const data = await client.api(`/conversations/${conversationId}/turns`, {
        method: "POST",
        body: JSON.stringify({
          message: question, client_request_id: client.requestId("turn"),
          experiment_id: submitContext.experiment_id || "",
          variant_id: submitContext.variant_id || "",
          expected_revision: revision,
        }),
      });
      const turn = data.turn || data;
      const fresh = await client.api(`/conversations/${conversationId}`);
      if (`#/chat/${conversationId}` !== location.hash) return;
      const conversation = fresh.conversation || fresh;
      const turns = fresh.turns || [turn];
      drawChat(conversation, []);
      renderTurnStatus(turns, conversationId);
    } catch (error) {
      showToast(error.message);
      const fresh = await client.api(`/conversations/${conversationId}`).catch(() => null);
      if (fresh && `#/chat/${conversationId}` === location.hash) {
        const conversation = fresh.conversation || fresh;
        drawChat(conversation, []);
        renderTurnStatus(fresh.turns || [], conversationId);
      }
    } finally {
      state.sending.delete(conversationId);
      if (`#/chat/${conversationId}` === location.hash) {
        const currentForm = document.getElementById("chat-composer");
        const currentSubmit = currentForm?.querySelector("button[type=submit]");
        if (currentSubmit) currentSubmit.disabled = false;
      }
    }
  }

  async function retryTurn(turnId, conversationId, button) {
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      await client.api(`/turns/${turnId}/retry`, { method: "POST", body: "{}" });
      const fresh = await client.api(`/conversations/${conversationId}`);
      if (`#/chat/${conversationId}` === location.hash) {
        const conversation = fresh.conversation || fresh;
        const turns = fresh.turns || [];
        drawChat(conversation, []);
        renderTurnStatus(turns, conversationId);
      }
    } catch (error) {
      showToast(error.message);
      if (button) button.disabled = false;
    }
  }

  async function render(route) {
    stopChatPolling();
    state.token += 1;
    if (route.name === "login") return renderLogin(route);
    if (route.name === "learn/papers" && route.id) return renderPaperDetail(route.id);
    if (route.name === "chat") return renderChat(route.id);
    return renderLearn(route);
  }

  // Global actions from learning lists/home.
  app.addEventListener("submit", (event) => {
    if (event.target.id === "learning-ask-form") {
      event.preventDefault();
      startQuestion(document.getElementById("learning-question").value);
    }
  });
  app.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-learning-action]");
    if (action) {
      const input = document.getElementById("learning-question");
      if (action.dataset.learningAction === "principle") {
        input.value = "这个实验的核心原理、变量和误差来源是什么？";
        input.focus();
      } else if (action.dataset.learningAction === "paper") {
        if (!client.state.user) {
          client.rememberDraft(input?.value || "", "#/learn/papers?compose=1");
          client.requireLogin("#/learn/papers?compose=1");
        } else if (!client.state.features.questionBank) {
          location.hash = "#/learn/papers";
          showToast("题库组卷仅对已授权测试账号开放；AI 练习仍可使用。");
        } else {
          location.hash = "#/learn/papers?compose=1";
        }
      }
      return;
    }
    const openAction = event.target.closest("[data-open-lab-action]");
    if (openAction) {
      const card = openAction.closest("[data-lab-action-id]");
      const actionId = card?.dataset.labActionId;
      // The canonical action is fetched from the server; never trust params
      // scraped from model-visible HTML for execution authorization.
      try {
        const result = await client.api(`/lab/actions/${encodeURIComponent(actionId)}`);
        const action = result.action || result;
        sessionStorage.setItem("vep.pendingLabAction", JSON.stringify(action));
        location.hash = `#/experiment/${encodeURIComponent(action.experiment_id)}${action.variant_id ? `?exp=${encodeURIComponent(action.variant_id)}` : ""}`;
      } catch (error) { showToast(error.message); }
      return;
    }
    const retry = event.target.closest("[data-retry-turn]");
    if (retry) {
      const conversationId = location.hash.match(/^#\/chat\/([^?]+)/)?.[1];
      if (conversationId) await retryTurn(retry.dataset.retryTurn, decodeURIComponent(conversationId), retry);
      return;
    }
    const download = event.target.closest("[data-download-paper]");
    if (download) {
      downloadPaper(download.dataset.downloadPaper, download.dataset.variant, download);
      return;
    }
    const del = event.target.closest("[data-delete-conversation]");
    if (del && window.confirm("确定删除这段对话？此操作不可撤销。")) {
      try {
        await client.api(`/conversations/${del.dataset.deleteConversation}`, { method: "DELETE" });
        const target = document.getElementById("learning-content");
        if (target && location.hash === "#/learn/conversations") await renderConversations(target);
        else del.closest(".learn-row")?.remove();
      } catch (error) { showToast(error.message); }
      return;
    }
    const complete = event.target.closest("[data-progress-complete],[data-progress-reset]");
    if (complete) {
      const reset = complete.hasAttribute("data-progress-reset");
      try {
        await client.api("/progress/events", { method: "POST", body: JSON.stringify({
          client_event_id: client.requestId(reset ? "reset" : "complete"),
          experiment_id: complete.dataset.progressComplete || complete.dataset.progressReset,
          variant_id: complete.dataset.variant || "",
          kind: reset ? "completion_reset" : "completion_confirmed",
          evidence_id: "manual",
        }) });
        if (location.hash === "#/learn/progress") {
          const target = document.getElementById("learning-content");
          await renderProgress(target);
        } else {
          showToast(reset ? "已撤销完成，浏览和运行记录仍保留" : "已标记完成");
        }
      } catch (error) { showToast(error.message); }
    }
  });

  let previousUserId = client.state.user?.id ?? null;
  function currentLearningRoute() {
    const raw = location.hash.replace(/^#\/?/, "").split("?")[0];
    const segments = raw.split("/");
    if (segments[0] === "chat" && segments[1]) return { name: "chat", id: decodeURIComponent(segments[1]) };
    if (segments[0] === "learn") {
      const name = segments[1] ? `learn/${segments[1]}` : "learn";
      return { name, id: segments[2] ? decodeURIComponent(segments.slice(2).join("/")) : "" };
    }
    if (segments[0] === "login") return { name: "login", next: "#/home" };
    return null;
  }

  client.subscribe((s) => {
    document.body.dataset.agentStatus = s.status;
    sessionNote();
    const userId = s.user?.id ?? null;
    if (userId === previousUserId) return;
    if (previousUserId) client.state.pendingQuestion = "";
    previousUserId = userId;
    stopChatPolling();
    state.token += 1;
    state.conversations = [];
    state.papers = [];
    state.progress = [];
    const route = currentLearningRoute();
    if (route) render(route);
  });
  window.__vepLearning = { render, mountHome, startQuestion };
})();
