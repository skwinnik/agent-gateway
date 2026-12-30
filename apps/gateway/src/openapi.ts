import { daemonId } from "@agent-gateway/protocol";
import { z } from "zod";
import { api, failures, maxBodyBytes } from "./contract";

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
    ...(route === api.detail && {
      parameters: [
        { name: "daemonId", in: "path", required: true, schema: z.toJSONSchema(daemonId) },
      ],
    }),
    responses: {
      [status]: {
        description: summary,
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
        ...(route === api.create && {
          headers: { "Cache-Control": { schema: { type: "string", const: "no-store" } } },
        }),
      },
      ...common,
      ...((route === api.detail || route === api.create) && { 400: failure(400) }),
      ...(route === api.detail && { 404: failure(404) }),
    },
  };
}

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "Agent Gateway management API",
    version: "1.0.0",
    description:
      "No login is required. Only allow trusted clients. Creating a daemon returns a private command once.",
  },
  paths,
};
