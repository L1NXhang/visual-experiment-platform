/* 门户天体与中学物理入口的轻量动态插图。Canvas 2D，无外部资源。 */
(() => {
  "use strict";
  const instances = new Set();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function palette() {
    const light = document.documentElement.dataset.theme === "light";
    return light ? {
      ink: "29,29,31", muted: "110,110,115", accent: "0,113,227", soft: "0,113,227",
      orbit: "rgba(30,70,110,.18)", planet: "#f7fbff", ring: "rgba(55,91,125,.5)",
    } : {
      ink: "236,233,226", muted: "195,176,138", accent: "195,176,138", soft: "201,196,184",
      orbit: "rgba(195,176,138,.17)", planet: "#d8d2c4", ring: "rgba(195,176,138,.5)",
    };
  }

  function setup(canvas, drawFrame) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    let width = 1, height = 1, dpr = 1, raf = 0, visible = true, last = 0, time = 0;
    function resize() {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function frame(now) {
      raf = 0;
      if (!visible) return;
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
      last = now;
      time += dt;
      drawFrame(ctx, width, height, time, palette());
      if (!reduceMotion.matches) raf = requestAnimationFrame(frame);
    }
    function start() {
      if (raf || reduceMotion.matches || !visible) return;
      last = 0;
      raf = requestAnimationFrame(frame);
    }
    const ro = new ResizeObserver(() => { resize(); drawFrame(ctx, width, height, time, palette()); });
    ro.observe(canvas);
    const io = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) start();
      else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }, { threshold: 0.02 });
    io.observe(canvas);
    const observer = new MutationObserver(() => drawFrame(ctx, width, height, time, palette()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    resize();
    drawFrame(ctx, width, height, time, palette());
    start();
    const instance = {
      dispose() {
        if (raf) cancelAnimationFrame(raf);
        ro.disconnect(); io.disconnect(); observer.disconnect(); instances.delete(instance);
      },
    };
    instances.add(instance);
    return instance;
  }

  function sphere(ctx, x, y, radius, colors) {
    const gradient = ctx.createRadialGradient(x - radius * 0.35, y - radius * 0.42, radius * 0.08, x, y, radius);
    gradient.addColorStop(0, colors[0]);
    gradient.addColorStop(0.52, colors[1]);
    gradient.addColorStop(1, colors[2]);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = gradient;
    ctx.fill();
  }

  function solar(canvas) {
    return setup(canvas, (ctx, w, h, t, c) => {
      ctx.clearRect(0, 0, w, h);
      const cx = w * 0.5, cy = h * 0.48;
      const unit = Math.min(w, h);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.16);

      // 轨道与刻度
      for (const [rx, ry] of [[0.34, 0.13], [0.45, 0.18], [0.24, 0.09]]) {
        ctx.beginPath();
        ctx.ellipse(0, 0, unit * rx, unit * ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = c.orbit;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      for (let i = 0; i < 24; i++) {
        const a = i / 24 * Math.PI * 2;
        const r = unit * 0.48;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r * 0.2);
        ctx.lineTo(Math.cos(a) * (r + (i % 6 === 0 ? 5 : 2.5)), Math.sin(a) * (r + 2) * 0.2);
        ctx.strokeStyle = c.orbit;
        ctx.stroke();
      }

      // 中央恒星与光晕
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, unit * 0.14);
      glow.addColorStop(0, `rgba(${c.accent},.2)`);
      glow.addColorStop(1, `rgba(${c.accent},0)`);
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(0, 0, unit * 0.14, 0, Math.PI * 2); ctx.fill();
      sphere(ctx, 0, 0, unit * 0.047, ["#fff8df", "#d8bd83", "#8b7045"]);

      const planets = [
        { rx: 0.24, ry: 0.09, speed: 0.42, size: 0.022, phase: 1.2, sat: false },
        { rx: 0.34, ry: 0.13, speed: 0.27, size: 0.034, phase: 3.5, sat: true },
        { rx: 0.45, ry: 0.18, speed: 0.18, size: 0.027, phase: 5.2, sat: false },
      ];
      for (const p of planets) {
        const a = p.phase + t * p.speed;
        const x = Math.cos(a) * unit * p.rx;
        const y = Math.sin(a) * unit * p.ry;
        // 行星在轨道面上的柔和投影
        ctx.beginPath();
        ctx.ellipse(x + 4, y + p.size * unit * 1.8, p.size * unit * 1.15, p.size * unit * 0.35, 0, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0,0,0,.16)";
        ctx.fill();
        if (p.sat) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(-0.28);
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size * unit * 2.15, p.size * unit * 0.62, 0, 0, Math.PI * 2);
          ctx.strokeStyle = c.ring;
          ctx.lineWidth = Math.max(1, unit * 0.009);
          ctx.stroke();
          ctx.restore();
        }
        sphere(ctx, x, y, p.size * unit, p.sat ? ["#ffffff", "#c8d3dc", "#657789"] : ["#fff6dc", "#c5ae82", "#746345"]);
        if (p.sat) {
          // 卫星与小轨道
          const ma = -t * 0.85;
          const mx = x + Math.cos(ma) * unit * 0.075;
          const my = y + Math.sin(ma) * unit * 0.028;
          ctx.beginPath(); ctx.ellipse(x, y, unit * 0.075, unit * 0.028, 0, 0, Math.PI * 2); ctx.strokeStyle = c.orbit; ctx.stroke();
          sphere(ctx, mx, my, unit * 0.009, ["#ffffff", "#d9d4c8", "#8a857b"]);
        }
      }
      ctx.restore();
      ctx.fillStyle = `rgba(${c.muted},.55)`;
      ctx.font = `${Math.max(7, unit * 0.027)}px Consolas, monospace`;
      ctx.textAlign = "center";
      ctx.fillText("KEPLER / ORBITAL MOTION", w / 2, h * 0.94);
    });
  }

  function schoolPendulum(canvas) {
    let angle = 1.05, velocity = 0, lastTime = 0;
    return setup(canvas, (ctx, w, h, t, c) => {
      const dt = Math.min(0.035, lastTime ? t - lastTime : 1 / 60);
      lastTime = t;
      // 轻阻尼只用于门户装饰，保持持续可见。
      const acceleration = -2.1 * Math.sin(angle) - 0.035 * velocity;
      velocity += acceleration * dt;
      angle += velocity * dt;
      if (Math.abs(angle) < 0.08 && Math.abs(velocity) < 0.12) velocity += 0.25;
      ctx.clearRect(0, 0, w, h);
      const unit = Math.min(w, h);
      const ox = w * 0.5, oy = h * 0.23;
      const length = unit * 0.34;
      const x = ox + Math.sin(angle) * length;
      const y = oy + Math.cos(angle) * length;
      const x2 = ox + Math.sin(angle + 0.12) * length * 0.78;
      const y2 = oy + Math.cos(angle + 0.12) * length * 0.78;

      // 地面与实时投影
      const floorY = h * 0.83;
      const shadowScale = 0.7 + Math.cos(angle) * 0.18;
      const sg = ctx.createRadialGradient(x, floorY, 1, x, floorY, unit * 0.14 * shadowScale);
      sg.addColorStop(0, "rgba(0,0,0,.34)");
      sg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.save(); ctx.scale(1, 0.24); ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(x, floorY / 0.24, unit * 0.14 * shadowScale, 0, Math.PI * 2); ctx.fill(); ctx.restore();

      ctx.strokeStyle = c.orbit;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox, floorY); ctx.moveTo(ox - unit * 0.17, floorY); ctx.lineTo(ox + unit * 0.19, floorY); ctx.stroke();
      ctx.strokeStyle = `rgba(${c.ink},.58)`;
      ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.moveTo(ox - unit * 0.1, oy); ctx.lineTo(ox + unit * 0.08, oy); ctx.moveTo(ox, oy); ctx.lineTo(x, y); ctx.stroke();
      ctx.strokeStyle = `rgba(${c.accent},.3)`;
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(x2, y2); ctx.stroke();
      sphere(ctx, x, y, unit * 0.032, ["#fff4d6", "#c3a46d", "#66502f"]);
      sphere(ctx, x2, y2, unit * 0.021, ["#ffffff", "#b9b3a6", "#625f58"]);
      ctx.fillStyle = `rgba(${c.muted},.55)`;
      ctx.font = `${Math.max(7, unit * 0.026)}px Consolas, monospace`;
      ctx.textAlign = "center";
      ctx.fillText("ENERGY / MOMENTUM / MOTION", w / 2, h * 0.94);
    });
  }

  window.__vepAstroVisuals = {
    refresh(root = document) {
      instances.forEach((instance) => instance.dispose());
      root.querySelectorAll("canvas[data-astro-visual='solar']").forEach(solar);
      root.querySelectorAll("canvas[data-astro-visual='pendulum']").forEach(schoolPendulum);
    },
  };
})();
