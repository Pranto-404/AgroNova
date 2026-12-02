// Camera pan/tilt buttons on the live video.
// The camera laptop runs agronova-bridge (tools/camera-bridge), which answers
// /ptz/status and /ptz/move next to the video. Whenever a camera is shown the
// arrow pad appears. If pan/tilt is not ready yet, the pad is dimmed, says why
// in a line on the video, and keeps checking until the bridge says it is ready.
import "./ptz.css";
import { tr } from "./i18n.js";

const view = document.getElementById("camera-view");
const REPEAT_MS = 550;   // holding a button keeps the camera turning
const RETRY_MS = 15000;  // re-check a bridge that is not ready yet
const STATUS_WAIT = 20000; // first ONVIF login can take a few seconds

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
  const msg = document.createElement("p");
  msg.className = "ptz-msg";
  msg.hidden = true;
  msg.setAttribute("role", "status");
  view.append(pad, msg);

  let origin = "";
  let ready = false;
  let checkId = 0;
  let retry = 0;
  let timer = 0;
  let busy = false;
  let msgTimer = 0;

  function say(text, sticky = false) {
    clearTimeout(msgTimer);
    msg.textContent = text;
    msg.hidden = !text;
    if (text && !sticky) msgTimer = setTimeout(() => { msg.hidden = true; }, 9000);
  }

  function setState(state, why = "") {
    ready = state === "ready";
    pad.hidden = state === "none";
    pad.classList.toggle("ptz-off", !ready);
    note.textContent = ready ? "CAM" : state === "checking" ? "..." : "OFF";
    pad.title = ready ? tr("Hold an arrow to turn the camera", "ক্যামেরা ঘোরাতে তীর চেপে ধরে রাখুন") : why;
    if (ready) say("");
    else if (why) say(why, true);
  }

  function reset() {
    checkId++;
    clearTimeout(retry);
    release();
    origin = "";
    setState("none");
    say("");
  }

  async function check(src) {
    const id = ++checkId;
    clearTimeout(retry);
    try { origin = new URL(src, location.href).origin; } catch { reset(); return; }
    if (location.protocol === "https:" && origin.startsWith("http:")) {
      setState("off", tr("Camera turning works only with the https camera link from start-camera.bat.",
        "ক্যামেরা ঘোরানো শুধু start-camera.bat এর https লিংক দিয়ে কাজ করে।"));
      return;
    }
    if (!ready) setState("checking");
    let status = null;
    try {
      const response = await fetch(`${origin}/ptz/status`, { cache: "no-store", signal: AbortSignal.timeout(STATUS_WAIT) });
      status = response.ok ? await response.json() : null;
    } catch { /* bridge not reachable */ }
    if (id !== checkId) return;
    if (status && status.ptz) {
      setState("ready");
      return;
    }
    const why = status
      ? tr(`Camera turning is off: ${status.msg || "the camera did not answer"}. Retrying...`,
        `ক্যামেরা ঘোরানো বন্ধ: ${status.msg || "ক্যামেরা উত্তর দেয়নি"}। আবার চেষ্টা হচ্ছে...`)
      : tr("Camera turning needs the AgroNova bridge. Start the camera with start-camera.bat (new zip). Retrying...",
        "ক্যামেরা ঘোরাতে AgroNova bridge লাগবে। নতুন zip থেকে start-camera.bat চালান। আবার চেষ্টা হচ্ছে...");
    setState("off", why);
    retry = setTimeout(() => check(src), RETRY_MS);
  }

  async function move(dir) {
    if (!ready) {
      say(pad.title || tr("Camera turning is not ready yet.", "ক্যামেরা ঘোরানো এখনো প্রস্তুত নয়।"));
      return;
    }
    if (busy) return;
    busy = true;
    try {
      const response = await fetch(`${origin}/ptz/move?dir=${dir}`, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000) });
      const result = await response.json();
      note.textContent = result.ok ? "CAM" : "ERR";
      if (!result.ok) say(tr(`Camera did not turn: ${result.msg || "no answer"}`, `ক্যামেরা ঘোরেনি: ${result.msg || "উত্তর নেই"}`));
    } catch {
      note.textContent = "ERR";
      say(tr("The camera laptop did not answer.", "ক্যামেরার ল্যাপটপ উত্তর দেয়নি।"));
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
      if (ready) timer = setInterval(() => move(button.dataset.ptz), REPEAT_MS);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(type, release);
    button.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); move(button.dataset.ptz); }
    });
  }

  // dashboard.js swaps the <iframe>/<img> whenever a camera address is shown.
  let shown = "";
  const watch = () => {
    const stream = view.querySelector("iframe, img");
    if (!stream) { shown = ""; reset(); return; }
    if (stream.src === shown) return;
    shown = stream.src;
    ready = false;
    check(stream.src);
  };
  new MutationObserver(watch).observe(view, { childList: true });
  watch();
}
