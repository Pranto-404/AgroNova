// Header controls on every page: light/dark theme and English/Bangla.
import "@fontsource-variable/noto-sans-bengali/wght.css";
import "./palette.css";
import "./ui.css";
import { getLang, setLang, tr } from "./i18n.js";
import { icon } from "./icons.js";

const THEME_KEY = "agronova.theme";
const root = document.documentElement;

function currentTheme() {
  return root.dataset.theme === "light" ? "light" : "dark";
}

function applyTheme(theme) {
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === "light" ? "#f0f4f1" : "#0a100c";
  window.dispatchEvent(new CustomEvent("themechange", { detail: { theme } }));
}

try { if (localStorage.getItem(THEME_KEY) === "light") root.dataset.theme = "light"; } catch { /* private mode */ }
root.style.colorScheme = currentTheme();

function render(box) {
  const light = currentTheme() === "light";
  const bn = getLang() === "bn";
  box.innerHTML = `
    <button type="button" class="sc-btn sc-lang" data-no-i18n aria-label="${bn ? "Switch to English" : "বাংলায় দেখুন"}" title="${bn ? "English" : "বাংলা"}">
      ${icon("globe")}<span class="sc-opt${bn ? "" : " is-on"}">EN</span><span class="sc-opt${bn ? " is-on" : ""}">বাং</span>
    </button>
    <button type="button" class="sc-btn sc-theme" data-no-i18n aria-label="${light ? tr("Dark theme", "ডার্ক থিম") : tr("Light theme", "লাইট থিম")}" aria-pressed="${light}">
      ${icon(light ? "moon" : "sun")}
    </button>`;
  box.querySelector(".sc-lang").addEventListener("click", () => {
    setLang(getLang() === "bn" ? "en" : "bn");
    render(box);
  });
  box.querySelector(".sc-theme").addEventListener("click", () => {
    root.classList.add("theme-anim");
    applyTheme(currentTheme() === "light" ? "dark" : "light");
    render(box);
    setTimeout(() => root.classList.remove("theme-anim"), 450);
  });
}

const inner = document.querySelector(".site-header .header-inner");
if (inner && !inner.querySelector(".site-controls")) {
  const box = document.createElement("div");
  box.className = "site-controls";
  box.dataset.noI18n = "";
  inner.append(box);
  render(box);
}
