if (process.env.AGENT_GATEWAY_LOOKUP_CHILD !== "1" && process.env.AGENT_GATEWAY_COPY_CHILD !== "1")
  setImmediate(() => process.send?.({ ready: true }));
