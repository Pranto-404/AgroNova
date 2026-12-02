// AgroNova Soil Lab: live soil NPK, moisture and temperature from the ESP32
// soil node, read from Firebase Realtime Database at /soil_sensor/live.
// Expected fields: nitrogen, phosphorus, potassium, humidity (soil moisture %),
// temperature (°C) and uptime_sec.
import "./page.js";
import "@fontsource-variable/noto-sans-bengali/wght.css";
import "./soil-lab.css";
import { initializeApp } from "firebase/app";
import { getDatabase, ref, onValue } from "firebase/database";
import { Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Legend, Tooltip, Filler } from "chart.js";
import { tr } from "./i18n.js";

Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Legend, Tooltip, Filler);

// Firebase web config (a public client identifier, not a secret; access is set by the database rules).
const firebaseConfig = {
  apiKey: "AIzaSyBkXpnUZzk2YIrAhNdha9ahYeOSlpPn6k8",
  authDomain: "test1-99d84.firebaseapp.com",
  databaseURL: "https://test1-99d84-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "test1-99d84",
  storageBucket: "test1-99d84.firebasestorage.app",
  messagingSenderId: "860338345519",
  appId: "1:860338345519:web:6f2b29a7e9a7d1261c18da",
};

const $ = id => document.getElementById(id);
const CIRC = 2 * Math.PI * 26;
const MAX_POINTS = 25;

// key, gauge max, low, high
const METRICS = [
  ["n", 200, 40, 120], ["p", 120, 20, 80], ["k", 200, 40, 150], ["hum", 100, 35, 75], ["temp", 50, 18, 35],
];

let demo = false, demoTimer = null, demoUptime = 3600, latest = null, lastState = null;

const css = name => getComputedStyle(document.body).getPropertyValue(name).trim();
const SERIES = [
  ["Nitrogen (mg/kg)", "নাইট্রোজেন (mg/kg)", "--sl-n", []],
  ["Phosphorus (mg/kg)", "ফসফরাস (mg/kg)", "--sl-p", []],
  ["Potassium (mg/kg)", "পটাশিয়াম (mg/kg)", "--sl-k", []],
  ["Moisture (%)", "আর্দ্রতা (%)", "--sl-hum", [4, 3]],
  ["Temp (°C)", "তাপমাত্রা (°C)", "--sl-temp", [2, 2]],
];

const chart = new Chart($("telemetryChart"), {
  type: "line",
  data: {
    labels: [],
    datasets: SERIES.map(([en, bn, , dash], i) => ({
      label: tr(en, bn), data: [], borderWidth: i < 3 ? 2.2 : 2, borderDash: dash,
      tension: 0.35, pointRadius: i < 3 ? 2.5 : 2, spanGaps: true,
    })),
  },
  options: {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: { legend: { position: "top", labels: { usePointStyle: true, boxWidth: 8, font: { family: "Inter Variable", size: 11, weight: "600" } } } },
    scales: {
      x: { grid: { display: false }, ticks: { maxTicksLimit: 8, font: { size: 10 } } },
      y: { beginAtZero: true, ticks: { font: { size: 11 } } },
    },
  },
});

function paintChart() {
  chart.data.datasets.forEach((ds, i) => {
    const c = css(SERIES[i][2]);
    ds.borderColor = c; ds.backgroundColor = c; ds.label = tr(SERIES[i][0], SERIES[i][1]);
  });
  const text = css("--text"), muted = css("--muted"), line = css("--line");
  chart.options.plugins.legend.labels.color = text;
  chart.options.scales.x.ticks.color = muted;
  chart.options.scales.y.ticks.color = muted;
  chart.options.scales.y.grid.color = line;
  chart.update("none");
}
paintChart();
new MutationObserver(paintChart).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

function pushPoint(label, values) {
  if (chart.data.labels.length >= MAX_POINTS) {
    chart.data.labels.shift();
    chart.data.datasets.forEach(ds => ds.data.shift());
  }
  chart.data.labels.push(label);
  values.forEach((v, i) => chart.data.datasets[i].data.push(v));
  chart.update("none");
}

$("clearChartBtn").addEventListener("click", () => {
  chart.data.labels = [];
  chart.data.datasets.forEach(ds => (ds.data = []));
  chart.update();
});

function setGauge(key, v, max) {
  const ring = $(`ring-${key}`), bar = $(`bar-${key}`);
  const ratio = v === null ? 0 : Math.max(0, Math.min(v, max)) / max;
  ring.style.strokeDashoffset = CIRC * (1 - ratio);
  bar.style.width = `${(ratio * 100).toFixed(1)}%`;
}

function setStatus(key, v, lo, hi) {
  const el = $(`status-${key}`);
  const s = v === null ? "none" : v < lo ? "low" : v > hi ? "high" : "ok";
  el.dataset.state = s;
  el.textContent = { none: tr("No data", "ডেটা নেই"), low: tr("Low", "কম"), high: tr("High", "বেশি"), ok: tr("Optimal", "উপযুক্ত") }[s];
}

function uptime(sec) {
  if (sec === null) return "--";
  const t = Math.floor(sec), d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  if (d > 0) return `${d}d ${h}h ${m}m ${s}s`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function advise(n, p, k, hum) {
  const items = [];
  if (n !== null) {
    if (n < 40) items.push(["n", tr("Apply Urea (46% N): nitrogen deficit", "ইউরিয়া (৪৬% N) দিন: নাইট্রোজেনের ঘাটতি"), tr("N low", "N কম"),
      tr(`Current nitrogen (${n} mg/kg) is below optimal (40–100 mg/kg). Top-dress with Urea in 2 split doses to boost vegetative leaf growth and chlorophyll synthesis.`,
        `বর্তমান নাইট্রোজেন (${n} mg/kg) উপযুক্ত মাত্রার (৪০–১০০ mg/kg) নিচে। পাতার বৃদ্ধি ও ক্লোরোফিল বাড়াতে ইউরিয়া ২ কিস্তিতে উপরি প্রয়োগ করুন।`)]);
    else if (n > 120) items.push(["warn", tr("Hold nitrogen fertilizers: excess N", "নাইট্রোজেন সার বন্ধ রাখুন: N বেশি"), tr("N high", "N বেশি"),
      tr(`High nitrogen (${n} mg/kg) increases lodging and pest susceptibility. Pause Urea application and irrigate moderately.`,
        `বেশি নাইট্রোজেনে (${n} mg/kg) গাছ হেলে পড়ে ও পোকার আক্রমণ বাড়ে। ইউরিয়া দেওয়া থামান এবং পরিমিত সেচ দিন।`)]);
  }
  if (p !== null) {
    if (p < 20) items.push(["p", tr("Apply TSP or DAP: phosphorus deficit", "TSP বা DAP দিন: ফসফরাসের ঘাটতি"), tr("P low", "P কম"),
      tr(`Phosphorus (${p} mg/kg) is low (target 20–60 mg/kg). Incorporate Triple Super Phosphate (TSP) or DAP near the root zone for stronger root development and flowering.`,
        `ফসফরাস (${p} mg/kg) কম (লক্ষ্য ২০–৬০ mg/kg)। শক্ত শিকড় ও ফুল আসার জন্য শিকড়ের কাছে TSP বা DAP মিশিয়ে দিন।`)]);
    else if (p > 80) items.push(["warn", tr("Reduce phosphate input: excess P", "ফসফেট কমান: P বেশি"), tr("P high", "P বেশি"),
      tr(`Phosphorus (${p} mg/kg) is elevated. Excess P can lock out zinc and iron micronutrients.`,
        `ফসফরাস (${p} mg/kg) বেশি। অতিরিক্ত P দস্তা ও লোহার মতো অণুপুষ্টি আটকে দিতে পারে।`)]);
  }
  if (k !== null) {
    if (k < 40) items.push(["k", tr("Apply MoP (Muriate of Potash): K deficit", "MoP (মিউরেট অব পটাশ) দিন: K-এর ঘাটতি"), tr("K low", "K কম"),
      tr(`Potassium (${k} mg/kg) is below optimal (40–120 mg/kg). Apply MoP (0-0-60) to improve drought tolerance, disease resistance and grain or fruit quality.`,
        `পটাশিয়াম (${k} mg/kg) উপযুক্ত মাত্রার (৪০–১২০ mg/kg) নিচে। খরা সহনশীলতা, রোগ প্রতিরোধ এবং দানা বা ফলের মান বাড়াতে MoP (0-0-60) দিন।`)]);
    else if (k > 150) items.push(["warn", tr("Pause potash application: excess K", "পটাশ দেওয়া থামান: K বেশি"), tr("K high", "K বেশি"),
      tr(`Potassium (${k} mg/kg) is high; avoid additional MoP or wood ash until levels stabilize.`,
        `পটাশিয়াম (${k} mg/kg) বেশি; মাত্রা স্থির না হওয়া পর্যন্ত আর MoP বা ছাই দেবেন না।`)]);
  }
  if (hum !== null && hum < 35) items.push(["hum", tr("Irrigate before fertilizing", "সার দেওয়ার আগে সেচ দিন"), tr("Dry soil", "শুকনো মাটি"),
    tr(`Soil moisture is low (${hum}%). Irrigate the field to about 45–55% moisture before broadcasting granular NPK fertilizers.`,
      `মাটির আর্দ্রতা কম (${hum}%)। দানাদার NPK সার ছিটানোর আগে জমিতে সেচ দিয়ে আর্দ্রতা প্রায় ৪৫–৫৫% করুন।`)]);

  const list = $("recommendationList");
  list.setAttribute("data-no-i18n", "");
  if (!items.length) {
    list.innerHTML = `<div class="sl-rec" data-tone="ok"><div class="sl-rec-head"><h3>${tr("Balanced soil nutrient profile", "মাটির পুষ্টি ভারসাম্যপূর্ণ")}</h3></div>
      <p>${tr("Nitrogen, phosphorus and potassium are within healthy agronomic ranges. Maintain current organic matter and scheduled irrigation.", "নাইট্রোজেন, ফসফরাস ও পটাশিয়াম সুস্থ মাত্রায় আছে। বর্তমান জৈব পদার্থ ও নির্ধারিত সেচ বজায় রাখুন।")}</p></div>`;
    return;
  }
  list.innerHTML = items.map(([tone, title, badge, desc]) => `
    <div class="sl-rec" data-tone="${tone}"><div class="sl-rec-head"><h3>${esc(title)}</h3><span>${esc(badge)}</span></div><p>${esc(desc)}</p></div>`).join("");
}

const num = v => (v === undefined || v === null || v === "" || isNaN(Number(v)) ? null : Number(v));

function render(data, source) {
  if (!data) return;
  const n = num(data.nitrogen), p = num(data.phosphorus), k = num(data.potassium);
  const hum = num(data.humidity), temp = num(data.temperature), up = num(data.uptime_sec);
  const vals = { n, p, k, hum, temp };
  for (const [key, max, lo, hi] of METRICS) {
    const v = vals[key];
    $(`val-${key}`).textContent = v === null ? "--" : v.toFixed(key === "hum" || key === "temp" ? 1 : 0);
    setGauge(key, v, max);
    setStatus(key, v, lo, hi);
  }
  $("uptimeDisplay").textContent = uptime(up);
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const last = $("lastUpdatedDisplay");
  last.setAttribute("data-no-i18n", "");
  last.textContent = `${time} (${source === "demo" ? tr("Simulated", "সিমুলেটেড") : "Firebase"})`;
  const f0 = v => (v === null ? "--" : v.toFixed(0));
  $("npkRatioSummary").textContent = `${f0(n)} : ${f0(p)} : ${f0(k)} mg/kg`;
  advise(n, p, k, hum);
  pushPoint(time, [n, p, k, hum, temp]);
}

function setConn(state) {
  lastState = state;
  $("connectionBadge").dataset.state = state;
  const t = $("connectionText");
  t.setAttribute("data-no-i18n", "");
  t.textContent = {
    live: tr("Live stream · Firebase", "লাইভ স্ট্রিম · Firebase"),
    demo: tr("Simulation mode active", "সিমুলেশন মোড চালু"),
    waiting: tr("Connected · waiting for ESP32", "সংযুক্ত · ESP32-এর অপেক্ষায়"),
    error: tr("Firebase disconnected", "Firebase সংযোগ বিচ্ছিন্ন"),
  }[state];
}

function demoLabel() {
  const b = $("demoBtnLabel");
  b.setAttribute("data-no-i18n", "");
  b.textContent = demo ? tr("Demo mode: on", "ডেমো মোড: চালু") : tr("Demo mode: off", "ডেমো মোড: বন্ধ");
}
demoLabel();

try {
  const db = getDatabase(initializeApp(firebaseConfig));
  onValue(ref(db, "/soil_sensor/live"), snap => {
    latest = snap.val();
    if (demo) return;
    if (latest) { setConn("live"); render(latest, "live"); } else setConn("waiting");
  }, err => {
    console.error("Firebase read error:", err);
    if (!demo) setConn("error");
  });
} catch (err) {
  console.error("Firebase init error:", err);
  setConn("error");
}

function simulate() {
  demoUptime += 3;
  const r = a => Math.random() * a * 2 - a, u = demoUptime;
  render({
    nitrogen: Math.max(5, Math.round(28 + Math.sin(u / 15) * 18 + r(3))),
    phosphorus: Math.max(5, Math.round(32 + Math.cos(u / 18) * 14 + r(2))),
    potassium: Math.max(5, Math.round(36 + Math.sin(u / 20) * 22 + r(3))),
    humidity: Math.max(10, Math.min(95, +(48.5 + Math.sin(u / 25) * 12 + r(0.8)).toFixed(1))),
    temperature: +(26.8 + Math.cos(u / 30) * 2.5 + r(0.3)).toFixed(1),
    uptime_sec: u,
  }, "demo");
}

$("demoToggleBtn").addEventListener("click", () => {
  demo = !demo;
  $("demoToggleBtn").setAttribute("aria-pressed", String(demo));
  demoLabel();
  if (demo) {
    setConn("demo");
    simulate();
    demoTimer = setInterval(simulate, 3000);
  } else {
    clearInterval(demoTimer);
    if (latest) { setConn("live"); render(latest, "live"); } else setConn("waiting");
  }
});

addEventListener("langchange", () => {
  demoLabel();
  if (lastState) setConn(lastState);
  paintChart();
  const src = demo ? null : latest;
  if (src) render(src, "live");
});
