import { defineConfig } from "vite-plus";
import { developmentUI } from "./src/development-ui";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    developmentUI(join(import.meta.dirname, "../.."), process.env.GATEWAY_MANAGEMENT_URL),
  ],
  resolve: { alias: { "@": join(import.meta.dirname, "src") } },
  build: {
    outDir: "dist/client",
    rolldownOptions: { input: ["index.html", "docs.html"] },
  },
});
