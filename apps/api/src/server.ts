import Fastify from "fastify";
import cookie from "@fastify/cookie";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import { config } from "./config.js";
import { COOKIE, HttpError } from "./http/guard.js";
import { authRoutes } from "./routes/auth.js";
import { workspaceRoutes } from "./routes/workspaces.js";
import { presetRoutes } from "./routes/presets.js";
import { channelRoutes } from "./routes/channels.js";
import { compilationRoutes } from "./routes/compilations.js";
import { promptVideoRoutes } from "./routes/promptVideos.js";
import { seriesRoutes } from "./routes/series.js";
import { projectRoutes } from "./routes/projects.js";
import { clipRoutes } from "./routes/clips.js";
import { integrationRoutes } from "./routes/integrations.js";
import { libraryRoutes } from "./routes/library.js";
import { billingRoutes } from "./routes/billing.js";
import { referralRoutes } from "./routes/referral.js";
import { analyticsRoutes } from "./routes/analytics.js";
import { adminRoutes } from "./routes/admin.js";
import { ensureDir, paths } from "./lib/storage.js";

ensureDir(config.storageDir);
ensureDir(paths.clipDir());
ensureDir(paths.tmp());

const app = Fastify({
  logger: { level: config.isProd ? "info" : "debug", transport: undefined },
  bodyLimit: 5 * 1024 * 1024,
  trustProxy: true,
});

await app.register(cors, { origin: [config.publicUrl], credentials: true });
await app.register(cookie);
await app.register(jwt, { secret: config.jwtSecret, cookie: { cookieName: COOKIE, signed: false } });
await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 10 } });
await app.register(rateLimit, { global: false });

app.setErrorHandler((err, req, reply) => {
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return reply.code(400).send({ error: `${first.path.join(".") || "input"}: ${first.message}` });
  }
  if (err instanceof HttpError) {
    return reply.code(err.statusCode).send(err.code ? { error: err.message, code: err.code } : { error: err.message });
  }
  const e = err as { statusCode?: number; message?: string };
  if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message });
  req.log.error(err);
  return reply.code(500).send({ error: "Terjadi kesalahan pada server" });
});

await app.register(authRoutes);
await app.register(workspaceRoutes);
await app.register(presetRoutes);
await app.register(channelRoutes);
await app.register(seriesRoutes);
await app.register(compilationRoutes);
await app.register(promptVideoRoutes);
await app.register(projectRoutes);
await app.register(clipRoutes);
await app.register(integrationRoutes);
await app.register(libraryRoutes);
await app.register(billingRoutes);
await app.register(referralRoutes);
await app.register(analyticsRoutes);
await app.register(adminRoutes);

await app.listen({ port: config.port, host: config.host });
