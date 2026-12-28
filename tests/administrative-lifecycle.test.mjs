import { gatewayServingTests } from "./fixtures/gateway-serving.mjs";
import { settings } from "./fixtures/administrative-http.mjs";

gatewayServingTests("a".repeat(40), settings());
