/// <reference types="vite-plus/client" />
import { createRoot } from "react-dom/client";
import { LocalPage } from "@agent-gateway/admin-ui";
import icon from "@agent-gateway/admin-ui/gate.svg";
import "@agent-gateway/admin-ui/style.css";

const root = document.getElementById("root");
if (root) createRoot(root).render(<LocalPage icon={icon} />);
