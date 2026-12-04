import express from "express";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { existsSync } from "fs";
import { BOT_NAME, BOT_CHANNEL_URL } from "./config.js";
import {
  startRealSession,
  getAllSessionsStats,
  updateSessionSettings,
  deleteSession
} from "./sessionManager.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export function startWebServer(onMessage) {
  const app = express();
  const PORT = process.env.PORT || 3000;

  app.use(express.json());

  const publicDir = existsSync(join(__dirname, "public"))
    ? join(__dirname, "public")
    : join(__dirname, "web", "public");

  app.use(express.static(publicDir));

  app.get("/api/stats", (req, res) => {
    const stats = getAllSessionsStats();
    res.json({
      botName: BOT_NAME,
      channelUrl: BOT_CHANNEL_URL,
      ...stats
    });
  });

  app.post("/api/pair", async (req, res) => {
    try {
      const result = await startRealSession(req.body?.phone || "", {
        requestCode: true,
        onMessage
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message || String(err) });
    }
  });

  app.post("/api/session/:phone/toggle", (req, res) => {
    const updated = updateSessionSettings(req.params.phone, req.body || {});
    if (!updated) return res.status(404).json({ ok: false, error: "الجلسة غير موجودة" });
    return res.json({
      ok: true,
      phone: updated.phone,
      privateEnabled: updated.privateEnabled,
      stealthMode: updated.stealthMode
    });
  });

  app.delete("/api/session/:phone", async (req, res) => {
    await deleteSession(req.params.phone);
    return res.json({ ok: true });
  });

  app.listen(PORT, () => {
    console.log(`${BOT_NAME} Real Session Server running on http://localhost:${PORT}`);
  });
}
