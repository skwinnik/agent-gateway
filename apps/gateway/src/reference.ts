import bundle from "swagger-ui-dist/swagger-ui-bundle.js?url";
import "swagger-ui-dist/swagger-ui.css";

declare function SwaggerUIBundle(options: Record<string, unknown>): void;
const script = document.createElement("script");
script.src = bundle;
script.onload = () =>
  SwaggerUIBundle({
    dom_id: "#reference",
    url: "/api/v1/openapi.json",
    validatorUrl: null,
  });
document.head.append(script);
