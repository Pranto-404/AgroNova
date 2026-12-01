import test from "node:test";
import assert from "node:assert/strict";
import { checkOrigin, cleanReport, buildPrompt, plantnetIdentify, plantnetDiseases } from "../server/plant-cloud.mjs";
import handler from "../api/plant.js";

test("origin check allows the site and previews only", () => {
  assert.ok(checkOrigin("https://agronova-rover.vercel.app"));
  assert.ok(checkOrigin("https://agronova-rover-git-x-pranto.vercel.app"));
  assert.ok(checkOrigin("http://localhost:5173"));
  assert.ok(!checkOrigin("https://evil.example"));
  assert.ok(!checkOrigin("https://evil.vercel.app"));
  assert.ok(!checkOrigin(undefined));
  assert.ok(checkOrigin("https://farm.example", "https://farm.example"));
});

test("cleanReport keeps valid boxes and clamps them", () => {
  const g = cleanReport({ disease_en: "Rust", spots: [{ box_2d: [10, 20, 1200, -5], label: "দাগ" }, { box_2d: [1, 2] }], people: [{ box_2d: [0, 0, 500, 500] }] });
  assert.deepEqual(g.spots, [{ box: [10, 20, 1000, 0], label: "দাগ" }]);
  assert.equal(g.people.length, 1);
});

test("prompt carries Pl@ntNet hints", () => {
  const p = buildPrompt("Tomato", { results: [{ name: "Solanum lycopersicum", common: ["Tomato"], score: 91 }] }, { results: [{ name: "Late blight", score: 60 }] });
  assert.match(p, /Solanum lycopersicum \(Tomato\) 91%/);
  assert.match(p, /Late blight 60%/);
});

test("Pl@ntNet calls are shaped and parsed", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, opt) => {
    calls.push({ url: String(url), opt });
    if (String(url).includes("/diseases/")) return new Response(JSON.stringify({ results: [{ name: "PHYTIN", score: 0.72, description: "Phytophthora infestans" }] }));
    return new Response(JSON.stringify({ remainingIdentificationRequests: 498, results: [{ score: 0.9, species: { scientificNameWithoutAuthor: "Solanum lycopersicum", commonNames: ["Tomato"], family: { scientificNameWithoutAuthor: "Solanaceae" } } }] }));
  });
  const sp = await plantnetIdentify(Buffer.from([1, 2, 3]), "K");
  const dz = await plantnetDiseases(Buffer.from([1, 2, 3]), "K");
  assert.equal(sp.results[0].name, "Solanum lycopersicum");
  assert.equal(sp.results[0].score, 90);
  assert.equal(sp.remaining, 498);
  assert.equal(dz.results[0].name, "Phytophthora infestans");
  assert.match(calls[0].url, /\/v2\/identify\/all\?api-key=K/);
  assert.ok(calls[0].opt.body.get("images"));
});

test("Pl@ntNet 404 means no plant", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 404 }));
  assert.deepEqual(await plantnetIdentify(Buffer.from([1]), "K"), { found: false, results: [] });
});

function fakeRes() {
  const r = { code: 0, body: null, headers: {} };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.status = c => { r.code = c; return r; };
  r.json = b => { r.body = b; return r; };
  return r;
}

test("handler: status, origin and input checks", async () => {
  const old = { ...process.env };
  process.env.PLANTNET_API_KEY = "x"; delete process.env.GEMINI_API_KEY;
  let res = fakeRes(); await handler({ method: "GET", headers: {} }, res);
  assert.deepEqual(res.body, { plantnet: true, gemini: false });
  res = fakeRes(); await handler({ method: "POST", headers: { origin: "https://evil.example" }, body: { image: "AAAA" } }, res);
  assert.equal(res.code, 403);
  res = fakeRes(); await handler({ method: "POST", headers: { origin: "https://agronova-rover.vercel.app" }, body: { image: "not base64!" } }, res);
  assert.equal(res.code, 400);
  process.env = old;
});

test("Gemini falls back to another model when busy", async (t) => {
  const { geminiReport, modelOrder } = await import("../server/plant-cloud.mjs");
  assert.deepEqual(modelOrder("gemini-flash-latest"), ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash"]);
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    seen.push(String(url));
    if (seen.length < 2) return new Response("busy", { status: 503 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"is_plant":true,"disease_en":"Late blight","spots":[],"people":[]}' }] } }] }));
  });
  const g = await geminiReport("AAAA", "Tomato", null, null, "K", "gemini-flash-latest");
  assert.equal(g.disease_en, "Late blight");
  assert.equal(g.model, "gemini-flash-lite-latest");
  assert.equal(seen.length, 2);
});

test("Gemini bad key is not retried", async (t) => {
  const { geminiReport } = await import("../server/plant-cloud.mjs");
  let n = 0;
  t.mock.method(globalThis, "fetch", async () => { n++; return new Response("no", { status: 403 }); });
  await assert.rejects(geminiReport("AAAA", "x", null, null, "K", "gemini-flash-latest"), /403/);
  assert.equal(n, 1);
});

test("prompt language follows lang and report keeps the page's field names", () => {
  assert.match(buildPrompt("Tomato", null, null, "en"), /"disease":string in English/);
  assert.match(buildPrompt("Tomato", null, null, "bn"), /"disease":string in Bengali/);
  const g = cleanReport({ plant: "Tomato", disease: "Late blight", advice: "Remove leaves." });
  assert.equal(g.disease_bn, "Late blight");
  assert.equal(g.plant_bn, "Tomato");
  assert.equal(g.advice_bn, "Remove leaves.");
});

test("Gemini timeout moves on to the next model", async (t) => {
  const { geminiReport } = await import("../server/plant-cloud.mjs");
  let n = 0;
  t.mock.method(globalThis, "fetch", async () => {
    n++;
    if (n === 1) { const e = new Error("timeout"); e.name = "TimeoutError"; throw e; }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"disease":"Rust"}' }] } }] }));
  });
  const g = await geminiReport("AAAA", "x", null, null, "K", "gemini-flash-latest");
  assert.equal(g.disease, "Rust");
  assert.equal(g.model, "gemini-flash-lite-latest");
});
