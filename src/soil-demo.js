// Soil testing sensor panel with demo data: values drift slowly the way a real
// RS485 probe's readings do, every 2 seconds.
import { tr } from "./i18n.js";

const SENSORS = [
  { id: "moist", en: "Soil moisture", bn: "মাটির আর্দ্রতা", unit: "%", min: 0, max: 100, v: 38.4, lo: 28, hi: 52, step: 0.6, dp: 1, ok: [35, 60] },
  { id: "temp", en: "Soil temperature", bn: "মাটির তাপমাত্রা", unit: "°C", min: 0, max: 50, v: 26.8, lo: 24, hi: 30, step: 0.15, dp: 1, ok: [18, 32] },
  { id: "ph", en: "Soil pH", bn: "মাটির pH", unit: "", min: 3, max: 10, v: 6.42, lo: 6.1, hi: 6.8, step: 0.03, dp: 2, ok: [5.5, 7] },
  { id: "ec", en: "Soil EC", bn: "মাটির EC", unit: "µS/cm", min: 0, max: 2000, v: 412, lo: 360, hi: 520, step: 6, dp: 0, ok: [200, 800] },
  { id: "n", en: "Nitrogen (N)", bn: "নাইট্রোজেন (N)", unit: "mg/kg", min: 0, max: 200, v: 42, lo: 36, hi: 50, step: 0.8, dp: 0, ok: [40, 80], target: 60 },
  { id: "p", en: "Phosphorus (P)", bn: "ফসফরাস (P)", unit: "mg/kg", min: 0, max: 100, v: 18, lo: 14, hi: 22, step: 0.4, dp: 0, ok: [15, 40], target: 25 },
  { id: "k", en: "Potassium (K)", bn: "পটাশিয়াম (K)", unit: "mg/kg", min: 0, max: 300, v: 96, lo: 84, hi: 110, step: 1.5, dp: 0, ok: [80, 160], target: 110 },
];

export function startSoilDemo() {
  const grid = document.getElementById("soil-grid");
  if (!grid) return;
  const spark = document.getElementById("soil-spark");
  const npk = document.getElementById("soil-npk");
  const verdict = document.getElementById("soil-verdict");
  const clock = document.getElementById("soil-clock");
  const history = Array.from({ length: 60 }, (_, i) => 44 - i * 0.1 + Math.sin(i / 5) * 1.2);

  grid.innerHTML = SENSORS.map(s => `
    <div class="soil-cell" data-id="${s.id}">
      <p class="soil-name">${s.en}</p>
      <p class="soil-value" data-no-i18n><b></b><small>${s.unit}</small></p>
      <div class="soil-meter"><i></i></div>
      <p class="soil-state" data-no-i18n></p>
    </div>`).join("");

  const fmt = (v, dp) => v.toFixed(dp);
  function tick() {
    for (const s of SENSORS) {
      const pull = ((s.lo + s.hi) / 2 - s.v) * 0.04;
      s.v = Math.min(s.hi, Math.max(s.lo, s.v + pull + (Math.random() - 0.5) * s.step));
      const cell = grid.querySelector(`[data-id="${s.id}"]`);
      cell.querySelector("b").textContent = fmt(s.v, s.dp);
      cell.querySelector(".soil-meter i").style.width = `${((s.v - s.min) / (s.max - s.min)) * 100}%`;
      const state = s.v < s.ok[0] ? "low" : s.v > s.ok[1] ? "high" : "ok";
      cell.dataset.state = state;
      cell.querySelector(".soil-state").textContent =
        state === "ok" ? tr("Good", "ভালো") : state === "low" ? tr("Low", "কম") : tr("High", "বেশি");
    }
    const moist = SENSORS[0].v;
    history.push(moist); history.shift();
    const y = v => 80 - ((v - 20) / 40) * 80;
    const pts = history.map((v, i) => `${(i / (history.length - 1)) * 300},${y(v).toFixed(1)}`);
    spark.querySelector(".soil-line").setAttribute("d", `M${pts.join("L")}`);
    spark.querySelector(".soil-area").setAttribute("d", `M0,80L${pts.join("L")}L300,80Z`);
    const t = spark.querySelector(".soil-threshold");
    t.setAttribute("y1", y(35)); t.setAttribute("y2", y(35));

    npk.innerHTML = SENSORS.filter(s => s.target).map(s => {
      const pct = Math.min(130, (s.v / s.target) * 100);
      return `<div class="npk-row"><span>${s.id.toUpperCase()}</span><div class="npk-bar"><i style="width:${pct / 1.3}%"></i><em style="left:${100 / 1.3}%"></em></div><b data-no-i18n>${Math.round(pct)}%</b></div>`;
    }).join("");

    const n = SENSORS[4];
    const tips = [];
    if (moist < 35) tips.push(tr(`Moisture ${fmt(moist, 1)}% is below 35%: the pump runs for 10 s.`, `আর্দ্রতা ${fmt(moist, 1)}%, ৩৫%-এর নিচে: পাম্প ১০ সেকেন্ড চলবে।`));
    else tips.push(tr(`Moisture ${fmt(moist, 1)}% is enough: no watering.`, `আর্দ্রতা ${fmt(moist, 1)}% যথেষ্ট: পানি লাগবে না।`));
    if (n.v < n.target * 0.8) tips.push(tr("Nitrogen is low for rice: suggest urea top dressing.", "ধানের জন্য নাইট্রোজেন কম: ইউরিয়া উপরি প্রয়োগের পরামর্শ।"));
    tips.push(tr(`pH ${fmt(SENSORS[2].v, 2)} suits rice. Safe to sow.`, `pH ${fmt(SENSORS[2].v, 2)} ধানের উপযোগী। বোনা যাবে।`));
    verdict.innerHTML = tips.map(t => `<span>${t}</span>`).join("");
    verdict.dataset.noI18n = "";
    clock.textContent = new Date().toLocaleTimeString("en-GB");
  }
  tick();
  const timer = setInterval(() => { if (!document.hidden) tick(); }, 2000);
  addEventListener("langchange", tick);
  return () => clearInterval(timer);
}
