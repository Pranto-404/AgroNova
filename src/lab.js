import { defaultSettings, getTrial, operations, systems } from "./operations.js";
import { sourceLabels, specifications } from "./engineering-data.js";

const element = id => document.getElementById(id);
const marker = element("lab-marker");
const model = element("lab-model");
const tabs = element("lab-tabs");
const keyframes = element("lab-keyframes");
const operationPanel = element("lab-panel");
const scrub = element("lab-scrub");
const playButton = element("lab-play");
const threshold = element("lab-threshold");
const duration = 6400;
const partNames = {
  drive: "Drive chassis",
  soil: "Soil probe",
  seed: "Auger & slide",
  water: "Nozzle",
  vision: "Camera head",
  arm: "Tool attachment",
  log: "Control unit",
};
const eventLog = [];
const settings = { ...defaultSettings };
const cameraButtons = [...document.querySelectorAll("[data-lab-view]")];
let operation = operations[0];
let trial = getTrial(operation.id, settings);
let field;
let position = 0;
let stageIndex = -1;
let running = false;
let frameId = 0;
let startTime = 0;

function createTabs(container, entries, ids, panel, choose) {
  const buttons = entries.map(({ name }, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.id = ids(index);
    button.role = "tab";
    button.setAttribute("aria-controls", panel.id);
    const label = document.createElement("span");
    label.textContent = name;
    button.append(label);
    if (entries[index].verb) {
      const action = document.createElement("small");
      action.textContent = entries[index].verb;
      button.append(action);
    }
    button.addEventListener("click", () => choose(index));
    button.addEventListener("keydown", event => {
      const horizontal = container.getAttribute("aria-orientation") !== "vertical";
      const move = horizontal ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
      const next = {
        [move[0]]: (index - 1 + entries.length) % entries.length,
        [move[1]]: (index + 1) % entries.length,
        Home: 0,
        End: entries.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      choose(next);
      buttons[next].focus();
    });
    return button;
  });
  container.replaceChildren(...buttons);
  return {
    select(index) {
      buttons.forEach((button, current) => {
        button.setAttribute("aria-selected", String(current === index));
        button.tabIndex = current === index ? 0 : -1;
      });
      panel.setAttribute("aria-labelledby", buttons[index].id);
    },
    focus(index) { buttons[index].focus(); },
  };
}

function controlOptions() {
  const choices = element("lab-choices");
  const { control, id } = operation;
  element("lab-controls").hidden = !control;
  element("lab-threshold-control").hidden = id !== "water";
  if (!control) return;
  element("lab-control-label").textContent = control.label;
  choices.replaceChildren(...control.choices.map(([value, title]) => {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "trial-condition";
    radio.value = value;
    radio.checked = settings[id] === value;
    const text = document.createElement("span");
    text.textContent = title;
    label.append(radio, text);
    radio.addEventListener("change", () => {
      settings[id] = value;
      resetTrial();
    });
    return label;
  }));
}

function updateTransport() {
  playButton.dataset.playing = String(running);
  element("lab-play-text").textContent = running ? "Pause trial" : position === 4 ? "Run again" : position > 0 ? "Resume trial" : "Run trial";
}

function showCheckpoint(index) {
  const [name, title, description] = operation.checkpoints[index];
  element("lab-stage").textContent = name;
  element("lab-step-count").textContent = `0${index + 1} / 04`;
  element("lab-checkpoint-title").textContent = title;
  element("lab-checkpoint-description").textContent = description;
  for (const [buttonIndex, button] of [...keyframes.children].entries()) {
    if (buttonIndex === index) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  }
  stageIndex = index;
}

function showResult() {
  const result = element("lab-result");
  const outcomeVisible = position >= 3;
  const text = outcomeVisible ? trial.result
    : position >= 2 ? "Showing the selected action"
    : position > 0 ? "Checking trial conditions"
    : "Ready to run";
  if (result.textContent !== text) result.textContent = text;
  result.dataset.tone = outcomeVisible ? trial.tone : "idle";
}

function showPosition(time) {
  position = time;
  const index = Math.min(Math.floor(time), 3);
  const seconds = time / 4 * duration / 1000;
  scrub.value = String(Math.round(time * 100));
  scrub.style.setProperty("--progress", `${time * 25}%`);
  const clock = `${seconds.toFixed(1)} / 6.4s`;
  if (element("lab-clock").textContent !== clock) element("lab-clock").textContent = clock;
  if (index !== stageIndex) showCheckpoint(index);
  showResult();
  field?.setTrial(position, trial);
}

function stop() {
  running = false;
  cancelAnimationFrame(frameId);
  updateTransport();
}

function resetTrial() {
  stop();
  trial = getTrial(operation.id, settings, eventLog.length);
  element("lab-trace").textContent = trial.trace;
  showPosition(0);
  updateTransport();
}

function jumpTo(time) {
  stop();
  showPosition(time);
  updateTransport();
}

function updateLog() {
  const count = eventLog.length;
  element("session-count").textContent = `${count} ${count === 1 ? "event" : "events"}`;
  element("session-download").disabled = count === 0;
  element("session-clear").disabled = count === 0;
  const rows = element("session-rows");
  rows.replaceChildren();
  if (!count) {
    const empty = rows.insertRow().insertCell();
    empty.colSpan = 3;
    empty.textContent = "Run a trial to add a record.";
    return;
  }
  for (const record of [...eventLog].reverse()) {
    const row = rows.insertRow();
    row.dataset.tone = record.tone;
    for (const field of ["operation", "input", "result"]) row.insertCell().textContent = record[field];
  }
}

function tick(now) {
  showPosition(Math.min((now - startTime) / duration * 4, 4));
  if (position < 4) {
    frameId = requestAnimationFrame(tick);
    return;
  }
  stop();
  if (operation.id === "log") {
    element("session").open = true;
    return;
  }
  eventLog.push({ operation: operation.name, input: trial.input, result: trial.result, tone: trial.tone });
  updateLog();
}

function runTrial() {
  if (running) {
    stop();
    return;
  }
  if (position === 4) resetTrial();
  startTime = performance.now() - (position / 4 * duration);
  running = true;
  updateTransport();
  frameId = requestAnimationFrame(tick);
}

function selectOperation(index) {
  operation = operations[index];
  operationTabs.select(index);
  element("lab-mode").textContent = operation.name;
  element("lab-evidence").textContent = operation.evidence;
  element("lab-title").textContent = operation.title;
  element("lab-detail").textContent = operation.detail;
  element("lab-input").textContent = operation.input;
  element("lab-output").textContent = operation.output;
  element("lab-hardware").textContent = operation.hardware;
  marker.hidden = true;
  marker.querySelector("b").textContent = partNames[operation.id];
  marker.setAttribute("aria-label", `Show action for ${partNames[operation.id]}`);
  keyframes.replaceChildren(...operation.checkpoints.map(([name], step) => {
    const button = document.createElement("button");
    button.type = "button";
    const number = document.createElement("span");
    number.textContent = `0${step + 1}`;
    button.append(number, ` ${name}`);
    button.addEventListener("click", () => jumpTo([0, 1.74, 2.62, 3.74][step]));
    return button;
  }));
  controlOptions();
  stageIndex = -1;
  field?.setMode(operation.id);
  resetTrial();
  if (operation.id === "log") element("session").open = true;
}

const operationTabs = createTabs(tabs, operations, index => `operation-${operations[index].id}`, operationPanel, selectOperation);
const systemPanel = element("systems-detail");
const systemTabs = createTabs(element("systems-nav"), systems, index => `system-${index}`, systemPanel, selectSystem);

function selectSystem(index) {
  const system = systems[index];
  systemTabs.select(index);
  element("system-type").textContent = system.type;
  element("system-title").textContent = system.name;
  element("system-description").textContent = system.detail;
  element("system-components").textContent = system.components;
  element("system-signal").textContent = system.flow;
  element("system-verify").textContent = system.verify;
  element("system-lab-link").dataset.labLink = system.operation;
  element("system-measure-link").dataset.measureLink = system.operation;
  element("system-spec-list").replaceChildren(...specifications[system.operation].map(([part, value, source, note]) => {
    const item = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = part;
    const reading = document.createElement("span");
    reading.className = "spec-value";
    reading.textContent = value;
    const status = document.createElement("span");
    status.className = "spec-source";
    status.dataset.source = source;
    status.textContent = sourceLabels[source];
    const explanation = document.createElement("p");
    explanation.textContent = note;
    item.append(name, reading, status, explanation);
    return item;
  }));
}

function updateMarker(id, x, y) {
  if (id !== operation.id) return;
  marker.hidden = x < 0.09 || x > 0.9 || y < 0.105 || y > 0.85;
  marker.style.left = `${x * 100}%`;
  marker.style.top = `${y * 100}%`;
  marker.classList.toggle("pin-left", x > 0.70);
}

async function loadField() {
  try {
    const { initRover } = await import("./rover.js");
    field = initRover(model, { field: true, onProject: updateMarker });
  } catch (error) {
    console.info("AgroNova field preview unavailable", error.message);
  }
  if (!field) {
    element("lab-instructions").textContent = "3D unavailable · Trial controls still work";
    return;
  }
  model.classList.add("is-ready");
  field.setMode(operation.id);
  field.setTrial(position, trial);
  for (const button of cameraButtons) button.disabled = false;
}

const fieldObserver = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) return;
  fieldObserver.disconnect();
  loadField();
}, { rootMargin: "300px 0px" });
fieldObserver.observe(model);

for (const button of cameraButtons) {
  button.disabled = true;
  button.addEventListener("click", () => {
    const action = button.dataset.labView;
    if (action === "reset") field?.reset();
    else field?.adjustView(action);
  });
}

for (const button of document.querySelectorAll("[data-system-jump]")) {
  button.addEventListener("click", () => {
    const index = Number(button.dataset.systemJump);
    selectSystem(index);
    systemTabs.focus(index);
  });
}
document.addEventListener("click", event => {
  const link = event.target.closest("[data-lab-link]");
  if (!link) return;
  const index = operations.findIndex(item => item.id === link.dataset.labLink);
  if (index !== -1) selectOperation(index);
});

marker.addEventListener("click", () => jumpTo(operation.id === "seed" ? 1.74 : 2.62));
playButton.addEventListener("click", runTrial);
element("lab-reset").addEventListener("click", resetTrial);
scrub.addEventListener("input", () => jumpTo(Number(scrub.value) / 100));
threshold.addEventListener("input", () => {
  settings.threshold = Number(threshold.value);
  element("lab-threshold-value").textContent = `${threshold.value}%`;
  resetTrial();
});
element("session-clear").addEventListener("click", () => {
  eventLog.length = 0;
  updateLog();
  if (operation.id === "log") resetTrial();
  element("session").querySelector("summary").focus();
});
element("session-download").addEventListener("click", () => {
  const columns = [["Operation", "Simulated input", "Simulated result"]];
  for (const { operation: name, input, result } of eventLog) columns.push([name, input, result]);
  const csv = columns.map(row => row.map(cell => `"${cell.replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "agronova-simulation-session.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
});

selectOperation(0);
selectSystem(0);
