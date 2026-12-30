import {
  daemonId,
  runtimeId,
  runtimeFailures,
  revision,
  maxRuntimeBody,
} from "@agent-gateway/protocol";
import { z } from "zod";
import {
  api,
  failures,
  maxBodyBytes,
  runtimeMethods,
  runtimeApi,
  runtimeResults,
  needsRevision,
} from "./contract";

function json(schema: z.ZodType) {
  return { "application/json": { schema: z.toJSONSchema(schema) } };
}

function failure(status: keyof typeof failures) {
  const { code, message } = failures[status];
  return {
    description: message,
    content: json(
      z.strictObject({ error: z.strictObject({ code: z.literal(code), message: z.string() }) }),
    ),
  };
}

const common = { 403: failure(403), 500: failure(500) };
const paths: Record<string, Record<string, unknown>> = {};
for (const [operationId, route] of Object.entries(api)) {
  const { path, method, summary, status, result } = route;
  const byId = path === api.detail.path;
  paths[path] ??= {};
  paths[path][method.toLowerCase()] = {
    operationId,
    summary,
    ...("input" in route && {
      requestBody: {
        required: true,
        description: `Send at most ${maxBodyBytes} bytes of JSON. Choose run for a foreground process or setup to install a service.`,
        content: {
          "application/json": {
            schema: z.toJSONSchema(route.input),
            example: { name: "Build Mac", mode: "run" },
          },
        },
      },
    }),
    ...(byId && {
      parameters: [
        { name: "daemonId", in: "path", required: true, schema: z.toJSONSchema(daemonId) },
      ],
    }),
    responses: {
      [status]: {
        description: summary,
        ...(status !== 204 && {
          content:
            "event" in route
              ? {
                  "text/event-stream": {
                    schema: {
                      type: "string",
                      description: `On connection and every change, event: ${route.event} carries the full list as JSON in data. Replace the previous snapshot, including after reconnect. No cursor is required.`,
                    },
                    example: `event: ${route.event}\ndata: {"daemons":[]}\n\n`,
                    "x-event-data-schema": z.toJSONSchema(result),
                  },
                }
              : json(result),
        }),
        ...(route === api.create && {
          headers: { "Cache-Control": { schema: { type: "string", const: "no-store" } } },
        }),
      },
      ...common,
      ...((byId || route === api.create) && { 400: failure(400) }),
      ...(byId && { 404: failure(404) }),
    },
  };
}

const fingerprint = "a".repeat(64);
const examples = {
  detected: { kind: "detected", id: "opencode", fingerprint },
  registry: {
    kind: "registry",
    registryId: "example",
    version: "1.0.0",
    distribution: "npx",
    fingerprint,
  },
  custom: {
    kind: "custom",
    command: "/opt/tools/my-agent",
    args: ["acp"],
    env: { AGENT_PROFILE: "work" },
  },
};
const errors = Object.fromEntries(
  [400, 404, 409, 422, 502, 503, 504].map((status) => {
    const entries = Object.entries(runtimeFailures).filter(([, value]) => value[0] === status);
    const codes = entries.map(([key]) => key);
    if (status === 404) codes.push("daemon_not_found");
    return [
      status,
      {
        description:
          entries.map(([code, [, message]]) => code + " — " + message).join(" ") +
          (status === 404 ? " The daemon ID may also be unknown." : ""),
        content: json(
          z.strictObject({ error: z.strictObject({ code: z.enum(codes), message: z.string() }) }),
        ),
      },
    ];
  }),
);
for (const method of runtimeMethods) {
  const route = runtimeApi[method];
  const parameters: { name: string; in: string; required: boolean; schema: unknown }[] = [
    { name: "daemonId", in: "path", required: true, schema: z.toJSONSchema(daemonId) },
  ];
  if (route.path.includes("{runtimeId}"))
    parameters.push({
      name: "runtimeId",
      in: "path",
      required: true,
      schema: z.toJSONSchema(runtimeId),
    });
  if (needsRevision(method))
    parameters.push({
      name: "revision",
      in: "query",
      required: true,
      schema: z.toJSONSchema(revision),
    });
  paths[route.path] ??= {};
  paths[route.path][route.method.toLowerCase()] = {
    operationId: method,
    summary: route.summary,
    tags: ["Runtimes"],
    parameters,
    description:
      "Use the current daemon ID. Settings are write-only. Checks verify initialization only. Refresh after conflicts or uncertain outcomes. Never automatically repeat a launch.",
    ...("input" in route && {
      requestBody: {
        required: true,
        description: `Maximum ${maxRuntimeBody} bytes. Copy the fingerprint and selection fields from discovery. Confirming may download and run third-party software.`,
        content: {
          "application/json": {
            schema: z.toJSONSchema(route.input),
            examples: Object.fromEntries(
              Object.entries(examples).map(([key, selection]) => [
                key,
                { value: { ...(method === "runtimes.add" && { runtimeId: "work" }), selection } },
              ]),
            ),
          },
        },
      },
    }),
    responses: {
      [route.status]: { description: route.summary, content: json(runtimeResults[method]) },
      ...common,
      ...errors,
    },
  };
}

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "Agent Gateway management API",
    version: "1.0.0",
    description:
      "No login is required. Anyone with access can create and permanently delete daemons and run software as connected daemon accounts. Protect all paths. Creating a daemon returns a private command once.",
  },
  paths,
};
