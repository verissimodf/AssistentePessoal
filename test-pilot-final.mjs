import { createApp } from "./server/index.js";

const app = createApp();
const server = app.listen(7780, "127.0.0.1", () => {
  console.log("Server listening on 7780");
});
server.on("error", (err) => console.error("Server error:", err));
server.on("close", () => console.log("Server closed"));

// Keep alive
setInterval(() => {}, 1000000);
