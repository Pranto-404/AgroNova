// Site language: English by default, Bangla on request.
// Static page text is translated by matching whole text nodes and a few
// attributes against the dictionary in i18n-bn.js. Scripts can use tr(en, bn)
// and listen for the "langchange" event on window.
import BN_CORE from "./i18n-bn.js";
import BN_SITE from "./i18n-bn-site.js";
import BN_TOOLS from "./i18n-bn-tools.js";
import BN_SOIL from "./i18n-bn-soil.js";

const BN = { ...BN_SITE, ...BN_TOOLS, ...BN_SOIL, ...BN_CORE };

const KEY = "agronova.lang";
const ATTRS = ["placeholder", "aria-label", "title"];
const originals = new WeakMap();
const written = new WeakMap();
const skip = node => !!(node.nodeType === 1 ? node : node.parentElement)?.closest?.("script, style, svg, [data-no-i18n]");
let lang = "en";
try { lang = localStorage.getItem(KEY) === "bn" ? "bn" : "en"; } catch { /* private mode */ }

export const getLang = () => lang;
export const tr = (en, bn) => (lang === "bn" && bn ? bn : en);

function translateNode(node) {
  if (!originals.has(node)) originals.set(node, node.nodeValue);
  const source = originals.get(node);
  const key = source.trim();
  if (!key) return;
  const bn = BN[key];
  const next = lang === "bn" && bn ? source.replace(key, bn) : source;
  written.set(node, next);
  if (node.nodeValue !== next) node.nodeValue = next;
}

function translateElement(el) {
  for (const attr of ATTRS) {
    if (!el.hasAttribute(attr)) continue;
    const store = `i18n${attr.replace(/-./g, m => m[1].toUpperCase())}`;
    if (!(store in el.dataset)) el.dataset[store] = el.getAttribute(attr);
    const source = el.dataset[store];
    el.setAttribute(attr, lang === "bn" && BN[source] ? BN[source] : source);
  }
}

export function translate(root = document.body) {
  if (!root) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node.nodeType === 1) {
        if (node.closest("script, style, svg, [data-no-i18n]")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.currentNode; node; node = walker.nextNode()) {
    if (node.nodeType === 3) translateNode(node);
    else translateElement(node);
  }
}

export function setLang(next) {
  lang = next === "bn" ? "bn" : "en";
  try { localStorage.setItem(KEY, lang); } catch { /* private mode */ }
  document.documentElement.lang = lang;
  document.documentElement.dataset.lang = lang;
  translate();
  window.dispatchEvent(new CustomEvent("langchange", { detail: { lang } }));
}

document.documentElement.lang = lang;
document.documentElement.dataset.lang = lang;
if (lang === "bn") {
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => translate());
  else translate();
}

// Text that scripts add later (status lines, cards) is translated as it appears.
new MutationObserver(records => {
  if (lang !== "bn") return;
  for (const record of records) {
    if (record.type === "characterData") {
      const node = record.target;
      if (node.nodeValue === written.get(node) || skip(node)) continue;
      originals.set(node, node.nodeValue);
      translateNode(node);
      continue;
    }
    for (const node of record.addedNodes) {
      if (skip(node)) continue;
      if (node.nodeType === 3) { originals.delete(node); translateNode(node); }
      else if (node.nodeType === 1) translate(node);
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
