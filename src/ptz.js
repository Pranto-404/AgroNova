// Camera pan/tilt buttons on the live video.
// The camera laptop runs agronova-bridge (tools/camera-bridge), which answers
// /ptz/status and /ptz/move next to the video. If the stream comes from that
// bridge and the camera can pan/tilt, arrow buttons appear on the video.
import "./ptz.css";

const view = document.getElementById("camera-view");
const REPEAT_MS = 550;   // holding a button keeps the camera turning

if (view) {
  const pad = document.createElement("div");
  pad.className = "ptz";
  pad.hidden = true;
  pad.setAttribute("role", "group");
  pad.setAttribute("aria-label", "Turn the camera");
  const arrows = { up: "▲", left: "◀", right: "▶", down: "▼" };
  for (const [dir, glyph] of Object.entries(arrows)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.ptz = dir;
    button.textContent = glyph;
    button.setAttribute("aria-label", `Turn camera ${dir}`);
    pad.append(button);
  }
  const note = document.createElement("span");
  note.className = "ptz-note";
  note.textContent = "CAM";
  pad.append(note);
  view.append(pad);

  let base = "";
  let checkId = 0;
  let timer = 0;
  let busy = false;

  async function check(src) {
    const id = ++checkId;
    pad.hidden = true;
    base = "";
    let origin;
    try { origin = new URL(src, location.href).origin; } catch { return; }
    if (location.protocol === "https:" && origin.startsWith("http:")) return;
    try {
      const response = await fetch(`${origin}/ptz/status`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
      const status = await response.json();
      if (id !== checkId) return;
      base = origin;
      pad.hidden = !status.ptz;
      pad.title = status.ptz ? "Hold an arrow to turn the camera" : "";
    } catch {
      // Plain go2rtc or another stream: no pan/tilt.
    }
  }

  async function move(dir) {
    if (!base || busy) return;
    busy = true;
    try {
      const response = await fetch(`${base}/ptz/move?dir=${dir}`, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000) });
      const result = await response.json();
      note.textContent = result.ok ? "CAM" : "ERR";
      pad.title = result.ok ? "Hold an arrow to turn the camera" : result.msg || "Camera did not move";
    } catch {
      note.textContent = "ERR";
      pad.title = "Camera bridge did not answer";
    } finally {
      busy = false;
    }
  }

  function release() {
    clearInterval(timer);
    timer = 0;
  }
  for (const button of pad.querySelectorAll("[data-ptz]")) {
    button.addEventListener("pointerdown", event => {
      event.preventDefault();
      button.setPointerCapture?.(event.pointerId);
      release();
      move(button.dataset.ptz);
      timer = setInterval(() => move(button.dataset.ptz), REPEAT_MS);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(type, release);
    button.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); move(button.dataset.ptz); }
    });
  }

  // dashboard.js swaps the <iframe>/<img> whenever a camera address is shown.
  const watch = () => {
    const stream = view.querySelector("iframe, img");
    if (stream) check(stream.src);
    else { checkId++; pad.hidden = true; base = ""; release(); }
  };
  new MutationObserver(watch).observe(view, { childList: true });
  watch();
}
