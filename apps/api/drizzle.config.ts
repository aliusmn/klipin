import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: [path.resolve(".env"), path.resolve("../../.env")] });
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://klipin:klipin@localhost:5432/klipin",
  },
});
