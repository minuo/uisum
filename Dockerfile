# UISUM 全栈 Docker 构建（Web 生产 standalone + 后台 Worker）
# 基础镜像统一 Debian bookworm（glibc + openssl），保证 Prisma 6 查询引擎二进制 ABI 一致。

FROM node:22-bookworm-slim AS base
ENV npm_config_registry=https://registry.npmmirror.com
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@9.4.0
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# 依赖层：worker 运行依赖 tsx（devDependencies），故保留完整依赖安装供 builder 与 worker 使用
FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# 前端与服务端构建层
FROM deps AS builder
# 构建期收集页面数据会加载模块顶层 env Zod 校验，注入占位值（不写入 runner 运行镜像，真实连接由 compose 运行时注入）
ENV DATABASE_URL=postgresql://uisum:uisum_docker_pw@postgres:5432/uisum?schema=public
ENV REDIS_URL=redis://redis:6379
ENV PUBLIC_BASE_URL=http://localhost:3100
COPY tsconfig.json next.config.ts postcss.config.mjs package.json ./
COPY prisma ./prisma
COPY config ./config
COPY db ./db
COPY src ./src
RUN pnpm exec prisma generate && pnpm build

# Web 生产运行层：Next.js standalone（outputFileTracing 自带最小 node_modules）
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
# 运行期直接按 process.cwd() 读取的工程规格 JSON Schema，standalone 不会自动打包
COPY --from=builder /app/config ./config
EXPOSE 3000
CMD ["node", "server.js"]

# 后台 Worker 运行层：直接运行 TS 源码（需要 src/lib/env.ts 与 meta.json Schema）
FROM deps AS worker
COPY tsconfig.json package.json ./
COPY prisma ./prisma
COPY config ./config
COPY db ./db
COPY src ./src
RUN pnpm exec prisma generate
CMD ["./node_modules/.bin/tsx", "src/worker/index.ts"]
