import { form } from "../catalog/mcp-servers";

export default { title: "Pages/MCP/Add server" };

export const NoAuthentication = { name: "No authentication", ...form("Add server") };

export const DisabledOAuth = { name: "OAuth disabled", ...form("Add server", "empty", true) };
