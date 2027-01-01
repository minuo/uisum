import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  test: {
    // mupdf 渲染 PDF/截图与网格水密自检在并行跑时单测可接近 5s，放宽超时避免假失败
    testTimeout: 30000,
    env: {
      DATABASE_URL: "postgresql://uisum:uisum@127.0.0.1:5432/uisum?schema=public",
      REDIS_URL: "redis://127.0.0.1:6379",
    },
  },
});
