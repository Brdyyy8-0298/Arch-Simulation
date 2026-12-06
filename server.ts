import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import crypto from "crypto";
import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";

interface GuiWaiter {
  resolve: (result: { ok: boolean; seq?: number; state?: unknown }) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PtySession {
  id: string;
  proc: ChildProcessWithoutNullStreams;
  clients: Set<express.Response>;
  buffer: string[];
  latestGuiState: string | null;
  guiSeq: number;
  pendingGuiReqs: Map<string, GuiWaiter>;
  exited: boolean;
}

const sessions = new Map<string, PtySession>();

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.post("/api/terminal/session", (req, res) => {
    const cols = Math.max(40, Math.min(240, Number(req.body?.cols) || 100));
    const rows = Math.max(12, Math.min(80, Number(req.body?.rows) || 30));
    const id = crypto.randomUUID();

    const proc = spawn("python3", ["-u", "-m", "archos.pty_bridge", String(cols), String(rows)], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    const session: PtySession = {
      id,
      proc,
      clients: new Set(),
      buffer: [],
      latestGuiState: null,
      guiSeq: 0,
      pendingGuiReqs: new Map(),
      exited: false,
    };
    sessions.set(id, session);

    let lineBuf = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      lineBuf += chunk.toString("utf-8");
      let nl = lineBuf.indexOf("\n");
      while (nl !== -1) {
        const line = lineBuf.slice(0, nl).trim();
        lineBuf = lineBuf.slice(nl + 1);
        if (line) {
          let outLine = line;
          try {
            const parsed = JSON.parse(line);
            if (parsed && parsed.type === "gui_state") {
              session.guiSeq += 1;
              const seq = session.guiSeq;
              const reqId = typeof parsed.reqId === "string" ? parsed.reqId : null;
              outLine = JSON.stringify({ type: "gui_state", seq, state: parsed.state });
              session.latestGuiState = outLine;
              if (reqId) {
                const waiter = session.pendingGuiReqs.get(reqId);
                if (waiter) {
                  clearTimeout(waiter.timer);
                  session.pendingGuiReqs.delete(reqId);
                  waiter.resolve({ ok: true, seq, state: parsed.state });
                }
              }
            } else {
              session.buffer.push(line);
              if (session.buffer.length > 400) {
                session.buffer.shift();
              }
            }
          } catch {
            session.buffer.push(line);
            if (session.buffer.length > 400) {
              session.buffer.shift();
            }
          }
          for (const client of session.clients) {
            client.write(`data: ${outLine}\n\n`);
          }
        }
        nl = lineBuf.indexOf("\n");
      }
    });

    proc.on("close", () => {
      session.exited = true;
      for (const [, waiter] of session.pendingGuiReqs) {
        clearTimeout(waiter.timer);
        waiter.resolve({ ok: false });
      }
      session.pendingGuiReqs.clear();
      const exitMsg = JSON.stringify({ type: "exit", code: 0 });
      for (const client of session.clients) {
        client.write(`data: ${exitMsg}\n\n`);
      }
      setTimeout(() => sessions.delete(id), 15000);
    });

    res.json({ sessionId: id });
  });

  app.get("/api/terminal/stream", (req, res) => {
    const id = String(req.query.id || "");
    const session = sessions.get(id);
    if (!session) {
      res.status(404).json({ error: "Session not found" });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    res.write(": connected\n\n");

    for (const buffered of session.buffer) {
      res.write(`data: ${buffered}\n\n`);
    }
    if (session.latestGuiState) {
      res.write(`data: ${session.latestGuiState}\n\n`);
    }

    session.clients.add(res);
    req.on("close", () => {
      session.clients.delete(res);
    });
  });

  app.post("/api/terminal/input", (req, res) => {
    const id = String(req.body?.sessionId || "");
    const data = String(req.body?.data || "");
    const session = sessions.get(id);
    if (!session || session.exited) {
      res.status(404).json({ error: "Session unavailable" });
      return;
    }
    const b64 = Buffer.from(data, "utf-8").toString("base64");
    session.proc.stdin.write(JSON.stringify({ type: "input", data: b64 }) + "\n");
    res.json({ ok: true });
  });

  app.post("/api/terminal/resize", (req, res) => {
    const id = String(req.body?.sessionId || "");
    const cols = Number(req.body?.cols) || 100;
    const rows = Number(req.body?.rows) || 30;
    const session = sessions.get(id);
    if (!session || session.exited) {
      res.status(404).json({ error: "Session unavailable" });
      return;
    }
    session.proc.stdin.write(JSON.stringify({ type: "resize", cols, rows }) + "\n");
    res.json({ ok: true });
  });

  app.post("/api/terminal/gui", async (req, res) => {
    const id = String(req.body?.sessionId || "");
    const event = req.body?.event ?? {};
    const session = sessions.get(id);
    if (!session || session.exited) {
      res.status(404).json({ error: "Session unavailable" });
      return;
    }
    const reqId = crypto.randomUUID();
    const result = await new Promise<{ ok: boolean; seq?: number; state?: unknown }>((resolve) => {
      const timer = setTimeout(() => {
        session.pendingGuiReqs.delete(reqId);
        resolve({ ok: true });
      }, 4000);
      session.pendingGuiReqs.set(reqId, { resolve, timer });
      session.proc.stdin.write(JSON.stringify({ type: "gui_event", reqId, event }) + "\n");
    });
    res.json(result);
  });

  app.delete("/api/terminal/session", (req, res) => {
    const id = String(req.query.id || "");
    const session = sessions.get(id);
    if (session) {
      session.proc.kill();
      sessions.delete(id);
    }
    res.json({ ok: true });
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(3000, "0.0.0.0", () => {
    console.log("ArchOS Web Terminal server listening on http://localhost:3000");
  });
}

startServer();
