# AgroNova

AgroNova is a modular precision agriculture rover prototype. The public showcase includes an interactive 3D model, a five-step example field workflow, and original prototype photography.

## Run locally

Requires Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Use `npm run build` to generate the static site in `dist/`. The Vercel configuration uses Vite and serves the build without a backend or authentication.

The 3D model is a visual interpretation of the supplied prototype photos and concept materials. The showcase labels the existing physical hardware, the documented system design, and features pending field validation. The full showcase script is bundled in `public/AgroNova_Showcase_Script.pdf`.
