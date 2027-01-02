import { serverScenario as data } from "../catalog/mcp-servers";
import { page } from "../catalog/page";
import { links } from "../navigation";

export default { title: "Pages/MCP/Servers" };

const route = links.mcp.href;

export const Populated = page({ route, data: () => data("list") });

export const Empty = page({ route, data: () => data("empty") });

export const Loading = page({ route, data: () => ({ ...data(), pending: "listMcpServers" }) });

export const LoadFailed = { name: "Load failed", ...page({ route, data: () => data("retry") }) };
