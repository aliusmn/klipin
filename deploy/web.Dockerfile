FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace apps/web --include-workspace-root
COPY apps/web apps/web
# Frame geometry shared with the renderer (the "@shared/frames" path in apps/web/tsconfig.json).
COPY apps/api/src/lib/frames.ts apps/api/src/lib/frames.ts
ARG API_URL=http://api:4000
# Public site URL baked into the landing page's canonical/OG tags, robots.txt and sitemap.xml.
ARG SITE_URL=http://localhost:3000
# Contact address on the legal pages (/privacy, /terms), which are prerendered at build time.
ARG SUPPORT_EMAIL=
ENV NEXT_TELEMETRY_DISABLED=1 API_URL=$API_URL NEXT_PUBLIC_SITE_URL=$SITE_URL SUPPORT_EMAIL=$SUPPORT_EMAIL
RUN npm run build -w apps/web

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
CMD ["node", "apps/web/server.js"]
