import { runGateway } from "./gateway.ts";
import type { GatewayResources } from "@agent-gateway/admin-ui/build";

declare const __GATEWAY_REVISION__: string;
declare const __GATEWAY_RESOURCES__: GatewayResources;

await runGateway(__GATEWAY_REVISION__, __GATEWAY_RESOURCES__);
