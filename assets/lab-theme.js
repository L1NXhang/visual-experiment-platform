/* 实验页内的左边缘呼出支持：跨 iframe（含 39 合集的 srcdoc）转发指针状态。 */
(function () {
  "use strict";
  if (window.__vepLabThemeReady) return;
  window.__vepLabThemeReady = true;

  var scriptSrc = document.currentScript && document.currentScript.src;
  var themeHref = scriptSrc ? new URL("lab-theme.css", scriptSrc).href : "";
  var scriptHref = scriptSrc || "";
  var watchedFrames = new WeakSet();

  function currentTheme() {
    try {
      return new URLSearchParams(location.search).get("vep-theme") ||
        localStorage.getItem("vep.theme") || "dark";
    } catch (error) { return "dark"; }
  }

  function applyTheme(doc, theme) {
    if (!doc || !doc.documentElement) return;
    var next = theme === "light" ? "light" : "dark";
    doc.documentElement.setAttribute("data-vep-theme", "on");
    doc.documentElement.setAttribute("data-vep-color", next);
    doc.documentElement.style.colorScheme = next;
    // 部分实验在初始化时读取主题；确保延迟执行的脚本也能读到正确值。
    try { doc.defaultView.localStorage.setItem("vep.theme", next); } catch (error) {}
  }

  // 39 合集使用 srcdoc 再嵌一层实验；载入后把同一主题与边缘脚本注入进去。
  function themeFrame(frame) {
    try {
      var doc = frame.contentDocument;
      if (!doc || !doc.documentElement) return;
      applyTheme(doc, currentTheme());
      if (themeHref && !doc.getElementById("vep-lab-theme")) {
        var link = doc.createElement("link");
        link.id = "vep-lab-theme";
        link.rel = "stylesheet";
        link.href = themeHref;
        (doc.head || doc.documentElement).appendChild(link);
      }
      if (scriptHref && !doc.getElementById("vep-lab-theme-js")) {
        var script = doc.createElement("script");
        script.id = "vep-lab-theme-js";
        script.src = scriptHref;
        (doc.head || doc.documentElement).appendChild(script);
      }
    } catch (error) {
      /* 跨源 iframe 无法注入，忽略。 */
    }
  }

  function watchFrame(frame) {
    if (watchedFrames.has(frame)) return;
    watchedFrames.add(frame);
    frame.addEventListener("load", function () { themeFrame(frame); });
    themeFrame(frame);
  }

  function scanFrames(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll("iframe").forEach(watchFrame);
  }

  scanFrames(document);
  if (window.MutationObserver) {
    new MutationObserver(function (records) {
      records.forEach(function (record) {
        record.addedNodes.forEach(function (node) {
          if (node.nodeType !== 1) return;
          if (node.tagName === "IFRAME") watchFrame(node);
          scanFrames(node);
        });
      });
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  var edgeState = false;
  function post(state) {
    if (state === edgeState) return;
    edgeState = state;
    try {
      if (window.top !== window) {
        window.top.postMessage({ source: "vep-lab", type: "rail", open: state }, "*");
      }
    } catch (error) {
      /* 跨源时忽略，不影响实验本身。 */
    }
  }

  document.addEventListener("pointermove", function (event) {
    if (event.pointerType && event.pointerType !== "mouse") return;
    if (event.clientX <= 24) post(true);
    else if (event.clientX >= 48) post(false);
  }, { passive: true });

  document.addEventListener("pointerleave", function () { post(false); });

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.source !== "vep-theme" || data.type !== "change") return;
    var theme = data.theme === "light" ? "light" : "dark";
    applyTheme(document, theme);
    try { localStorage.setItem("vep.theme", theme); } catch (error) {}
    scanFrames(document);
    document.querySelectorAll("iframe").forEach(themeFrame);
  });

  applyTheme(document, currentTheme());
})();
