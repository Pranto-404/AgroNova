// AgroNova Plant Doctor cloud check (Vercel serverless function).
//
//   GET  /api/plant  -> which services are switched on: { plantnet, gemini }
//   POST /api/plant  -> { image: "<base64 JPEG>", crop: "Tomato", lang: "en" | "bn" }
//
// The API keys live only in Vercel environment variables, never in the page:
//   PLANTNET_API_KEY  my.plantnet.org: plant species + disease identification
//   GEMINI_API_KEY    aistudio.google.com: Bangla report, spot and person boxes
//   GEMINI_MODEL      optional, default gemini-flash-latest
//   ALLOWED_ORIGINS   optional, comma separated extra sites allowed to call this

import { checkOrigin, plantnetIdentify, plantnetDiseases, geminiReport } from "../server/plant-cloud.mjs";

const MAX_B64 = 3_000_000; // ~2.2 MB JPEG, well under Vercel's 4.5 MB body limit

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const env = process.env;
  if (req.method === "GET") {
    return res.status(200).json({ plantnet: !!env.PLANTNET_API_KEY, gemini: !!env.GEMINI_API_KEY });
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "method" });
  }
  if (!checkOrigin(req.headers.origin, env.ALLOWED_ORIGINS)) {
    return res.status(403).json({ error: "origin" });
  }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  const image = body && typeof body.image === "string" ? body.image.replace(/^data:image\/\w+;base64,/, "") : "";
  if (!image || image.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(image)) {
    return res.status(400).json({ error: "image" });
  }
  const crop = String((body && body.crop) || "auto").slice(0, 60);
  const lang = body && body.lang === "bn" ? "bn" : "en";
  if (!env.PLANTNET_API_KEY && !env.GEMINI_API_KEY) {
    return res.status(503).json({ error: "no_keys" });
  }

  const jpeg = Buffer.from(image, "base64");
  const errors = {};
  const soft = (name, p) => p.catch(e => { errors[name] = String(e.message || e).slice(0, 200); return null; });

  // Pl@ntNet species and disease run side by side, then Gemini gets their
  // answers as hints so the Bangla report agrees with them.
  const [species, diseases] = env.PLANTNET_API_KEY
    ? await Promise.all([
        soft("plantnet", plantnetIdentify(jpeg, env.PLANTNET_API_KEY)),
        soft("diseases", plantnetDiseases(jpeg, env.PLANTNET_API_KEY)),
      ])
    : [null, null];
  const report = env.GEMINI_API_KEY
    ? await soft("gemini", geminiReport(image, crop, species, diseases, env.GEMINI_API_KEY, env.GEMINI_MODEL || "gemini-flash-latest", lang))
    : null;

  return res.status(200).json({ species, diseases, report, errors });
}
