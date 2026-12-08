/* 门户装饰用混沌双摆：真实 RK4 积分 + 低强度金色轨迹。
   仅用于实验室入口插图，不参与全息实验室内部的物理计算。 */
(() => {
  "use strict";

  const instances = new Set();
  const params = { L1: 0.32, L2: 0.32, m1: 1, m2: 1, g: 9.81, damp: 0 };

  function derivative(state, out) {
    const [t1, t2, w1, w2] = state;
    const { L1, L2, m1, m2, g, damp } = params;
    const d = t1 - t2;
    const sin = Math.sin(d);
    const cos = Math.cos(d);
    const den = 2 * m1 + m2 - m2 * Math.cos(2 * d);
    const a1 = (-g * (2 * m1 + m2) * Math.sin(t1) - m2 * g * Math.sin(t1 - 2 * t2) -
      2 * sin * m2 * (w2 * w2 * L2 + w1 * w1 * L1 * cos)) / (L1 * den);
    const a2 = (2 * sin * (w1 * w1 * L1 * (m1 + m2) + g * (m1 + m2) * Math.cos(t1) +
      w2 * w2 * L2 * m2 * cos)) / (L2 * den);
    out[0] = w1;
    out[1] = w2;
    out[2] = a1 - damp * w1;
    out[3] = a2 - damp * w2;
  }

  const k1 = new Float64Array(4);
  const k2 = new Float64Array(4);
  const k3 = new Float64Array(4);
  const k4 = new Float64Array(4);
  const temp = new Float64Array(4);

  function rk4(state, h) {
    derivative(state, k1);
    for (let i = 0; i < 4; i++) temp[i] = state[i] + h * 0.5 * k1[i];
    derivative(temp, k2);
    for (let i = 0; i < 4; i++) temp[i] = state[i] + h * 0.5 * k2[i];
    derivative(temp, k3);
    for (let i = 0; i < 4; i++) temp[i] = state[i] + h * k3[i];
    derivative(temp, k4);
    for (let i = 0; i < 4; i++) state[i] += h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  }

  function bobPositions(state) {
    const [t1, t2] = state;
    const x1 = params.L1 * Math.sin(t1);
    const y1 = -params.L1 * Math.cos(t1);
    return {
      p1: [x1, y1],
      p2: [x1 + params.L2 * Math.sin(t2), y1 - params.L2 * Math.cos(t2)],
    };
  }

  function mount(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const a = new Float64Array([120 * Math.PI / 180, -10 * Math.PI / 180, 0, 0]);
    const b = new Float64Array([a[0] + 1e-4, a[1], 0, 0]);
    const trailA = [];
    const trailB = [];
    const maxTrail = 760;
    let width = 1;
    let height = 1;
    let dpr = 1;
    let raf = 0;
    let visible = true;
    let last = 0;
    let accumulator = 0;

    function sample(state, trail) {
      const { p2 } = bobPositions(state);
      trail.push(p2);
      if (trail.length > maxTrail) trail.shift();
    }

    // 预先展开一段轨迹，避免入口图刚出现时空空荡荡。
    for (let i = 0; i < 1500; i++) {
      rk4(a, 1 / 240);
      rk4(b, 1 / 240);
      if (i % 6 === 0) {
        sample(a, trailA);
        sample(b, trailB);
      }
    }

    function resize() {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawTrail(trail, rgb, alpha, lineWidth) {
      if (trail.length < 2) return;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < trail.length; i++) {
        const p0 = trail[i - 1];
        const p1 = trail[i];
        const age = i / trail.length;
        ctx.strokeStyle = `rgba(${rgb},${(age * age * alpha).toFixed(3)})`;
        ctx.lineWidth = 0.35 + age * lineWidth;
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]);
        ctx.lineTo(p1[0], p1[1]);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawPendulum(state, rgb, comparison) {
      const { p1, p2 } = bobPositions(state);
      const scale = Math.min(width * 0.31, height * 0.31) / (params.L1 + params.L2);
      const ox = width * 0.5;
      const oy = height * 0.34;
      const point = (p) => [ox + p[0] * scale, oy - p[1] * scale];
      const pivot = [ox, oy];
      const j1 = point(p1);
      const j2 = point(p2);

      ctx.save();
      ctx.lineCap = "round";
      if (comparison) ctx.setLineDash([2, 5]);
      ctx.strokeStyle = comparison ? "rgba(201,196,184,.24)" : "rgba(236,233,226,.66)";
      ctx.lineWidth = comparison ? 0.7 : 1.15;
      ctx.beginPath();
      ctx.moveTo(...pivot);
      ctx.lineTo(...j1);
      ctx.lineTo(...j2);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const [index, pointXY] of [j1, j2].entries()) {
        const radius = index === 0 ? 3.1 : 4.4;
        ctx.beginPath();
        ctx.arc(pointXY[0], pointXY[1], radius + 3.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb},.055)`;
        ctx.fill();
        ctx.shadowColor = `rgba(${rgb},.62)`;
        ctx.shadowBlur = comparison ? 5 : 13;
        ctx.beginPath();
        ctx.arc(pointXY[0], pointXY[1], radius, 0, Math.PI * 2);
        ctx.fillStyle = comparison ? "rgba(201,196,184,.52)" : "#d4c29b";
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();
    }

    function draw() {
      ctx.clearRect(0, 0, width, height);
      const scale = Math.min(width * 0.31, height * 0.31) / (params.L1 + params.L2);
      const ox = width * 0.5;
      const oy = height * 0.34;
      const project = (p) => [ox + p[0] * scale, oy - p[1] * scale];
      const projectedA = trailA.map((p) => project(p));
      const projectedB = trailB.map((p) => project(p));

      // 淡淡全息刻度，仅作为仪器氛围，不抢轨迹。
      ctx.save();
      ctx.strokeStyle = "rgba(195,176,138,.09)";
      ctx.lineWidth = 0.7;
      for (const radius of [0.38, 0.64]) {
        ctx.beginPath();
        ctx.arc(ox, oy, radius * scale, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let i = 0; i < 12; i++) {
        const angle = i / 12 * Math.PI * 2;
        const r0 = 0.64 * scale;
        const r1 = r0 + (i % 3 === 0 ? 5 : 2.5);
        ctx.beginPath();
        ctx.moveTo(ox + Math.cos(angle) * r0, oy + Math.sin(angle) * r0);
        ctx.lineTo(ox + Math.cos(angle) * r1, oy + Math.sin(angle) * r1);
        ctx.stroke();
      }
      ctx.restore();

      drawTrail(projectedB, "201,196,184", 0.24, 0.55);
      drawTrail(projectedA, "195,176,138", 0.56, 0.85);
      drawPendulum(b, "201,196,184", true);
      drawPendulum(a, "195,176,138", false);
    }

    function frame(now) {
      raf = 0;
      if (!visible) return;
      const dt = Math.min(0.04, last ? (now - last) / 1000 : 1 / 60);
      last = now;
      accumulator += dt * 0.72;
      let steps = 0;
      while (accumulator >= 1 / 240 && steps < 16) {
        rk4(a, 1 / 240);
        rk4(b, 1 / 240);
        accumulator -= 1 / 240;
        steps++;
      }
      if (steps) {
        sample(a, trailA);
        sample(b, trailB);
      }
      draw();
      raf = requestAnimationFrame(frame);
    }

    function start() {
      if (reduceMotion || raf || !visible) return;
      last = 0;
      raf = requestAnimationFrame(frame);
    }

    const resizeObserver = new ResizeObserver(() => { resize(); draw(); });
    resizeObserver.observe(canvas);
    const intersectionObserver = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) start();
      else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }, { threshold: 0.02 });
    intersectionObserver.observe(canvas);

    resize();
    draw();
    start();

    const instance = {
      dispose() {
        if (raf) cancelAnimationFrame(raf);
        resizeObserver.disconnect();
        intersectionObserver.disconnect();
        instances.delete(instance);
      },
    };
    instances.add(instance);
    return instance;
  }

  window.__vepChaosPendulum = {
    mount,
    refresh(root = document) {
      instances.forEach((instance) => instance.dispose());
      root.querySelectorAll("canvas[data-chaos-pendulum]").forEach(mount);
    },
  };
})();
