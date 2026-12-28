/// <reference types="vite-plus/client" />
import { useEffect, useState, type ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { GatewayPage } from "./protected-page.tsx";
import { initialStatus, StatusLifecycle } from "./status-lifecycle.ts";
import { initialRegistry, RegistryLifecycle } from "./registry-lifecycle.ts";
import { RegistryPanel } from "./registry-panel.tsx";
import { ChannelPanel } from "./channel-panel.tsx";
import { initialChannels, ChannelLifecycle } from "./channel-lifecycle.ts";
import "./style.css";

export function ProtectedApp(): ReactNode {
  const [status, setStatus] = useState(initialStatus);
  const [registryEnabled, setRegistryEnabled] = useState(false);
  const [registry, setRegistry] = useState(initialRegistry);
  const [channelsEnabled, setChannelsEnabled] = useState(false);
  const [channels, setChannels] = useState(initialChannels);
  useEffect(() => {
    const lifecycle = new StatusLifecycle(setStatus);
    lifecycle.start();
    return () => lifecycle.stop();
  }, []);
  useEffect(() => {
    if (document.documentElement.dataset.registry !== "enabled") return;
    setRegistryEnabled(true);
    const lifecycle = new RegistryLifecycle(setRegistry);
    lifecycle.start();
    return () => lifecycle.stop();
  }, []);
  useEffect(() => {
    if (document.documentElement.dataset.channels !== "enabled") return;
    setChannelsEnabled(true);
    const lifecycle = new ChannelLifecycle(setChannels);
    lifecycle.start();
    return () => lifecycle.stop();
  }, []);
  return (
    <GatewayPage
      icon="/assets/gate.svg"
      status={status}
      registry={registryEnabled ? <RegistryPanel view={registry} /> : null}
      channels={channelsEnabled ? <ChannelPanel view={channels} /> : null}
    />
  );
}

const root = document.getElementById("root");
if (root) hydrateRoot(root, <ProtectedApp />);
