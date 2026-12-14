import { parentPort, workerData } from "node:worker_threads";
import { tsImport } from "tsx/esm/api";

const { createApp } = await tsImport("../../src/app.ts", import.meta.url);
const { openDatabase } = await tsImport("../../src/database.ts", import.meta.url);

const database = openDatabase(workerData);
const now = Date.parse("2026-12-15T06:59:00Z");
const server = createApp(database, () => now).listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  parentPort?.postMessage(port);
});

parentPort?.once("message", () => server.close(() => database.close()));
