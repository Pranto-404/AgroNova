import { resolve } from "node:path";
import { defineConfig } from "vite";

const page = name => resolve(import.meta.dirname, name);

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: page("index.html"),
        dashboard: page("dashboard.html"),
        technology: page("technology.html"),
        team: page("team.html"),
        achievements: page("achievements.html"),
        explore: page("explore.html"),
        connect: page("connect.html"),
        plantDoctor: page("plant-doctor.html"),
        soilLab: page("soil-lab.html"),
      },
    },
  },
});
