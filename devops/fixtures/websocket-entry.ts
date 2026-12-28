import WebSocket, { WebSocketServer } from "ws";

// Keep both transport roles reachable while testing the application pack options.
export { WebSocket, WebSocketServer };
if (WebSocket.OPEN !== 1 || typeof WebSocketServer !== "function") {
  throw new Error("Bundled WebSocket exports are unavailable");
}
console.log("WebSocket bundle loaded");
