(() => {
  "use strict";
  const query = window.matchMedia("(max-width: 760px)");

  function collapsePanels() {
    if (!query.matches) return;
    for (const side of ["left", "right"]) {
      if (!document.body.classList.contains(`${side}-open`)) continue;
      const toggle = document.getElementById(`rail-${side}-toggle`);
      if (toggle) toggle.click();
      else document.body.classList.remove(`${side}-open`);
    }
  }

  function init() {
    collapsePanels();
    const stage = document.getElementById("view");
    if (stage) {
      stage.addEventListener("pointerdown", () => {
        if (!query.matches) return;
        for (const side of ["left", "right"]) {
          if (!document.body.classList.contains(`${side}-open`)) continue;
          const toggle = document.getElementById(`rail-${side}-toggle`);
          if (toggle) toggle.click();
        }
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  const onBreakpoint = (event) => {
    if (event.matches) collapsePanels();
  };
  if (typeof query.addEventListener === "function") {
    query.addEventListener("change", onBreakpoint);
  } else if (typeof query.addListener === "function") {
    query.addListener(onBreakpoint);
  }
})();
