// Live person and animal detection on a <video>, in the viewer's browser
// (COCO-SSD on TensorFlow.js). The model code is a separate chunk that only
// loads when a camera opens; nothing runs on the farm PC and no key is needed.

import { tr } from "./i18n.js";

const LABELS = { person: ["Person", "মানুষ"], cow: ["Cow", "গরু"], dog: ["Dog", "কুকুর"], cat: ["Cat", "বিড়াল"], bird: ["Bird", "পাখি"], sheep: ["Sheep", "ভেড়া"], horse: ["Horse", "ঘোড়া"] };
const label = c => (LABELS[c] ? tr(LABELS[c][0], LABELS[c][1]) : "");

let modelP = null;
function model() {
  if (!modelP) {
    modelP = Promise.all([import("@tensorflow/tfjs"), import("@tensorflow-models/coco-ssd")])
      .then(([, coco]) => coco.load({ base: "lite_mobilenet_v2" }));
    modelP.catch(() => { modelP = null; });
  }
  return modelP;
}

// Map a box in video pixels to the element, which uses object-fit: cover.
function fit(video, w, h) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const k = Math.max(w / vw, h / vh);
  return { k, ox: (w - vw * k) / 2, oy: (h - vh * k) / 2 };
}

export function startDetect(video, overlay, onUpdate = () => {}) {
  let alive = true, timer = 0;
  const ctx = overlay.getContext("2d");
  const clear = () => ctx.clearRect(0, 0, overlay.width, overlay.height);
  onUpdate({ state: "loading" });
  const tick = async (m) => {
    if (!alive) return;
    if (video.readyState >= 2 && video.videoWidth && !video.classList.contains("hide")) {
      let preds = [];
      try { preds = await m.detect(video, 12, 0.5); } catch { preds = []; }
      if (!alive) return;
      const w = video.clientWidth, h = video.clientHeight, dpr = window.devicePixelRatio || 1;
      overlay.width = Math.round(w * dpr); overlay.height = Math.round(h * dpr);
      overlay.style.width = w + "px"; overlay.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); clear();
      const { k, ox, oy } = fit(video, w, h);
      const counts = {};
      ctx.font = "600 13px system-ui, sans-serif"; ctx.lineWidth = 2;
      for (const p of preds) {
        const name = label(p.class);
        if (!name) continue;
        counts[name] = (counts[name] || 0) + 1;
        const [bx, by, bw, bh] = p.bbox;
        const x = ox + bx * k, y = oy + by * k;
        const color = p.class === "person" ? "#3b82f6" : "#f5a524";
        ctx.strokeStyle = color; ctx.strokeRect(x, y, bw * k, bh * k);
        const t = `${name} ${Math.round(p.score * 100)}%`, tw = ctx.measureText(t).width + 8;
        ctx.fillStyle = color; ctx.fillRect(x, Math.max(0, y - 18), tw, 18);
        ctx.fillStyle = "#fff"; ctx.fillText(t, x + 4, Math.max(13, y - 5));
      }
      onUpdate({ state: "running", counts });
    }
    timer = setTimeout(() => tick(m), 400);
  };
  model().then(m => { if (alive) tick(m); }).catch(() => { if (alive) onUpdate({ state: "error" }); });
  return () => { alive = false; clearTimeout(timer); clear(); };
}
