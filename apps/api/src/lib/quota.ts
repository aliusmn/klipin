import { Redis } from "ioredis";
import { HttpError } from "../http/guard.js";
import { redisConnection } from "./queue.js";

let client: Redis | null = null;
const redis = () => (client ??= new Redis(redisConnection()));

/**
 * Count one use of `action` by `userId` today (UTC day) and refuse with 429 once `max` is reached.
 * The counter lives in Redis and expires with the day, so it costs nothing to keep.
 */
export async function takeDailyQuota(action: string, userId: string, max: number, message: string) {
  const day = new Date().toISOString().slice(0, 10);
  const key = `quota:${action}:${userId}:${day}`;
  const used = await redis().incr(key);
  if (used === 1) await redis().expire(key, 26 * 3600);
  if (used > max) throw new HttpError(429, message);
}
