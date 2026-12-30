import bundle from "swagger-ui-dist/swagger-ui-bundle.js?url";
import "swagger-ui-dist/swagger-ui.css";
import "./reference.css";

declare function SwaggerUIBundle(options: Record<string, unknown>): void;
const script = document.createElement("script");
script.src = bundle;
script.onerror = () => {
  const reference = document.getElementById("reference")!;
  reference.textContent = "Could not load the API reference. Reload the page to try again.";
  reference.setAttribute("role", "alert");
};
script.onload = () =>
  SwaggerUIBundle({
    dom_id: "#reference",
    url: "/api/v1/openapi.json",
    validatorUrl: null,
  });
document.head.append(script);
