import { readdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { BOT_FULL_TITLE, PREFIX, isOwnerJid } from "./config.js";
import { restoreExistingSessions } from "./sessionManager.js";
import { startWebServer } from existsSync(join(dirname(fileURLToPath(import.meta.url)), "server.js"))
  ? "./server.js"
  : "./web/server.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pluginsDir = join(__dirname, "plugins");

async function loadPlugins() {
  const handlers = [];
  if (!existsSync(pluginsDir)) return handlers;
  const files = readdirSync(pluginsDir).filter((f) => f.endsWith(".js")).sort();
  for (const file of files) {
    const mod = await import(pathToFileURL(join(pluginsDir, file)).href);
    if (mod?.default) {
      handlers.push({ file, handler: mod.default });
    }
  }
  return handlers;
}

const handlers = await loadPlugins();
console.log(`${BOT_FULL_TITLE} loaded ${handlers.length} plugins.`);

export async function dispatchMessage(sock, m, prefix = PREFIX) {
  const body = (m.text || m.body || "").trim();
  const isCmd = body.startsWith(prefix);
  const withoutPrefix = isCmd ? body.slice(prefix.length).trim() : body.trim();
  const [cmdRaw, ...rest] = withoutPrefix.split(/\s+/);
  const command = (cmdRaw || "").toLowerCase();
  const text = rest.join(" ");

  for (const { handler } of handlers) {
    if (typeof handler.before === "function") {
      const handledBefore = await handler.before.call(sock, m, {
        conn: sock,
        text,
        usedPrefix: prefix,
        command
      });
      if (handledBefore) return;
    }
  }

  if (!isCmd || !command) return;

  for (const { handler } of handlers) {
    const regex = handler.command;
    const matched =
      regex instanceof RegExp
        ? regex.test(command)
        : Array.isArray(regex)
          ? regex.includes(command)
          : regex === command;

    if (matched) {
      if (handler.owner && !isOwnerJid(m.sender)) {
        await sock.sendMessage(m.chat, { text: "⛔ هذا الأمر مخصص لملاك البوت فقط." }, { quoted: m });
        return;
      }
      await handler(m, { conn: sock, text, usedPrefix: prefix, command });
      return;
    }
  }
}

await restoreExistingSessions(dispatchMessage);
startWebServer(dispatchMessage);
