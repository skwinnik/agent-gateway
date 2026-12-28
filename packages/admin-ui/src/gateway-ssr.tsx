import { renderToString } from "react-dom/server";
import { GatewayPage } from "./protected-page.tsx";
import { initialStatus } from "./status-lifecycle.ts";

export function renderInitial(): string {
  return renderToString(<GatewayPage icon="/assets/gate.svg" status={initialStatus} />);
}
