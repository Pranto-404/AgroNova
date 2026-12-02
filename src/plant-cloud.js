// Plant Doctor cloud check: talks to /api/plant (Vercel), which holds the
// Pl@ntNet and Gemini keys. Nothing secret lives in the browser.

import { tr } from "./i18n.js";

let statusP = null;
export function cloudStatus() {
  if (!statusP) {
    statusP = fetch("/api/plant", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : { plantnet: false, gemini: false }))
      .catch(() => ({ plantnet: false, gemini: false }));
  }
  return statusP;
}

export function cloudName(st) {
  const a = [];
  if (st.plantnet) a.push("Pl@ntNet");
  if (st.gemini) a.push("Gemini");
  return a.join(" + ");
}

export async function cloudCheck(canvas, crop, lang = "en") {
  const image = canvas.toDataURL("image/jpeg", 0.88).split(",")[1];
  const r = await fetch("/api/plant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image, crop, lang }),
  });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

const $ = id => document.getElementById(id);

function li(ul, text, sub) {
  const l = document.createElement("li");
  l.textContent = text;
  if (sub) { const s = document.createElement("small"); s.textContent = sub; l.appendChild(s); }
  ul.appendChild(l);
}

// Draw the photo with diseased spots (red) and people (blue) from Gemini.
export function drawAnnotated(canvas, src, report) {
  canvas.width = src.width; canvas.height = src.height;
  const x = canvas.getContext("2d");
  x.drawImage(src, 0, 0);
  if (!report) return;
  const W = canvas.width, H = canvas.height, lw = Math.max(2, Math.round(W / 250));
  const fs = Math.max(12, Math.round(W / 40));
  x.font = `600 ${fs}px system-ui, sans-serif`;
  const draw = (b, color, label) => {
    const [y0, x0, y1, x1] = b;
    const px = x0 / 1000 * W, py = y0 / 1000 * H, pw = (x1 - x0) / 1000 * W, ph = (y1 - y0) / 1000 * H;
    x.lineWidth = lw; x.strokeStyle = color; x.strokeRect(px, py, pw, ph);
    if (label) {
      const tw = x.measureText(label).width + 10, ty = py > fs + 6 ? py - fs - 6 : py;
      x.fillStyle = color; x.fillRect(px, ty, tw, fs + 6);
      x.fillStyle = "#fff"; x.fillText(label, px + 5, ty + fs);
    }
  };
  for (const s of report.spots || []) draw(s.box, "#e5484d", s.label);
  for (const p of report.people || []) draw(p.box, "#3b82f6", tr("Person", "মানুষ"));
}

// Fill the "Cloud check" block in the result card.
export function renderCloud(res, src) {
  const box = $("cloud");
  const sp = res.species, dz = res.diseases, g = res.report;
  const spUl = $("csp"); spUl.textContent = "";
  if (sp && sp.found && sp.results.length) {
    for (const s of sp.results) li(spUl, `${s.name}${s.common[0] ? " (" + s.common[0] + ")" : ""}`, `${s.score}% ${tr("match", "মিল")}${s.family ? " · " + s.family : ""}`);
  } else if (sp) {
    li(spUl, tr("No plant recognised in the photo", "ছবিতে কোনো গাছ চেনা যায়নি"));
  }
  $("csp-w").classList.toggle("hide", !sp);
  const dzUl = $("cdz"); dzUl.textContent = "";
  for (const d of (dz && dz.results) || []) li(dzUl, d.name, `${d.score}% ${tr("match", "মিল")}`);
  $("cdz-w").classList.toggle("hide", !(dz && dz.results && dz.results.length));
  const n = g && g.people ? g.people.length : 0;
  $("cppl").textContent = n ? tr(`${n} ${n === 1 ? "person" : "people"} in the photo.`, `ছবিতে ${n} জন মানুষ দেখা যাচ্ছে।`) : "";
  const ann = $("cann");
  drawAnnotated(ann, src, g);
  ann.classList.toggle("hide", !g);
  const spots = g && g.spots ? g.spots.length : 0;
  $("cann-n").textContent = g
    ? (spots ? tr(`Red: affected areas (${spots})`, `লাল দাগ: আক্রান্ত জায়গা (${spots} টি)`) : tr("No affected areas marked", "আক্রান্ত জায়গা পাওয়া যায়নি")) + (n ? tr(" · Blue: people", " · নীল: মানুষ") : "")
    : "";
  const used = [sp || dz ? "Pl@ntNet" : "", g ? "Gemini" : ""].filter(Boolean).join(" + ");
  const left = sp && sp.remaining != null ? tr(` · Pl@ntNet checks left today: ${sp.remaining}`, ` · আজ Pl@ntNet এ আর ${sp.remaining} টি চেক বাকি`) : "";
  $("csrc").textContent = used ? tr(`Checked in the cloud: ${used}${left}`, `ক্লাউডে যাচাই: ${used}${left}`) : "";
  box.classList.toggle("hide", !(sp || dz || g));
}
