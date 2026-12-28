import { css, gatewayCss } from "./css.mjs";
import { svg } from "./svg.mjs";
import { gatewayScript } from "./gateway-script.mjs";
import { renderPage } from "./template.mjs";

export { css, svg, gatewayScript };

export const standaloneHtml = renderPage({
  icon: `data:image/svg+xml,${encodeURIComponent(svg)}`,
  styles: `<style>${css}</style>`,
});

export const gatewayResources = Object.freeze({
  "/": {
    contentType: "text/html; charset=utf-8",
    body: renderPage({
      gateway: true,
      icon: "/assets/gate.svg",
      styles: '<link rel="stylesheet" href="/assets/admin.css" />',
      script: '<script type="module" src="/assets/admin.js"></script>',
    }),
  },
  "/assets/admin.css": { contentType: "text/css; charset=utf-8", body: css + gatewayCss },
  "/assets/admin.js": { contentType: "text/javascript; charset=utf-8", body: gatewayScript },
  "/assets/gate.svg": { contentType: "image/svg+xml", body: svg },
});
