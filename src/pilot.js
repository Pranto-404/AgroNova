import { captureFrame } from "./live-video.js";
import { icon } from "./icons.js";

// Mission Control helpers for phones: hide or enlarge the camera, and keep the
// pinned camera right under the header whatever its height.
const card = document.querySelector(".camera-card");
const view = document.getElementById("camera-view");
const header = document.querySelector(".site-header");

if (card && view) {
  const tools = document.createElement("div");
  tools.className = "cam-tools";
  const hide = document.createElement("button");
  hide.type = "button";
  hide.textContent = "Hide";
  hide.setAttribute("aria-pressed", "false");
  hide.addEventListener("click", () => {
    const collapsed = card.classList.toggle("is-collapsed");
    hide.textContent = collapsed ? "Show" : "Hide";
    hide.setAttribute("aria-pressed", String(collapsed));
  });
  const full = document.createElement("button");
  full.type = "button";
  full.innerHTML = icon("expand");
  full.title = "Full screen camera";
  full.setAttribute("aria-label", "Full screen camera");
  full.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else view.requestFullscreen?.().catch(() => {});
  });
  // Live capture from the camera bridge: a frame from its video stream (no ffmpeg needed).
  const shot = document.createElement("button");
  shot.type = "button";
  shot.innerHTML = icon("camera");
  shot.title = "Save a photo from the live camera";
  shot.setAttribute("aria-label", "Save a photo from the live camera");
  shot.hidden = true;
  shot.addEventListener("click", async () => {
    const base = liveBase();
    if (!base) return;
    try {
      shot.innerHTML = icon("loader");
      shot.classList.add("is-busy");
      const canvas = await captureFrame(base);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error("empty");
      shot.innerHTML = icon("camera");
      shot.classList.remove("is-busy");
      const link = Object.assign(document.createElement("a"), {
        href: URL.createObjectURL(blob),
        download: `agronova-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.jpg`,
      });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    } catch {
      shot.classList.remove("is-busy");
      shot.innerHTML = icon("alert");
      setTimeout(() => { shot.innerHTML = icon("camera"); }, 2000);
    }
  });
  const leaf = document.createElement("a");
  leaf.className = "cam-leaf";
  leaf.innerHTML = `${icon("leaf")}<span>Plant Doctor</span>`;
  leaf.title = "Check a leaf from this camera";
  leaf.hidden = true;
  tools.append(shot, leaf, hide, full);
  card.querySelector("header")?.insertBefore(tools, card.querySelector("#cam-tag"));

  // Once a stream is showing, phones can tuck the address form away.
  function liveBase() {
    const stream = view.querySelector("iframe, img");
    if (!stream) return "";
    try {
      const origin = new URL(stream.src, location.href).origin;
      return location.protocol === "https:" && origin.startsWith("http:") ? "" : origin;
    } catch { return ""; }
  }
  new MutationObserver(() => {
    const base = liveBase();
    card.classList.toggle("has-stream", Boolean(view.querySelector("img, iframe, video")));
    shot.hidden = leaf.hidden = !base;
    if (base) {
      leaf.href = `/plant-doctor.html?cam=${encodeURIComponent(base)}`;
      try { localStorage.setItem("agronova.cameraLive", JSON.stringify(base)); } catch { /* private mode */ }
    }
  }).observe(view, { childList: true });
}

if (header) {
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--pilot-top", `${header.offsetHeight}px`);
  }).observe(header);
}
