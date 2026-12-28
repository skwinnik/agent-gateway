import { runDnsChild } from "./dns-child.ts";

if (process.env.AGENT_GATEWAY_LOOKUP_CHILD !== "1")
  throw new Error("Lookup child invocation required");
runDnsChild();
