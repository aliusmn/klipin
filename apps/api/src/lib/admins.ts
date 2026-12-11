import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/index.js";
import { HttpError } from "../http/guard.js";
import { hashPassword } from "./crypto.js";

/** Operator passwords guard every customer's data, so they are held to a longer minimum than studio passwords. */
export const adminPassword = z.string().min(12, "Password admin minimal 12 karakter").max(200);
export const adminEmail = z.string().trim().toLowerCase().email().max(254);
export const adminName = z.string().trim().min(1).max(80);

type AdminRow = typeof schema.admins.$inferSelect;

export function publicAdmin(a: AdminRow) {
  return { id: a.id, email: a.email, name: a.name, createdAt: a.createdAt, lastLoginAt: a.lastLoginAt };
}

export async function createAdmin(values: { email: string; name: string; password: string; createdBy: string | null }) {
  const [existing] = await db.select({ id: schema.admins.id }).from(schema.admins).where(eq(schema.admins.email, values.email));
  if (existing) throw new HttpError(409, "Email ini sudah terdaftar sebagai admin");
  const [admin] = await db
    .insert(schema.admins)
    .values({ email: values.email, name: values.name, passwordHash: await hashPassword(values.password), createdBy: values.createdBy })
    .returning();
  return admin;
}

/** Set a new password and revoke every existing session of this admin. Returns the row with the new token version. */
export async function setAdminPassword(id: string, password: string) {
  const [admin] = await db
    .update(schema.admins)
    .set({ passwordHash: await hashPassword(password), tokenVersion: sql`${schema.admins.tokenVersion} + 1`, updatedAt: new Date() })
    .where(eq(schema.admins.id, id))
    .returning();
  return admin;
}
