import { readFileSync } from "node:fs";
import { defineConfig } from "vite-plus";

const icon = readFileSync(new URL(import.meta.resolve("@agent-gateway/admin-ui/gate.svg")), "utf8");

export default defineConfig({
  plugins: [
    {
      name: "standalone-favicon",
      transformIndexHtml: () => [
        {
          tag: "link",
          attrs: {
            rel: "icon",
            type: "image/svg+xml",
            href: `data:image/svg+xml,${encodeURIComponent(icon)}`,
          },
          injectTo: "head",
        },
      ],
    },
  ],
  server: { host: "127.0.0.1", strictPort: true },
  preview: { host: "127.0.0.1", strictPort: true },
});
