import { spawn } from "node:child_process";

type RunOptions = {
  onStdout?: (line: string) => void;
  onStderr?: (line: string) => void;
  cwd?: string;
  timeoutMs?: number;
};

/** Spawn a CLI tool (ffmpeg, yt-dlp, whisper-cli) without a shell and stream its output line by line. */
export function run(bin: string, args: string[], opts: RunOptions = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let outBuf = "";
    let errBuf = "";
    const timer = opts.timeoutMs ? setTimeout(() => child.kill("SIGKILL"), opts.timeoutMs) : null;

    const pump = (chunk: Buffer, which: "out" | "err") => {
      const s = chunk.toString();
      if (which === "out") {
        stdout += s;
        if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000);
        outBuf += s;
        const parts = outBuf.split(/\r|\n/);
        outBuf = parts.pop() ?? "";
        for (const p of parts) if (p.trim()) opts.onStdout?.(p);
      } else {
        stderr += s;
        if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
        errBuf += s;
        const parts = errBuf.split(/\r|\n/);
        errBuf = parts.pop() ?? "";
        for (const p of parts) if (p.trim()) opts.onStderr?.(p);
      }
    };
    child.stdout.on("data", (c: Buffer) => pump(c, "out"));
    child.stderr.on("data", (c: Buffer) => pump(c, "err"));
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(new Error(`Failed to start ${bin}: ${err.message}`));
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const tail = stderr.trim().split("\n").slice(-6).join("\n");
        reject(new Error(`${bin} exited with code ${code}${tail ? `: ${tail}` : ""}`));
      }
    });
  });
}

/** Run a command and return stdout as a Buffer (used for raw PCM audio). */
export function runBuffer(bin: string, args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString();
      if (stderr.length > 50_000) stderr = stderr.slice(-20_000);
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`${bin} exited ${code}: ${stderr.slice(-500)}`)),
    );
  });
}
