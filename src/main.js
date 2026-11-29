import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource-variable/inter/wght.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./style.css";

const modules = {
  drive: "The four-wheel metal chassis carries the electronics, camera and tool mounts.",
  soil: "The sensing design includes soil moisture and NPK, plus air temperature and humidity.",
  seed: "The documented seeding design pairs a drilling attachment with a metered seed dispenser.",
  water: "The irrigation design uses a tank, pump and nozzle to apply water according to soil conditions.",
  vision: "The mounted camera supports observation. Automated weed and disease detection require validation.",
};

const steps = [
  {
    title: "Pick the next working area",
    body: "The operator identifies a row and positions the rover for a sample pass. A GPS-mapped route and autonomous navigation are planned additions.",
    input: "Operator-selected row",
    output: "Working location",
  },
  {
    title: "Sample soil and air conditions",
    body: "The documented sensor suite reads soil moisture and NPK alongside temperature and humidity. The controller checks the readings before using them to guide the next operation.",
    input: "Soil and ambient readings",
    output: "Conditions at the sample point",
  },
  {
    title: "Open the soil and place seed",
    body: "In the seeding design, the rover pauses at a planting point. A drill opens a hole, the dispenser releases a measured seed dose, and the tool retracts before the rover moves.",
    input: "Planting point and settings",
    output: "Seed placement event",
  },
  {
    title: "Water when the plot needs it",
    body: "The irrigation design compares a valid moisture reading with a crop-specific threshold. If the plot is dry enough, the pump feeds the nozzle. An invalid reading calls for a recheck.",
    input: "Valid moisture reading",
    output: "Water applied or skipped",
  },
  {
    title: "Capture and review the pass",
    body: "The mounted camera can support visual observation. The proposed dashboard brings field readings, task events and images together for operator review. Vision-based alerts are a future validation step.",
    input: "Images, readings and task events",
    output: "A field record for review",
  },
];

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
let activeModule = "drive";
let rover = null;
let returnFocus;

function chooseModule(selection) {
  activeModule = selection;
  for (const button of moduleOptions) {
    button.setAttribute("aria-pressed", String(button.dataset.module === selection));
  }
  moduleNote.textContent = modules[selection];
  rover?.setMode(selection);
}

for (const button of moduleOptions) {
  button.addEventListener("click", () => chooseModule(button.dataset.module));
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
    rover = initRover(modelElement);
  } catch (error) {
    console.info("AgroNova 3D preview unavailable", error.message);
  }
  if (!rover) {
    instructions.textContent = "Prototype photo · WebGL unavailable";
    return;
  }
  modelElement.classList.add("is-ready");
  for (const button of viewButtons) button.disabled = false;
  rover.setMode(activeModule);
}

const stepButtons = [...document.querySelectorAll("[data-step]")];
const panel = document.getElementById("workflow-panel");
const points = [...document.querySelectorAll(".plot-point")];
const flowFields = {
  title: document.getElementById("flow-title"),
  body: document.getElementById("flow-body"),
  input: document.getElementById("flow-input"),
  output: document.getElementById("flow-output"),
};
const flowCount = document.getElementById("flow-count");

function selectStep(index, focus = false) {
  for (const [position, button] of stepButtons.entries()) {
    const selected = position === index;
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
    points[position].classList.toggle("is-current", selected);
  }
  const step = steps[index];
  for (const [field, node] of Object.entries(flowFields)) node.textContent = step[field];
  panel.setAttribute("aria-labelledby", stepButtons[index].id);
  flowCount.textContent = `0${index + 1} / 0${steps.length}`;
  if (focus) stepButtons[index].focus();
}
for (const [index, button] of stepButtons.entries()) {
  button.addEventListener("click", () => selectStep(index));
  button.addEventListener("keydown", (event) => {
    const selected = {
      ArrowDown: (index + 1) % steps.length,
      ArrowUp: (index + steps.length - 1) % steps.length,
      Home: 0,
      End: steps.length - 1,
    }[event.key];
    if (selected === undefined) return;
    event.preventDefault();
    selectStep(selected, true);
  });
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
