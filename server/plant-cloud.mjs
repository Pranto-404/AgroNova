// Server-side helpers for /api/plant. Keys come in as arguments and never
// leave the server.

const PLANTNET = "https://my-api.plantnet.org/v2";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models/";

export function checkOrigin(origin, extra = "") {
  if (!origin) return false;
  let u;
  try { u = new URL(origin); } catch { return false; }
  const host = u.hostname;
  if (host === "localhost" || host === "127.0.0.1") return true;
  if (u.protocol === "https:" && /^agronova[a-z0-9-]*\.vercel\.app$/.test(host)) return true;
  return String(extra).split(",").map(s => s.trim()).filter(Boolean).includes(u.origin);
}

async function plantnetPost(path, jpeg, key, extra) {
  const form = new FormData();
  form.append("images", new Blob([jpeg], { type: "image/jpeg" }), "leaf.jpg");
  form.append("organs", "auto");
  const q = new URLSearchParams({ "api-key": key, lang: "en", "nb-results": "3", ...extra });
  const r = await fetch(`${PLANTNET}${path}?${q}`, { method: "POST", body: form, signal: AbortSignal.timeout(15000) });
  if (r.status === 404) return null; // Pl@ntNet: no plant found in the photo
  if (!r.ok) throw new Error(`Pl@ntNet HTTP ${r.status}`);
  return r.json();
}

export async function plantnetIdentify(jpeg, key) {
  const j = await plantnetPost("/identify/all", jpeg, key, {});
  if (!j) return { found: false, results: [] };
  return {
    found: true,
    remaining: j.remainingIdentificationRequests ?? null,
    results: (j.results || []).slice(0, 3).map(x => ({
      score: Math.round((x.score || 0) * 100),
      name: x.species?.scientificNameWithoutAuthor || "",
      common: (x.species?.commonNames || []).slice(0, 3),
      family: x.species?.family?.scientificNameWithoutAuthor || "",
    })),
  };
}

export async function plantnetDiseases(jpeg, key) {
  const j = await plantnetPost("/diseases/identify", jpeg, key, {});
  if (!j) return { results: [] };
  return {
    results: (j.results || []).slice(0, 3).map(x => ({
      score: Math.round((x.score || 0) * 100),
      code: x.name || "",
      name: x.description || x.name || "",
    })),
  };
}

export function buildPrompt(crop, species, diseases) {
  const hints = [];
  if (species?.results?.length) {
    hints.push("Pl@ntNet species guess: " + species.results.map(s => `${s.name}${s.common[0] ? " (" + s.common[0] + ")" : ""} ${s.score}%`).join("; "));
  }
  if (diseases?.results?.length) {
    hints.push("Pl@ntNet disease guess: " + diseases.results.map(d => `${d.name} ${d.score}%`).join("; "));
  }
  return [
    "You are an expert plant pathologist helping farmers in Bangladesh. The photo comes from a farm robot camera or a phone.",
    `Crop chosen by the user: ${crop}.`,
    ...hints,
    "Use the Pl@ntNet guesses as hints only; trust what you see if they disagree.",
    'Reply ONLY with JSON: {"is_plant":boolean,"plant_en":string,"plant_bn":string in Bengali,"crop":string,"disease_en":string,"disease_bn":string in Bengali,"confidence":number 0-100,"severity":"low|medium|high","health_percent":number 0-100,"symptoms":[Bengali strings],"cause":Bengali string,"chemical":[Bengali strings starting with the active ingredient name],"organic":[Bengali],"cultural":[Bengali],"prevention":[Bengali],"advice_bn":Bengali 2 sentences,"advice_en":English 1 sentence,"spots":[{"box_2d":[ymin,xmin,ymax,xmax],"label":short Bengali}],"people":[{"box_2d":[ymin,xmin,ymax,xmax]}]}.',
    "box_2d values are integers 0-1000 relative to the image. spots: up to 10 diseased or damaged areas, empty if healthy. people: every person visible, empty if none.",
    "Rules: give no dosage numbers, say follow the product label; if healthy use disease_en Healthy and an empty chemical array; if there is no plant in the photo set is_plant false and explain in advice_bn (still fill people).",
  ].join("\n");
}

export function cleanReport(g) {
  if (!g || typeof g !== "object") return null;
  const box = b => Array.isArray(b) && b.length === 4 && b.every(n => Number.isFinite(+n)) ? b.map(n => Math.max(0, Math.min(1000, Math.round(+n)))) : null;
  const boxes = (a, withLabel) => (Array.isArray(a) ? a : []).slice(0, 12)
    .map(x => ({ box: box(x && x.box_2d), label: withLabel ? String(x.label || "").slice(0, 40) : "" }))
    .filter(x => x.box);
  return { ...g, spots: boxes(g.spots, true), people: boxes(g.people, false) };
}

export async function geminiReport(b64, crop, species, diseases, key, model) {
  const r = await fetch(GEMINI + encodeURIComponent(model) + ":generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: "image/jpeg", data: b64 } }, { text: buildPrompt(crop, species, diseases) }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
    }),
    signal: AbortSignal.timeout(40000),
  });
  if (!r.ok) throw new Error(`Gemini HTTP ${r.status}`);
  const j = await r.json();
  const t = j?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
  return cleanReport(JSON.parse(t.replace(/```json|```/g, "").trim()));
}
