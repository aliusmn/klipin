import { and, eq, gt, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable, PgUpdateSetSource } from "drizzle-orm/pg-core";
import { db, type Tx } from "../db/index.js";
import { HttpError } from "../http/guard.js";

/**
 * Lists kept in order by a 0-based `position` column inside a scope (an episode's shots, a compilation's moments).
 * Positions stay contiguous: removing a row closes the gap, inserting one makes room.
 */

type OrderedTable = PgTable & { id: PgColumn; position: PgColumn };
type Row = { id: string; position: number };

const setPosition = <T extends OrderedTable>(position: number | SQL) => ({ position }) as PgUpdateSetSource<T>;

/** Swap a row with its neighbour above or below. */
export async function moveRow<T extends OrderedTable>(table: T, scope: SQL, row: Row, direction: "up" | "down") {
  const target = row.position + (direction === "up" ? -1 : 1);
  await db.transaction(async (tx) => {
    const [other] = await tx.select({ id: table.id }).from(table as PgTable).where(and(scope, eq(table.position, target)));
    if (!other) throw new HttpError(400, "Sudah di urutan paling ujung");
    await tx.update(table).set(setPosition<T>(row.position)).where(eq(table.id, other.id));
    await tx.update(table).set(setPosition<T>(target)).where(eq(table.id, row.id));
  });
}

/** Delete a row and move the rows after it up by one. */
export async function deleteRow<T extends OrderedTable>(table: T, scope: SQL, row: Row) {
  await db.transaction(async (tx) => {
    await tx.delete(table).where(eq(table.id, row.id));
    await tx.update(table).set(setPosition<T>(sql`${table.position} - 1`)).where(and(scope, gt(table.position, row.position)));
  });
}

/** Make room at `position` (clamped to the end of the list) and return the position to insert at. */
export async function openSlot<T extends OrderedTable>(tx: Tx, table: T, scope: SQL, position: number | undefined) {
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(table as PgTable).where(scope);
  const at = Math.min(position ?? n, n);
  await tx.update(table).set(setPosition<T>(sql`${table.position} + 1`)).where(and(scope, gt(table.position, at - 1)));
  return at;
}
