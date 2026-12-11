/**
 * Create the first /admin account, or reset an admin's password when locked out. Prints a generated password once.
 * Further admins are added from /admin/users.
 *   dev:        docker compose -f docker-compose.dev.yml exec api npx tsx src/scripts/create-admin.ts <email> "<name>"
 *   production: docker compose exec api node dist/scripts/create-admin.js <email> "<name>"
 */
import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema, sql } from "../db/index.js";
import { adminEmail, adminName, createAdmin, setAdminPassword } from "../lib/admins.js";

const [rawEmail, rawName] = process.argv.slice(2);

async function main() {
  if (!rawEmail) throw new Error('usage: create-admin <email> "<name>"');
  const email = adminEmail.parse(rawEmail);
  const password = crypto.randomBytes(12).toString("base64url");
  const [existing] = await db.select({ id: schema.admins.id }).from(schema.admins).where(eq(schema.admins.email, email));
  if (existing) {
    await setAdminPassword(existing.id, password);
    console.log(`Password reset for admin ${email}; their other sessions were signed out.`);
  } else {
    await createAdmin({ email, name: adminName.parse(rawName ?? email.split("@")[0]), password, createdBy: null });
    console.log(`Admin ${email} created.`);
  }
  console.log(`Password: ${password}\nSign in at /admin/login and change it under /admin/account.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
