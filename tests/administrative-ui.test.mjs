import { test, expect, vi } from "vite-plus/test";
import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { buildGatewayResources } from "../packages/admin-ui/src/build.ts";

test("build-only adapter returns four fixed resources and a usable script-free fallback", async () => {
  let resources;
  let productionResources;
  try {
    vi.stubEnv("NODE_ENV", "test");
    resources = await buildGatewayResources();
    vi.stubEnv("NODE_ENV", "production");
    productionResources = await buildGatewayResources();
  } finally {
    vi.unstubAllEnvs();
  }
  for (const path of ["/", "/assets/admin.css", "/assets/admin.js", "/assets/gate.svg"])
    expect(resources[path]).toEqual(productionResources[path]);
  expect(Object.keys(resources).sort()).toEqual(
    ["/", "/assets/admin.css", "/assets/admin.js", "/assets/gate.svg"].sort(),
  );
  expect(resources["/"].contentType).toBe("text/html; charset=utf-8");
  expect(resources["/assets/admin.css"].contentType).toBe("text/css; charset=utf-8");
  expect(resources["/assets/admin.js"].contentType).toBe("text/javascript; charset=utf-8");
  expect(resources["/assets/gate.svg"].contentType).toBe("image/svg+xml");
  const dom = new JSDOM(resources["/"].body);
  const document = dom.window.document;
  expect(document.querySelector("#admin-message")?.textContent).toBe(
    "Status unavailable. Reload the page after access is restored.",
  );
  expect(document.querySelector("#admin-revision")?.textContent).toBe("");
  expect(document.querySelector("#admin-storage-mode")?.textContent).toBe("");
  expect(document.querySelector("#admin-refresh")?.hasAttribute("hidden")).toBe(true);
  expect(document.querySelector("#admin-status")?.getAttribute("aria-live")).toBe("polite");
  expect(document.querySelectorAll("script").length).toBe(1);
  expect(document.querySelector("script")?.getAttribute("src")).toBe("/assets/admin.js");
  expect(document.querySelectorAll("link[rel=stylesheet]").length).toBe(1);
  expect(document.querySelector("link[rel=stylesheet]")?.getAttribute("href")).toBe(
    "/assets/admin.css",
  );
  for (const name of ["react", "react-dom", "scheduler"]) {
    const packageUrl =
      name === "scheduler"
        ? pathToFileURL(
            createRequire(import.meta.resolve("react-dom/package.json")).resolve(
              "scheduler/package.json",
            ),
          ).href
        : import.meta.resolve(`${name}/package.json`);
    const notice = await readFile(new URL("LICENSE", packageUrl), "utf8");
    expect(resources["/assets/admin.js"].body).toContain(`/* ${name} LICENSE\n${notice}\n*/`);
  }
  dom.window.close();
});
