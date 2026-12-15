import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";
import { writeLandingPages } from "./seo-pages.js";
export default defineConfig(({ mode }) => ({
  base: process.env.GITHUB_ACTIONS ? "/supplyo-wms/" : "/",
  plugins: [react(), tailwindcss(), {
    name: "supply-landing-pages",
    apply: "build",
    async writeBundle(options) {
      if (mode === "live" && options.dir) await writeLandingPages(options.dir);
    },
  }],
  build: { target: ["chrome107", "edge107", "firefox104", "safari15"] },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    host: "127.0.0.1",
    port: 8093,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:3040" },
  },
}));
