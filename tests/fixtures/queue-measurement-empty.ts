// A child with no production scheduler: preload controls must reject its empty trace.
process.send?.({ fixtureReady: true });
process.on("message", () => {});
