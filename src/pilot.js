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
  full.textContent = "⛶";
  full.title = "Full screen camera";
  full.setAttribute("aria-label", "Full screen camera");
  full.addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else view.requestFullscreen?.().catch(() => {});
  });
  tools.append(hide, full);
  card.querySelector("header")?.insertBefore(tools, card.querySelector("#cam-tag"));

  // Once a stream is showing, phones can tuck the address form away.
  new MutationObserver(() => {
    card.classList.toggle("has-stream", Boolean(view.querySelector("img, iframe, video")));
  }).observe(view, { childList: true });
}

if (header) {
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--pilot-top", `${header.offsetHeight}px`);
  }).observe(header);
}
