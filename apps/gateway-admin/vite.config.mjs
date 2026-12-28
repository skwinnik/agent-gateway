import { defineConfig } from "vite-plus";
import { standaloneHtml } from "@agent-gateway/admin-ui";

export default defineConfig({
  plugins: [
    {
      name: "standalone-admin-ui",
      transformIndexHtml: {
        order: "pre",
        handler: () => standaloneHtml,
      },
    },
  ],
  server: { host: "127.0.0.1", strictPort: true },
  preview: { host: "127.0.0.1", strictPort: true },
});
