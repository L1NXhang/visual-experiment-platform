(() => {
  "use strict";
  const query = window.matchMedia("(max-width: 760px)");
  const app = () => document.getElementById("app");

  function collapse() {
    const root = app();
    if (root && query.matches) {
      root.classList.add("no-left", "no-right");
    }
  }

  function init() {
    collapse();
    const root = app();
    const stage = document.getElementById("stage");
    if (root && stage) {
      stage.addEventListener("pointerdown", () => {
        if (query.matches) root.classList.add("no-left", "no-right");
      });
    }
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && query.matches) collapse();
    });

    const footer = document.querySelector("footer");
    if (footer && typeof ResizeObserver === "function") {
      const syncFooter = () => {
        if (query.matches) root.style.setProperty("--lab-footer-h", `${footer.offsetHeight}px`);
      };
      new ResizeObserver(syncFooter).observe(footer);
      syncFooter();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  const onBreakpoint = (event) => {
    if (event.matches) collapse();
  };
  if (typeof query.addEventListener === "function") {
    query.addEventListener("change", onBreakpoint);
  } else if (typeof query.addListener === "function") {
    query.addListener(onBreakpoint);
  }
})();
