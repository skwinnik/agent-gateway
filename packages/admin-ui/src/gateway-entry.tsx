/// <reference types="vite-plus/client" />
import { useEffect, useState, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { GatewayPage } from "./protected-page.tsx";
import { initialStatus, StatusLifecycle } from "./status-lifecycle.ts";
import "./style.css";

export function ProtectedApp(): ReactNode {
  const [status, setStatus] = useState(initialStatus);
  useEffect(() => {
    const lifecycle = new StatusLifecycle(setStatus);
    lifecycle.start();
    return () => lifecycle.stop();
  }, []);
  return <GatewayPage icon="/assets/gate.svg" status={status} />;
}

const root = document.getElementById("root");
if (root) hydrateRoot(root, <ProtectedApp />);
