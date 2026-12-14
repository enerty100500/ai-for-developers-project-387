import { defineConfig } from "@playwright/test";

const apiPort = 32140;
const webPort = 32141;
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webUrl = `http://127.0.0.1:${webPort}`;

export default defineConfig({
  testDir: "./apps/web/test",
  use: {
    baseURL: webUrl,
    timezoneId: "America/Los_Angeles",
  },
  webServer: [
    {
      command: "node --import tsx apps/api/src/server.ts",
      env: { DATABASE_PATH: ":memory:", PORT: String(apiPort) },
      url: `${apiUrl}/health`,
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec vite --config apps/web/vite.config.ts --host 127.0.0.1 --port ${webPort} --strictPort`,
      env: { API_PROXY_TARGET: apiUrl },
      url: webUrl,
      reuseExistingServer: false,
    },
  ],
});
