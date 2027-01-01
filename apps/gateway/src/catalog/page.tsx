import type { StoryObj } from "@storybook/react-vite";
import { Dashboard } from "../dashboard";
import { createSession, installSession, type Backend, type Scenario } from "./session";

type Page = {
  route?: string;
  backend?: Backend;
  data: () => Scenario;
  prepare?: () => Promise<void>;
};

// Storybook can write the next story ID and globals before the old page cleans up.
function replaceDashboardRoute(route: string) {
  const url = new URL(location.href);
  url.hash = route;
  history.replaceState(history.state, "", url);
}

// Storybook targets the parent window by default. Keep dashboard routes in the preview.
function navigateDashboard(event: MouseEvent) {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  const href = event.target.closest("a:not([target])")?.getAttribute("href");
  if (href !== "/" && !href?.startsWith("#/")) return;
  event.preventDefault();
  location.hash = href;
}

export function page({ route = "", backend = "Connected", data, prepare }: Page): StoryObj {
  let session: ReturnType<typeof createSession> | undefined;
  let ready: boolean;
  let selected: Backend;
  function connection(value: string) {
    return value === "Disconnected" || value === "Connecting" || value === "Connected"
      ? value
      : backend;
  }
  return {
    parameters: { layout: "fullscreen" },
    beforeEach({ globals }) {
      // Storybook also invokes beforeEach on global changes, with cleanup on exit.
      selected = connection(globals.backend);
      if (session) {
        if (ready) session.connect(selected);
        return;
      }
      document.addEventListener("click", navigateDashboard);
      replaceDashboardRoute(route);
      ready = !prepare;
      session = createSession(data(), ready ? selected : "Connected");
      installSession(session);
      return () => {
        session?.close();
        session = undefined;
        document.removeEventListener("click", navigateDashboard);
        replaceDashboardRoute("");
      };
    },
    render: () => <Dashboard />,
    async play() {
      if (!prepare || !session) return;
      const active = session;
      await prepare();
      if (session === active) {
        ready = true;
        active.connect(selected);
      }
    },
  };
}
