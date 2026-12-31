import type { StoryObj } from "@storybook/react-vite";
import { Dashboard } from "../dashboard";
import { createSession, installSession, type Backend, type Scenario } from "./session";

type Page = {
  route?: string;
  backend?: Backend;
  data: () => Scenario;
  prepare?: () => Promise<void>;
};

// The dashboard's absolute home link would load the Storybook manager inside its own iframe.
function navigateHome(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('a[href="/"]')) {
    event.preventDefault();
    location.hash = "#/";
  }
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
      const url = location.href;
      document.addEventListener("click", navigateHome);
      history.replaceState(null, "", location.pathname + location.search + route);
      ready = !prepare;
      session = createSession(data(), ready ? selected : "Connected");
      installSession(session);
      return () => {
        session?.close();
        session = undefined;
        document.removeEventListener("click", navigateHome);
        history.replaceState(null, "", url);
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
