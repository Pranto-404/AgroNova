import { measurements } from "./engineering-data.js";
import { operations } from "./operations.js";

const get = id => document.getElementById(id);
const moduleSelect = get("measure-module");
const metricSelect = get("measure-metric");
const fields = [get("measure-a"), get("measure-b")];
const labels = ["measure-a-label", "measure-b-label"].map(id => get(id).querySelector("span"));
const meter = get("measure-meter");
const result = get("measure-value");
const feedback = get("measure-feedback");
const source = get("measure-source");
const number = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
let metric;
let sample = true;

function showResult() {
  const [a, b] = fields.map(field => field.valueAsNumber);
  let message = "";
  let value;
  for (const field of fields) field.removeAttribute("aria-invalid");

  if (fields.some(field => field.validity.badInput)) {
    message = "Enter a valid number in both fields.";
  } else if (fields.some(field => field.value === "")) {
    message = "Enter both values to calculate a result.";
  } else {
    const invalid = fields.filter(field => !field.validity.valid);
    if (invalid.length) {
      message = "Use non-negative values. Counts must be whole numbers.";
      for (const field of invalid) field.setAttribute("aria-invalid", "true");
    } else if (b <= 0) {
      message = "The denominator must be greater than zero.";
      fields[1].setAttribute("aria-invalid", "true");
    } else if (metric.kind === "share" && a > b) {
      message = "The count in the subset cannot exceed the total.";
      fields[0].setAttribute("aria-invalid", "true");
    } else {
      const ratio = a / b;
      const valueByKind = {
        share: ratio * 100,
        quotient: ratio,
        reduction: (1 - ratio) * 100,
        "relative-error": Math.abs(ratio - 1) * 100,
      };
      value = valueByKind[metric.kind];
      if (!Number.isFinite(value)) message = "Use values within a realistic measurement range.";
    }
  }

  const valid = !message;
  source.textContent = sample ? "Worked example" : valid ? "Entered values · unverified" : "Awaiting values";
  result.textContent = valid ? `${number.format(Math.abs(value) < 0.005 ? 0 : value)}${metric.unit === "%" ? "" : " "}${metric.unit}` : "—";
  feedback.textContent = message || (sample ? "Illustrative values. Physical performance results are pending." : "Calculated from the numbers above. Record the test setup before citing a result.");
  meter.hidden = !valid || metric.kind !== "share";
  meter.value = meter.hidden ? 0 : value;
}

function loadExample() {
  sample = true;
  fields.forEach((field, index) => { field.value = metric.example[index]; });
  showResult();
}

function selectMetric() {
  metric = measurements[moduleSelect.value][Number(metricSelect.value)];
  get("measure-name").textContent = metric.name;
  get("measure-formula").textContent = metric.formula;
  get("measure-protocol").textContent = metric.protocol;
  labels[0].textContent = metric.a;
  labels[1].textContent = metric.b;
  fields.forEach((field, index) => {
    const whole = metric.whole || (index === 1 && metric.wholeB);
    field.step = whole ? "1" : "any";
    field.inputMode = whole ? "numeric" : "decimal";
  });
  loadExample();
}

function changeModule(id) {
  moduleSelect.value = id;
  metricSelect.replaceChildren(...measurements[id].map((item, index) => new Option(item.name, index)));
  selectMetric();
}

moduleSelect.replaceChildren(...operations.map(({ id, name }) => new Option(name, id)));
moduleSelect.addEventListener("change", () => changeModule(moduleSelect.value));
metricSelect.addEventListener("change", selectMetric);
get("measure-form").addEventListener("submit", event => event.preventDefault());
for (const field of fields) {
  field.addEventListener("input", () => {
    sample = false;
    showResult();
  });
}
get("measure-example").addEventListener("click", loadExample);
get("measure-clear").addEventListener("click", () => {
  sample = false;
  for (const field of fields) field.value = "";
  showResult();
  fields[0].focus({ preventScroll: true });
});
document.addEventListener("click", event => {
  const link = event.target.closest("[data-measure-link]");
  if (link) changeModule(link.dataset.measureLink);
});

changeModule(operations[0].id);

const header = document.querySelector(".site-header");
const destinations = [...document.querySelectorAll('#site-nav a[href^="#"], .header-link[href^="#"]')].map(link => ({
  link, section: get(link.hash.slice(1)),
})).sort((a, b) => a.section.compareDocumentPosition(b.section) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
let active;
let frame = 0;
function updateLocation() {
  const cutoff = header.offsetHeight + 70;
  const activeDestination = destinations.findLast(({ section }) => section.getBoundingClientRect().top <= cutoff) ?? destinations[0];
  if (active !== activeDestination) {
    active?.link.removeAttribute("aria-current");
    activeDestination.link.setAttribute("aria-current", "location");
    active = activeDestination;
  }
  const distance = document.documentElement.scrollHeight - window.innerHeight;
  header.style.setProperty("--reading-progress", distance > 0 ? Math.min(1, Math.max(0, window.scrollY / distance)) : 0);
  frame = 0;
}
function requestUpdate() {
  if (!frame) frame = requestAnimationFrame(updateLocation);
}
window.addEventListener("scroll", requestUpdate, { passive: true });
window.addEventListener("resize", requestUpdate);
window.addEventListener("hashchange", requestUpdate);
document.fonts.ready.then(requestUpdate);
updateLocation();
