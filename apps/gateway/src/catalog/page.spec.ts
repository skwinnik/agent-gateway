// @vitest-environment happy-dom
import { afterEach, assert, expect, test } from "vite-plus/test";
import { page } from "./page";

afterEach(() => {
  history.replaceState(null, "", "/");
});

async function enterPage(route: string) {
  const setup = page({ route, data: () => ({}) }).beforeEach;
  assert(typeof setup === "function");
  const leave = await setup({ globals: {} } as Parameters<typeof setup>[0]);
  assert(leave);
  return leave;
}

test("page cleanup preserves the next Storybook selection and toolbar settings", async () => {
  history.replaceState(
    null,
    "",
    "/iframe.html?id=pages-chats-conversation--permission-requested&viewMode=story",
  );
  const leave = await enterPage("#/chats/123");
  const next =
    "?id=pages-chats-conversation--telegram-read-only&viewMode=story&globals=backend:Disconnected;viewport.value:mobile";
  // Storybook selects the next story before it disposes the previous one.
  history.replaceState({ step: 2 }, "", next + location.hash);
  await leave();
  expect(location.search).toBe(next);
  expect(location.hash).toBe("");

  const leaveChat = await enterPage("#/chats/123?status=read-only");
  expect(location.search).toBe(next);
  expect(location.hash).toBe("#/chats/123?status=read-only");
  expect(history.state).toEqual({ step: 2 });

  history.replaceState(null, "", "?id=ui-kit-button--disabled&viewMode=story" + location.hash);
  await leaveChat();
  expect(location.search).toBe("?id=ui-kit-button--disabled&viewMode=story");
  expect(location.hash).toBe("");
});
