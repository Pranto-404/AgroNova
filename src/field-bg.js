// Animated landing background: a 3D wireframe field rolling towards the
// viewer, crop rows as lines, with a quiet rain of sensor data above it.
// Plain 2D canvas, paused when hidden, still when reduced motion is on.
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

export function startFieldBackground() {
  const canvas = document.createElement("canvas");
  canvas.className = "field-bg";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let w = 0, h = 0, dpr = 1;
  let green = "#c8f560", text = "#eef4ea";
  let mouseX = 0, mouseY = 0, tiltX = 0, tiltY = 0;
  let running = true, last = 0, raf = 0;

  const COLS = 34, ROWS = 30, SPAN = 26, DEPTH = 46;
  const GLYPHS = "0123456789NPKpH%°.:+-".split("");
  let drops = [];

  function readColours() {
    const style = getComputedStyle(document.documentElement);
    green = style.getPropertyValue("--green").trim() || green;
    text = style.getPropertyValue("--text").trim() || text;
  }

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 1.5);
    w = innerWidth; h = innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const columns = Math.floor(w / 26);
    drops = Array.from({ length: columns }, (_, i) => ({
      x: i * 26 + 8,
      y: Math.random() * h * 0.6,
      speed: 18 + Math.random() * 34,
      len: 4 + Math.floor(Math.random() * 9),
      on: Math.random() < 0.28,
      seed: Math.random() * 1000,
    }));
  }

  const height = (x, z, t) =>
    0.55 * Math.sin(x * 0.32 + t * 0.35) * Math.cos(z * 0.21 - t * 0.5) +
    0.3 * Math.sin((x + z) * 0.17 + t * 0.2);

  function draw(time) {
    const t = time / 1000;
    tiltX += (mouseX - tiltX) * 0.04;
    tiltY += (mouseY - tiltY) * 0.04;
    ctx.clearRect(0, 0, w, h);

    // Data rain in the upper part of the screen.
    ctx.font = "11px 'IBM Plex Mono', monospace";
    ctx.fillStyle = green;
    for (const d of drops) {
      if (!d.on) continue;
      const head = (d.y + t * d.speed) % (h * 0.75 + 200) - 100;
      for (let k = 0; k < d.len; k++) {
        const y = head - k * 14;
        if (y < 0) continue;
        const fade = (1 - k / d.len) * Math.max(0, 1 - y / (h * 0.72));
        ctx.globalAlpha = 0.16 * fade;
        const g = GLYPHS[Math.floor(d.seed + k * 7 + t * (k === 0 ? 6 : 1.2)) % GLYPHS.length];
        ctx.fillText(g, d.x + tiltX * 6, y);
      }
    }

    // The field: a perspective grid that rolls towards the viewer.
    const horizon = h * (0.5 - tiltY * 0.04) + scrollY * 0.08;
    const focal = Math.min(w, h * 1.4) * 0.9;
    const camH = 3.2;
    const travel = (t * 1.4) % 1;
    const project = (x, y, z) => {
      const s = focal / z;
      return [w * 0.5 + (x - tiltX * 2.2) * s, horizon + (camH - y) * s];
    };
    ctx.lineWidth = 1;
    ctx.strokeStyle = green;
    // Crop rows run away from the viewer.
    for (let c = 0; c <= COLS; c++) {
      const x = -SPAN + (c / COLS) * SPAN * 2;
      ctx.beginPath();
      for (let r = 0; r <= ROWS; r++) {
        const z = 1.2 + (r / ROWS) * DEPTH;
        const [px, py] = project(x, height(x, z + t * 1.4, t), z);
        r ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.globalAlpha = 0.07;
      ctx.stroke();
    }
    // Cross lines and points, faded with distance.
    for (let r = 0; r <= ROWS; r++) {
      const z = 1.2 + ((r + 1 - travel) / ROWS) * DEPTH;
      const near = 1 - z / (DEPTH + 1.2);
      ctx.beginPath();
      for (let c = 0; c <= COLS; c++) {
        const x = -SPAN + (c / COLS) * SPAN * 2;
        const [px, py] = project(x, height(x, z + t * 1.4, t), z);
        c ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.globalAlpha = 0.05 + 0.08 * near;
      ctx.stroke();
      ctx.fillStyle = r % 6 === 0 ? green : text;
      for (let c = 0; c <= COLS; c += 2) {
        const x = -SPAN + (c / COLS) * SPAN * 2;
        const [px, py] = project(x, height(x, z + t * 1.4, t), z);
        ctx.globalAlpha = (0.12 + 0.4 * near) * (r % 6 === 0 ? 1 : 0.5);
        const size = 0.6 + 1.6 * near;
        ctx.fillRect(px - size / 2, py - size / 2, size, size);
      }
    }
    // A scan line sweeps the field, like the rover's sensor pass.
    const sweepZ = 1.2 + ((t * 0.12) % 1) * DEPTH;
    ctx.beginPath();
    for (let c = 0; c <= COLS * 2; c++) {
      const x = -SPAN + (c / (COLS * 2)) * SPAN * 2;
      const [px, py] = project(x, height(x, sweepZ + t * 1.4, t) + 0.02, sweepZ);
      c ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.globalAlpha = 0.35 * (1 - sweepZ / (DEPTH + 1.2));
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function loop(time) {
    raf = requestAnimationFrame(loop);
    if (!running || time - last < 30) return;
    last = time;
    draw(time);
  }

  readColours();
  resize();
  addEventListener("resize", resize);
  addEventListener("themechange", () => { readColours(); if (reduce) draw(0); });
  addEventListener("pointermove", event => {
    mouseX = event.clientX / w - 0.5;
    mouseY = event.clientY / h - 0.5;
  }, { passive: true });
  document.addEventListener("visibilitychange", () => { running = !document.hidden; });
  if (reduce) draw(0);
  else raf = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(raf);
}
