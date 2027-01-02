import type { StorybookConfig } from "@storybook/react-vite";
import { join } from "node:path";
import { mergeConfig } from "vite-plus";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { catalogUI } from "../src/development-ui.ts";

export default {
  stories: ["../src/**/*.stories.tsx", "../../../packages/ui-kit/src/**/*.stories.tsx"],
  framework: {
    name: "@storybook/react-vite",
    // The application Vite config routes management requests to a live gateway.
    options: { builder: { viteConfigPath: null } },
  },
  typescript: { reactDocgen: false },
  features: { sidebarOnboardingChecklist: false },
  core: { disableWhatsNewNotifications: true },
  previewHead: (head) => head + '<link rel="icon" href="data:," />',
  storySorts: [
    {
      order: [
        "Pages",
        [
          "Daemons",
          ["List", "Runtimes"],
          "Providers",
          ["List", "Keys"],
          "Agents",
          ["List", "Add agent", "Gateways", "Integrations", "Configuration", "Edit agent"],
          "Chats",
          ["List", "Conversation", "MCP review", "Runtime debug"],
          "Telegram",
          [
            "Bots",
            "Add bot",
            "Bot registration",
            "Configure",
            "Agents",
            "Token rotation",
            "Users & Groups",
          ],
          "MCP",
          ["Servers", "Add server", "Configure", "Agents"],
          "Navigation",
        ],
        "UI Kit",
      ],
    },
  ],
  viteFinal(config) {
    return mergeConfig(config, {
      resolve: { alias: { "@": join(import.meta.dirname, "../src") } },
      plugins: [react(), tailwindcss(), catalogUI()],
    });
  },
} satisfies StorybookConfig;
