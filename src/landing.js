import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource-variable/inter/wght.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./style.css";
import "./pages.css";
import "./theme.css";
import "./landing.css";

const labels = {
  drive: "AgroNova rover",
  soil: "Soil probe",
  seed: "Drill & seed hopper",
  water: "Pump & nozzle",
  vision: "Pan-tilt camera",
  arm: "Robotic arm",
  log: "ESP32 controller",
};

const stage = document.getElementById("hero-model");
const pin = document.getElementById("stage-pin");
const pinLabel = document.getElementById("stage-pin-label");
const hud = document.getElementById("stage-hud-text");
const steps = document.getElementById("stage-steps");
const chapters = [...document.querySelectorAll("[data-chapter]")];
let rover = null;
let active = "drive";
let pinTimer = 0;

// Small progress ticks on the 3D stage, one per module chapter.
for (const chapter of chapters.slice(1)) {
  const tick = document.createElement("li");
  tick.dataset.tick = chapter.dataset.chapter;
  steps.append(tick);
}

function activate(name) {
  if (name === active) return;
  active = name;
  for (const chapter of chapters) chapter.classList.toggle("is-active", chapter.dataset.chapter === name);
  for (const tick of steps.children) tick.classList.toggle("is-active", tick.dataset.tick === name);
  pinLabel.textContent = labels[name];
  hud.textContent = name === "drive" ? "AGRONOVA · LIVE 3D" : `MODULE · ${labels[name].toUpperCase()}`;
  rover?.setMode(name);
  // Show the part label once the camera has settled on it.
  clearTimeout(pinTimer);
  pin.hidden = true;
  if (name !== "drive" && rover) pinTimer = setTimeout(() => { pin.hidden = false; }, 1000);
}
chapters[0].classList.add("is-active");

// The chapter nearest the middle of the screen drives the 3D camera.
const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting) activate(entry.target.dataset.chapter);
  }
}, {
  // On phones the 3D stage covers the top of the screen, so read the middle of the area below it.
  rootMargin: matchMedia("(max-width: 900px)").matches ? "-74% 0px -20% 0px" : "-45% 0px -45% 0px",
});
chapters.forEach(chapter => observer.observe(chapter));

function project(id, x, y) {
  if (id !== active || id === "drive") return;
  pin.style.left = `${x * 100}%`;
  pin.style.top = `${y * 100}%`;
  pin.classList.toggle("pin-left", x > 0.7);
}

async function loadRover() {
  try {
    const { initRover } = await import("./rover.js");
    rover = initRover(stage, { showcase: true, onProject: project });
  } catch (error) {
    console.info("AgroNova 3D preview unavailable", error.message);
  }
  if (!rover) return;
  stage.classList.add("is-ready");
  if (active !== "drive") rover.setMode(active);
}

loadRover();

// Keep the sticky 3D stage tucked right under the header, whatever its height.
const header = document.querySelector(".site-header");
new ResizeObserver(() => {
  document.body.style.setProperty("--header-h", `${header.offsetHeight}px`);
}).observe(header);
