import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: "postgresql://uisum:uisum@127.0.0.1:5432/uisum?schema=public",
      REDIS_URL: "redis://127.0.0.1:6379",
    },
  },
});
