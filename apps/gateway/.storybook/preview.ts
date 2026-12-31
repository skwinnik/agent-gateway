import type { Preview } from "@storybook/react-vite";
import { sb } from "storybook/test";
import "../src/index.css";

sb.mock(import("../src/client.ts"));

export default {
  globalTypes: {
    backend: {
      description: "Backend connection",
      toolbar: {
        title: "Backend",
        icon: "database",
        items: [
          { value: "default", title: "Backend (story default)" },
          "Connected",
          "Connecting",
          "Disconnected",
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { backend: "default" },
  parameters: {
    layout: "centered",
    viewport: {
      options: {
        desktop: { name: "Desktop", styles: { width: "1440px", height: "900px" }, type: "desktop" },
        tablet: { name: "Tablet", styles: { width: "820px", height: "1180px" }, type: "tablet" },
        mobile: { name: "Mobile", styles: { width: "390px", height: "844px" }, type: "mobile" },
      },
    },
  },
} satisfies Preview;
