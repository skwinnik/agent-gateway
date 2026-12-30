import { defineConfig } from "vite-plus";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": join(import.meta.dirname, "src") } },
  server: {
    proxy: {
      "/api": { target: process.env.GATEWAY_MANAGEMENT_URL ?? "http://127.0.0.1:8080", timeout: 0 },
    },
  },
  build: {
    outDir: "dist/client",
    rolldownOptions: { input: ["index.html", "docs.html"] },
  },
});
