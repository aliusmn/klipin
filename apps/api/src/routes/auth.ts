import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { eq, sql as dsql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { hashPassword, verifyPassword } from "../lib/crypto.js";
import { endSession, HttpError, mustVerifyEmail, requireUser, startSession } from "../http/guard.js";
import { grantFirstPeriod, newWorkspaceBilling } from "../lib/credits.js";
import { config } from "../config.js";
import { listWorkspacesFor } from "./workspaces.js";
import { consumeAuthToken, createAuthToken } from "../lib/authTokens.js";
import { mailConfigured, sendPasswordResetEmail, sendVerificationEmail } from "../lib/mail.js";
import { googleLoginConfigured, googleLoginUrl, googleProfileFromCode } from "../lib/googleLogin.js";

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(8, "Password minimal 8 karakter").max(200);
const name = z.string().trim().min(1).max(80);

/** Invite code from a referral link (/register?ref=CODE); unknown codes are ignored. */
const referralCode = z.string().trim().max(32).optional();
const registerBody = z.object({ name, email, password, ref: referralCode });
const loginBody = z.object({ email: z.string().trim().toLowerCase(), password: z.string().max(200) });
const forgotBody = z.object({ email: z.string().trim().toLowerCase().max(254) });
const resetBody = z.object({ token: z.string().min(1).max(200), password });
const verifyBody = z.object({ token: z.string().min(1).max(200) });
const profileBody = z.object({
  name: name.optional(),
  email: email.optional(),
  /** Required to change the email of an account that has a password. */
  currentPassword: z.string().max(200).optional(),
  emailNotifications: z.boolean().optional(),
});
const changePasswordBody = z.object({ currentPassword: z.string().max(200).optional(), newPassword: password });

const OAUTH_COOKIE = "klipin_oauth";

/** Only same-site relative paths ("/w/…"), never "//evil.com" or "/\evil.com". */
const safeNext = (n: unknown) => (typeof n === "string" && /^\/(?![/\\])/.test(n) ? n : "/");

type UserRow = typeof schema.users.$inferSelect;

function publicUser(u: UserRow) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    emailVerified: Boolean(u.emailVerifiedAt),
    hasPassword: Boolean(u.passwordHash),
    googleLinked: Boolean(u.googleId),
    emailNotifications: u.emailNotifications,
  };
}

async function loadUser(id: string) {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, id));
  if (!u) throw new HttpError(401, "Sesi tidak valid");
  return u;
}

async function createUserWithWorkspace(values: typeof schema.users.$inferInsert, ref?: string) {
  const [inviter] = ref
    ? await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.referralCode, ref))
    : [];
  const { u, wsId } = await db.transaction(async (tx) => {
    const [u] = await tx.insert(schema.users).values({ ...values, referredBy: inviter?.id ?? null }).returning();
    const [ws] = await tx
      .insert(schema.workspaces)
      .values({ name: `Workspace ${u.name.split(" ")[0]}`, ownerId: u.id, ...(await newWorkspaceBilling(u.id, tx)) })
      .returning();
    await tx.insert(schema.workspaceMembers).values({ workspaceId: ws.id, userId: u.id, role: "owner" });
    return { u, wsId: ws.id };
  });
  await grantFirstPeriod(wsId);
  return u;
}

async function sendVerification(req: FastifyRequest, u: { id: string; name: string; email: string }) {
  try {
    const token = await createAuthToken(u.id, "verify_email", u.email);
    await sendVerificationEmail(u.email, u.name, `${config.publicUrl}/verify-email?token=${token}`);
  } catch (err) {
    // Never fail the surrounding request (register, email change) because the mail server is down.
    req.log.error({ err }, "failed to send verification email");
  }
}

export async function authRoutes(app: FastifyInstance) {
  // ───────────── Register / login / logout ─────────────

  app.post("/api/auth/register", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = registerBody.parse(req.body);
    const [existing] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, body.email));
    if (existing) throw new HttpError(409, "Email sudah terdaftar");
    const user = await createUserWithWorkspace({ name: body.name, email: body.email, passwordHash: await hashPassword(body.password) }, body.ref);
    await sendVerification(req, user);
    startSession(app, reply, user);
    return { user: publicUser(user) };
  });

  app.post("/api/auth/login", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = loginBody.parse(req.body);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, body.email));
    const ok = await verifyPassword(body.password, user?.passwordHash);
    if (!user || !user.passwordHash || !ok) {
      if (user && !user.passwordHash && user.googleId) {
        throw new HttpError(400, "Akun ini dibuat dengan Google. Gunakan tombol \"Masuk dengan Google\" atau reset password.");
      }
      throw new HttpError(401, "Email atau password salah");
    }
    startSession(app, reply, user);
    return { user: publicUser(user) };
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    endSession(reply);
    return { ok: true };
  });

  /** Revoke every session of this user on every device (including this one). */
  app.post("/api/auth/logout-all", async (req, reply) => {
    const userId = await requireUser(req, { allowUnverified: true });
    await db
      .update(schema.users)
      .set({ tokenVersion: dsql`${schema.users.tokenVersion} + 1`, updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
    endSession(reply);
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => {
    const userId = await requireUser(req, { allowUnverified: true });
    const user = await loadUser(userId);
    return {
      user: publicUser(user),
      /** True while the studio is locked until the user verifies their email. */
      mustVerifyEmail: mustVerifyEmail(user.emailVerifiedAt),
      workspaces: await listWorkspacesFor(userId),
    };
  });

  /** Which sign-in options the login page should show. */
  app.get("/api/auth/providers", async () => ({ google: googleLoginConfigured(), email: mailConfigured() }));

  // ───────────── Profile & password ─────────────

  app.patch("/api/auth/me", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    // Allowed before verification so a typo in the sign-up email can be fixed.
    const userId = await requireUser(req, { allowUnverified: true });
    const body = profileBody.parse(req.body);
    const user = await loadUser(userId);
    const patch: Partial<typeof schema.users.$inferInsert> = {};
    if (body.name) patch.name = body.name;
    if (body.emailNotifications !== undefined && body.emailNotifications !== user.emailNotifications) {
      patch.emailNotifications = body.emailNotifications;
    }

    const emailChanged = body.email !== undefined && body.email !== user.email;
    if (emailChanged) {
      if (user.passwordHash && !(await verifyPassword(body.currentPassword ?? "", user.passwordHash))) {
        throw new HttpError(400, "Password saat ini salah");
      }
      const [taken] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, body.email!));
      if (taken) throw new HttpError(409, "Email sudah dipakai akun lain");
      patch.email = body.email;
      patch.emailVerifiedAt = null;
    }
    if (!Object.keys(patch).length) return { user: publicUser(user) };

    const [updated] = await db
      .update(schema.users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.users.id, userId))
      .returning();
    if (emailChanged) await sendVerification(req, updated);
    return { user: publicUser(updated) };
  });

  /** Change (or, for Google-only accounts, set) the password. Signs out every other device. */
  app.post("/api/auth/change-password", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const userId = await requireUser(req, { allowUnverified: true });
    const body = changePasswordBody.parse(req.body);
    const user = await loadUser(userId);
    // 400 (not 401) so the web client doesn't treat a typo as an expired session.
    if (user.passwordHash && !(await verifyPassword(body.currentPassword ?? "", user.passwordHash))) {
      throw new HttpError(400, "Password saat ini salah");
    }
    const [updated] = await db
      .update(schema.users)
      .set({
        passwordHash: await hashPassword(body.newPassword),
        tokenVersion: dsql`${schema.users.tokenVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(schema.users.id, userId))
      .returning();
    startSession(app, reply, updated);
    return { ok: true };
  });

  // ───────────── Forgot / reset password ─────────────

  app.post("/api/auth/forgot-password", { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const body = forgotBody.parse(req.body);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, body.email));
    if (user) {
      try {
        const token = await createAuthToken(user.id, "reset_password", user.email);
        await sendPasswordResetEmail(user.email, user.name, `${config.publicUrl}/reset-password?token=${token}`);
      } catch (err) {
        req.log.error({ err }, "failed to send password reset email");
      }
    }
    // Same answer whether or not the email exists.
    return { ok: true };
  });

  app.post("/api/auth/reset-password", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const body = resetBody.parse(req.body);
    const token = await consumeAuthToken(body.token, "reset_password");
    if (!token) throw new HttpError(400, "Link reset tidak valid atau sudah kedaluwarsa. Minta link baru.");
    const user = await loadUser(token.userId).catch(() => null);
    if (!user || user.email !== token.email) throw new HttpError(400, "Link reset sudah tidak berlaku. Minta link baru.");
    const [updated] = await db
      .update(schema.users)
      .set({
        passwordHash: await hashPassword(body.password),
        // Clicking the emailed link proves ownership of the address.
        emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
        tokenVersion: dsql`${schema.users.tokenVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(schema.users.id, user.id))
      .returning();
    startSession(app, reply, updated);
    return { user: publicUser(updated) };
  });

  // ───────────── Email verification ─────────────

  app.post("/api/auth/verify-email", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const body = verifyBody.parse(req.body);
    const token = await consumeAuthToken(body.token, "verify_email");
    if (!token) throw new HttpError(400, "Link verifikasi tidak valid atau sudah kedaluwarsa.");
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, token.userId));
    if (!user || user.email !== token.email) throw new HttpError(400, "Email akun sudah diubah sejak link ini dikirim.");
    if (!user.emailVerifiedAt) {
      await db.update(schema.users).set({ emailVerifiedAt: new Date(), updatedAt: new Date() }).where(eq(schema.users.id, user.id));
    }
    return { ok: true };
  });

  app.post("/api/auth/resend-verification", { config: { rateLimit: { max: 3, timeWindow: "1 minute" } } }, async (req) => {
    const user = await loadUser(await requireUser(req, { allowUnverified: true }));
    if (user.emailVerifiedAt) return { ok: true, alreadyVerified: true };
    await sendVerification(req, user);
    return { ok: true };
  });

  // ───────────── Google sign-in ─────────────

  app.get<{ Querystring: { next?: string; ref?: string } }>("/api/auth/google", async (req, reply) => {
    if (!googleLoginConfigured()) throw new HttpError(400, "Login Google belum dikonfigurasi (GOOGLE_CLIENT_ID/SECRET)");
    // The nonce cookie binds the OAuth round-trip to this browser (prevents login CSRF).
    const nonce = crypto.randomBytes(16).toString("base64url");
    reply.setCookie(OAUTH_COOKIE, nonce, {
      path: "/api/auth/google",
      httpOnly: true,
      sameSite: "lax",
      secure: config.publicUrl.startsWith("https://"),
      maxAge: 600,
    });
    const ref = referralCode.safeParse(req.query.ref).data;
    const state = app.jwt.sign({ sub: "google-login", n: nonce, next: safeNext(req.query.next), ref } as never, { expiresIn: "10m" });
    return reply.redirect(googleLoginUrl(state));
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/api/auth/google/callback", async (req, reply) => {
    const fail = (msg: string) => reply.redirect(`${config.publicUrl}/login?oauth_error=${encodeURIComponent(msg)}`);
    const nonce = req.cookies[OAUTH_COOKIE];
    reply.clearCookie(OAUTH_COOKIE, { path: "/api/auth/google" });
    try {
      if (req.query.error) return fail(req.query.error === "access_denied" ? "Login Google dibatalkan" : req.query.error);
      let state: { sub: string; n: string; next: string; ref?: string };
      try {
        state = app.jwt.verify(req.query.state ?? "");
      } catch {
        return fail("Sesi login Google kedaluwarsa, coba lagi");
      }
      if (state.sub !== "google-login" || !nonce || state.n !== nonce) return fail("Sesi login Google tidak valid, coba lagi");
      if (!req.query.code) return fail("Kode otorisasi Google tidak ada");

      const g = await googleProfileFromCode(req.query.code);
      if (!g.emailVerified) return fail("Email akun Google ini belum terverifikasi oleh Google");

      let [user] = await db.select().from(schema.users).where(eq(schema.users.googleId, g.sub));
      if (!user) {
        const [byEmail] = await db.select().from(schema.users).where(eq(schema.users.email, g.email));
        if (byEmail) {
          // Link Google to the existing account. If its email was never verified, whoever set the password may
          // not own the address (pre-registration takeover), so drop that password and its sessions.
          const untrusted = !byEmail.emailVerifiedAt;
          [user] = await db
            .update(schema.users)
            .set({
              googleId: g.sub,
              emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date(),
              ...(untrusted ? { passwordHash: null, tokenVersion: dsql`${schema.users.tokenVersion} + 1` } : {}),
              updatedAt: new Date(),
            })
            .where(eq(schema.users.id, byEmail.id))
            .returning();
        } else {
          user = await createUserWithWorkspace({ name: g.name, email: g.email, googleId: g.sub, emailVerifiedAt: new Date() }, state.ref);
        }
      }
      startSession(app, reply, user);
      return reply.redirect(`${config.publicUrl}${safeNext(state.next)}`);
    } catch (err) {
      req.log.warn({ err }, "Google login failed");
      return fail(err instanceof Error ? err.message : "Login Google gagal");
    }
  });

  app.get("/api/health", async () => {
    await db.execute(dsql`select 1`);
    return { ok: true };
  });
}
