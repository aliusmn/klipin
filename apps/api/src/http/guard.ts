import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";

declare module "@fastify/jwt" {
  interface FastifyJWT {
    /** `scope: "admin"` marks an operator session (admins table); studio sessions have no scope. */
    payload: { sub: string; v?: number; scope?: "admin" };
    user: { sub: string; v?: number; scope?: "admin" };
  }
}

export class HttpError extends Error {
  /** Optional machine-readable code the web client can react to (e.g. EMAIL_NOT_VERIFIED). */
  constructor(public statusCode: number, message: string, public code?: string) {
    super(message);
  }
}

export const COOKIE = "klipin_session";

const SESSION_TTL_SEC = 60 * 60 * 24 * 30;

/** Studio and operator sessions live in different cookies; the admin one is only ever sent to the admin API. */
const SESSION_COOKIES = {
  user: { name: COOKIE, path: "/", ttlSec: SESSION_TTL_SEC },
  admin: { name: "klipin_admin", path: "/api/admin", ttlSec: 60 * 60 * 12 },
} as const;
type SessionKind = keyof typeof SESSION_COOKIES;

/**
 * Authenticate the request and return the user id.
 * Unless `allowUnverified` is set, users who still have to verify their email are rejected with
 * 403 EMAIL_NOT_VERIFIED, so only the account endpoints (me, resend, change email, logout) work for them.
 */
export async function requireUser(req: FastifyRequest, opts: { allowUnverified?: boolean } = {}): Promise<string> {
  try {
    await req.jwtVerify();
  } catch {
    throw new HttpError(401, "Silakan login terlebih dahulu");
  }
  // Only session tokens carry a numeric version. This also rejects other JWTs signed with the same secret
  // (e.g. OAuth "state" values that travel in URLs). Bumping users.token_version revokes every session.
  const { sub, v, scope } = req.user;
  if (typeof v !== "number" || scope !== undefined || !isUuid(sub)) throw new HttpError(401, "Sesi tidak valid, silakan login ulang");
  const [u] = await db
    .select({ v: schema.users.tokenVersion, verifiedAt: schema.users.emailVerifiedAt })
    .from(schema.users)
    .where(eq(schema.users.id, sub));
  if (!u || u.v !== v) throw new HttpError(401, "Sesi sudah berakhir, silakan login ulang");
  if (!opts.allowUnverified && mustVerifyEmail(u.verifiedAt)) {
    throw new HttpError(403, "Verifikasi email kamu dulu sebelum memakai studio", "EMAIL_NOT_VERIFIED");
  }
  return sub;
}

/** Operator endpoints: a valid admin session (own cookie, admins table) whose token version is still current. */
export async function requireAdmin(req: FastifyRequest): Promise<string> {
  const token = req.cookies[SESSION_COOKIES.admin.name];
  let payload: FastifyRequest["user"];
  try {
    payload = req.server.jwt.verify<FastifyRequest["user"]>(token ?? "");
  } catch {
    throw new HttpError(401, "Silakan login sebagai admin");
  }
  const { sub, v, scope } = payload;
  if (scope !== "admin" || typeof v !== "number" || !isUuid(sub)) throw new HttpError(401, "Sesi admin tidak valid");
  const [a] = await db.select({ v: schema.admins.tokenVersion }).from(schema.admins).where(eq(schema.admins.id, sub));
  if (!a || a.v !== v) throw new HttpError(401, "Sesi admin sudah berakhir, silakan login ulang");
  return sub;
}

/** True when this user is blocked until they verify their email. */
export const mustVerifyEmail = (emailVerifiedAt: Date | null) => config.requireEmailVerification && !emailVerifiedAt;

/** Issue a session cookie for this studio user (or, with kind "admin", this operator) at their token version. */
export function startSession(
  app: FastifyInstance,
  reply: FastifyReply,
  account: { id: string; tokenVersion: number },
  kind: SessionKind = "user",
) {
  const c = SESSION_COOKIES[kind];
  const token = app.jwt.sign({ sub: account.id, v: account.tokenVersion, ...(kind === "admin" ? { scope: "admin" as const } : {}) }, { expiresIn: c.ttlSec });
  reply.setCookie(c.name, token, {
    path: c.path,
    httpOnly: true,
    sameSite: "lax",
    secure: config.publicUrl.startsWith("https://"),
    maxAge: c.ttlSec,
  });
}

export function endSession(reply: FastifyReply, kind: SessionKind = "user") {
  const c = SESSION_COOKIES[kind];
  reply.clearCookie(c.name, { path: c.path });
}

const RANK = { editor: 1, admin: 2, owner: 3 } as const;
type Role = keyof typeof RANK;

export async function requireMember(userId: string, workspaceId: string, min: Role = "editor") {
  const [m] = await db
    .select()
    .from(schema.workspaceMembers)
    .where(and(eq(schema.workspaceMembers.workspaceId, workspaceId), eq(schema.workspaceMembers.userId, userId)));
  if (!m) throw new HttpError(404, "Workspace tidak ditemukan");
  if (RANK[m.role] < RANK[min]) throw new HttpError(403, "Anda tidak memiliki akses untuk aksi ini");
  return m;
}

export async function loadProject(userId: string, projectId: string) {
  const [p] = await db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
  if (!p) throw new HttpError(404, "Project tidak ditemukan");
  const member = await requireMember(userId, p.workspaceId);
  return { project: p, member };
}

export async function loadClip(userId: string, clipId: string) {
  const [c] = await db.select().from(schema.clips).where(eq(schema.clips.id, clipId));
  if (!c) throw new HttpError(404, "Clip tidak ditemukan");
  const { project, member } = await loadProject(userId, c.projectId);
  return { clip: c, project, member };
}

export function isUuid(s: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

