import fs from "node:fs";
import path from "node:path";
import type { FastifyReply, FastifyRequest } from "fastify";
import { HttpError } from "./guard.js";

const TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".srt": "application/x-subrip",
  ".vtt": "text/vtt",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
};

/** Stream a file with HTTP Range support so the <video> element can seek. */
export function sendFile(req: FastifyRequest, reply: FastifyReply, file: string, opts: { download?: string } = {}) {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new HttpError(404, "File belum tersedia");
  }
  const type = TYPES[path.extname(file)] ?? "application/octet-stream";
  reply.header("content-type", type);
  reply.header("accept-ranges", "bytes");
  reply.header("cache-control", "private, max-age=60");
  if (opts.download) reply.header("content-disposition", `attachment; filename="${opts.download.replace(/"/g, "")}"`);

  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      let start = m[1] ? Number(m[1]) : 0;
      let end = m[2] ? Number(m[2]) : stat.size - 1;
      if (!m[1] && m[2]) {
        start = Math.max(0, stat.size - Number(m[2]));
        end = stat.size - 1;
      }
      end = Math.min(end, stat.size - 1);
      if (start > end || start >= stat.size) {
        reply.code(416).header("content-range", `bytes */${stat.size}`);
        return reply.send();
      }
      reply.code(206);
      reply.header("content-range", `bytes ${start}-${end}/${stat.size}`);
      reply.header("content-length", String(end - start + 1));
      return reply.send(fs.createReadStream(file, { start, end }));
    }
  }
  reply.header("content-length", String(stat.size));
  return reply.send(fs.createReadStream(file));
}
