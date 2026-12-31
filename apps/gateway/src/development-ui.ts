import { request } from "node:http";
import type { Plugin } from "vite-plus";
import { activeGateway, worktree } from "@agent-gateway/development";

function dashboardFiles(target?: string): Plugin {
  return {
    name: "worktree-dashboard",
    apply: "serve",
    enforce: "pre",
    config() {
      return {
        server: {
          // Overriding fs.deny replaces Vite's defaults. Keep its existing exclusions.
          fs: {
            deny: [
              ".env",
              ".env.*",
              "*.{crt,pem,key,p12,pfx,cer,der}",
              ".npmrc",
              ".yarnrc.yml",
              "**/.git/**",
              "**/.dev/**",
            ],
          },
          watch: { ignored: ["**/.dev/**"] },
          proxy: target ? { "/api": { target, timeout: 0 } } : undefined,
        },
      };
    },
    load(id) {
      if (id.split("?", 1)[0].includes("/.dev/")) throw Error("Private development state.");
    },
  };
}

export function catalogUI(): Plugin {
  return {
    ...dashboardFiles(),
    name: "isolated-catalog",
    configureServer(server) {
      server.middlewares.use("/api", (_req, res) => {
        res.writeHead(404).end("No management API in Storybook.");
      });
    },
  };
}

export function developmentUI(root: string, target?: string): Plugin {
  return {
    ...dashboardFiles(target),
    configureServer(server) {
      if (server.config.server.middlewareMode || target) return;
      // Resolve per request so a restart never leaves a fixed fallback on port 8080.
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/")) return next();
        function unavailable() {
          if (res.headersSent) res.destroy();
          else
            res
              .writeHead(503, { "Content-Type": "text/plain" })
              .end("Run pnpm dev:gateway here or set GATEWAY_MANAGEMENT_URL.");
        }
        try {
          const { managementPort } = await activeGateway(worktree(root));
          if (res.destroyed) return;
          const upstream = request(
            {
              hostname: "127.0.0.1",
              port: managementPort,
              method: req.method,
              path: req.url,
              headers: req.headers,
              agent: false,
            },
            (response) => {
              res.writeHead(response.statusCode ?? 502, response.headers);
              response.on("error", () => res.destroy());
              response.pipe(res);
            },
          );
          upstream.on("error", unavailable);
          res.on("close", () => upstream.destroy());
          req.pipe(upstream);
        } catch {
          unavailable();
        }
      });
    },
  };
}
