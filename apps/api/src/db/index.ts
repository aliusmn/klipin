import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { config } from "../config.js";
import * as schema from "./schema.js";

export const sql = postgres(config.databaseUrl, { max: 10 });
export const db = drizzle(sql, { schema });
export { schema };

/** A transaction handle (the argument of a `db.transaction` callback). */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** True when a query failed on a unique constraint (drizzle wraps the driver error as `cause`). */
export const isUniqueViolation = (err: unknown) => (err as { cause?: { code?: string } }).cause?.code === "23505";
