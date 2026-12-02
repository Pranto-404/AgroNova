import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource-variable/inter/wght.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./site-controls.js";
import "./style.css";
import "./lab.css";
import "./engineering.css";
import "./lab.js";
import "./engineering.js";
import "./theme.css";
import "./motion.js";

const modules = {
  drive: "The four-wheel metal chassis carries the electronics, camera and tool mounts.",
  soil: "The sensing design includes soil moisture and NPK, plus air temperature and humidity.",
  seed: "The documented seeding design pairs a drilling attachment with a metered seed dispenser.",
  water: "The irrigation design uses a tank, pump and nozzle to apply water according to soil conditions.",
  vision: "The mounted camera supports observation. Automated weed and disease detection require validation.",
  arm: "The articulated arm carries the ribbed front attachment shown in the prototype photo.",
  log: "The concept labels an ESP32 controller and links field readings to a dashboard.",
};

const photos = [
  {
    src: "/media/rover-prototype.webp",
    title: "Chassis, camera & arm",
    description: "The physical, wheeled prototype with its metal frame, elevated camera and green articulated tool arm.",
  },
  {
    src: "/media/tool-assembly.webp",
    title: "Belt-driven tool assembly",
    description: "A close-up of the physical tooling, including the slide guides, a belt and pulley, and fabricated components.",
  },
  {
    src: "/media/concept-board.webp",
    title: "System concept illustration",
    description: "The project concept combines a control unit, sensors, drilling and seeding, a spray system, a camera and a remote interface.",
  },
];

const modelElement = document.getElementById("rover-model");
const moduleOptions = [...document.querySelectorAll("[data-module]")];
const viewButtons = [...document.querySelectorAll("[data-view-control]")];
const instructions = document.getElementById("model-instructions");
const moduleNote = document.getElementById("module-note");
const pinsHost = document.getElementById("model-pins");
const pinsToggle = document.getElementById("pin-toggle");
const fixedPins = new Set(["drive", "vision", "arm"]);
const pins = new Map();
let activeModule = "drive";
let rover = null;
let returnFocus;

function chooseModule(selection) {
  activeModule = selection;
  for (const button of moduleOptions) {
    button.setAttribute("aria-pressed", String(button.dataset.module === selection));
  }
  moduleNote.textContent = modules[selection];
  document.getElementById("hero-lab-link").dataset.labLink = selection;
  for (const [name, pin] of pins) {
    pin.classList.toggle("pin-selected", name === selection);
    pin.setAttribute("aria-pressed", String(name === selection));
  }
  rover?.setMode(selection);
}

for (const button of moduleOptions) {
  const { module: name } = button.dataset;
  const pin = document.createElement("button");
  pin.type = "button";
  pin.className = "plot-pin";
  pin.hidden = true;
  pin.setAttribute("aria-pressed", String(name === activeModule));
  const dot = document.createElement("span");
  const label = document.createElement("b");
  label.textContent = button.textContent;
  pin.append(dot, label);
  pin.addEventListener("click", () => chooseModule(name));
  pinsHost.append(pin);
  pins.set(name, pin);
  button.addEventListener("click", () => chooseModule(name));
}
pinsToggle.addEventListener("click", () => {
  pinsHost.hidden = !pinsHost.hidden;
  pinsToggle.setAttribute("aria-pressed", String(!pinsHost.hidden));
});

function projectPin(id, x, y) {
  const pin = pins.get(id);
  const visible = fixedPins.has(id) || id === activeModule;
  pin.hidden = !visible || x < 0.06 || x > 0.94 || y < 0.09 || y > 0.87;
  pin.style.left = `${x * 100}%`;
  pin.style.top = `${y * 100}%`;
  pin.classList.toggle("pin-left", x > 0.73);
}
for (const button of viewButtons) {
  button.disabled = true;
  button.addEventListener("click", () => {
    const action = button.dataset.viewControl;
    if (action === "reset") rover?.reset();
    else rover?.adjustView?.(action);
  });
}

async function loadRover() {
  try {
    const { initRover } = await import("./rover.js");
    rover = initRover(modelElement, { showcase: true, onProject: projectPin });
  } catch (error) {
    console.info("AgroNova 3D preview unavailable", error.message);
  }
  if (!rover) {
    instructions.textContent = "Prototype photo · WebGL unavailable";
    return;
  }
  modelElement.classList.add("is-ready");
  pinsHost.hidden = false;
  pinsToggle.disabled = false;
  for (const button of viewButtons) button.disabled = false;
  if (activeModule !== "drive") rover.setMode(activeModule);
}

const dialog = document.getElementById("photo-dialog");
const photoTitle = document.getElementById("photo-title");
const photoDescription = document.getElementById("photo-description");
const photoLarge = document.getElementById("photo-large");
for (const button of document.querySelectorAll("[data-photo]")) {
  button.addEventListener("click", () => {
    const photo = photos[Number(button.dataset.photo)];
    returnFocus = button;
    photoTitle.textContent = photo.title;
    photoDescription.textContent = photo.description;
    photoLarge.src = photo.src;
    photoLarge.alt = button.querySelector("img").alt;
    dialog.showModal();
  });
}
dialog.querySelector("[data-close-photo]").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target !== dialog) return;
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
});
dialog.addEventListener("close", () => returnFocus?.focus());

loadRover();
