import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  DisconnectReason,
  downloadContentFromMessage,
  normalizeMessageContent,
  jidNormalizedUser
} from "@whiskeysockets/baileys";
import pino from "pino";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { existsSync, mkdirSync, rmSync, readdirSync } from "fs";
import {
  BOT_CHANNEL_INVITE_CODE,
  BOT_CHANNEL_JID,
  MAX_SESSIONS,
  PREFIX,
  isOwnerJid,
  validateEgyptPairingNumber
} from "./config.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SESSIONS_ROOT = join(__dirname, "sessions");
if (!existsSync(SESSIONS_ROOT)) mkdirSync(SESSIONS_ROOT, { recursive: true });

const logger = pino({ level: "silent" });
const activeSessions = new Map();
const messageStore = new Map();

global.getStoredWAMessage = (key) => {
  if (!key?.remoteJid || !key?.id) return null;
  return messageStore.get(`${key.remoteJid}:${key.id}`) || null;
};

function storeMessage(msg) {
  if (!msg?.key?.remoteJid || !msg?.key?.id || !msg?.message) return;
  const k = `${msg.key.remoteJid}:${msg.key.id}`;
  messageStore.set(k, msg.message);
  if (messageStore.size > 3000) {
    const firstKey = messageStore.keys().next().value;
    if (firstKey) messageStore.delete(firstKey);
  }
}

async function downloadMediaBuffer(msgContent, mediaType) {
  const stream = await downloadContentFromMessage(msgContent, mediaType);
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function serializeMessage(sock, raw) {
  const normalized = normalizeMessageContent(raw.message) || raw.message || {};
  const mtype = Object.keys(normalized).find(
    (k) => k !== "senderKeyDistributionMessage" && k !== "messageContextInfo"
  ) || "";
  const msgObj = normalized[mtype] || {};
  const chat = raw.key.remoteJid;
  const isGroup = chat?.endsWith("@g.us");
  const sender = raw.key.fromMe
    ? jidNormalizedUser(sock.user?.id || "")
    : jidNormalizedUser(raw.key.participant || raw.participant || chat);

  const text =
    normalized.conversation ||
    msgObj.text ||
    msgObj.caption ||
    msgObj.selectedButtonId ||
    msgObj.singleSelectReply?.selectedRowId ||
    "";

  const ctx = msgObj.contextInfo || {};
  const mentionedJid = ctx.mentionedJid || [];

  let quoted = null;
  if (ctx.quotedMessage) {
    const qNorm = normalizeMessageContent(ctx.quotedMessage) || ctx.quotedMessage;
    const qType = Object.keys(qNorm).find(
      (k) => k !== "senderKeyDistributionMessage" && k !== "messageContextInfo"
    ) || "";
    const qInner = qNorm[qType] || {};
    const qMediaCategory = qType.replace("Message", "");

    quoted = {
      key: {
        remoteJid: chat,
        id: ctx.stanzaId,
        participant: ctx.participant
      },
      message: qNorm,
      mtype: qType,
      msg: qInner,
      sender: ctx.participant ? jidNormalizedUser(ctx.participant) : null,
      text: qNorm.conversation || qInner.text || qInner.caption || "",
      download: async () => {
        if (!["image", "video", "audio", "sticker", "document"].includes(qMediaCategory)) {
          return Buffer.alloc(0);
        }
        return downloadMediaBuffer(qInner, qMediaCategory);
      }
    };
  }

  const ownMediaCategory = mtype.replace("Message", "");

  return {
    ...raw,
    chat,
    isGroup,
    sender,
    mtype,
    msg: msgObj,
    text,
    body: text,
    mentionedJid,
    quoted,
    reply: (txt, opts = {}) =>
      sock.sendMessage(chat, typeof txt === "string" ? { text: txt, ...opts } : txt, { quoted: raw }),
    download: async () => {
      if (!["image", "video", "audio", "sticker", "document"].includes(ownMediaCategory)) {
        return Buffer.alloc(0);
      }
      return downloadMediaBuffer(msgObj, ownMediaCategory);
    }
  };
}

export function getAllSessionsStats() {
  const list = [...activeSessions.values()].map((s) => ({
    phone: s.phone,
    status: s.status,
    messagesCount: s.messagesCount,
    createdAt: s.createdAt,
    lastSeen: s.lastSeen,
    privateEnabled: s.privateEnabled,
    stealthMode: s.stealthMode
  }));
  return {
    totalBots: list.length,
    connectedNow: list.filter((x) => x.status === "connected").length,
    maxBots: MAX_SESSIONS,
    sessions: list
  };
}

export function updateSessionSettings(phone, updates = {}) {
  const s = activeSessions.get(phone);
  if (!s) return null;
  if (typeof updates.privateEnabled === "boolean") s.privateEnabled = updates.privateEnabled;
  if (typeof updates.stealthMode === "boolean") s.stealthMode = updates.stealthMode;
  return s;
}

export async function deleteSession(phone) {
  const s = activeSessions.get(phone);
  if (s?.sock) {
    try { await s.sock.logout(); } catch {}
    try { s.sock.end?.(); } catch {}
  }
  activeSessions.delete(phone);
  const dir = join(SESSIONS_ROOT, phone);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  return true;
}

export async function startRealSession(rawPhone, { requestCode = false, onMessage } = {}) {
  const check = validateEgyptPairingNumber(rawPhone);
  if (!check.ok) throw new Error(check.reason);

  const phone = check.phone;
  const existing = activeSessions.get(phone);
  if (existing && existing.status === "connected") {
    return { phone, status: "connected", alreadyConnected: true };
  }

  if (!existing && activeSessions.size >= MAX_SESSIONS) {
    throw new Error(`تم الوصول للحد الأقصى للبوتات (${MAX_SESSIONS})`);
  }

  const authDir = join(SESSIONS_ROOT, phone);
  if (!existsSync(authDir)) mkdirSync(authDir, { recursive: true });

  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestBaileysVersion();

  const sessionRecord = existing || {
    phone,
    status: "connecting",
    pairingCode: null,
    messagesCount: 0,
    createdAt: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
    privateEnabled: true,
    stealthMode: false,
    sock: null
  };
  sessionRecord.status = "connecting";
  activeSessions.set(phone, sessionRecord);

  const sock = makeWASocket({
    version,
    logger,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger)
    },
    browser: ["Ubuntu", "Chrome", "20.0.04"],
    printQRInTerminal: false,
    markOnlineOnConnect: !sessionRecord.stealthMode,
    generateHighQualityLinkPreview: false,
    syncFullHistory: false
  });

  sessionRecord.sock = sock;
  sock.ev.on("creds.update", saveCreds);

  let pairingCode = null;
  if (requestCode && !sock.authState.creds.registered) {
    await new Promise((r) => setTimeout(r, 1500));
    const rawCode = await sock.requestPairingCode(phone);
    pairingCode = rawCode?.match(/.{1,4}/g)?.join("-") || rawCode;
    sessionRecord.pairingCode = pairingCode;
    sessionRecord.status = "awaiting_pair";
  }

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === "open") {
      sessionRecord.status = "connected";
      sessionRecord.pairingCode = null;
      sessionRecord.lastSeen = new Date().toISOString();
      console.log(`[SNOOPY SESSION OPEN] +${phone}`);

      if (BOT_CHANNEL_JID) {
        sock.channelJid = BOT_CHANNEL_JID;
      } else if (typeof sock.newsletterMetadata === "function" && BOT_CHANNEL_INVITE_CODE) {
        try {
          const meta = await sock.newsletterMetadata("invite", BOT_CHANNEL_INVITE_CODE);
          if (meta?.id) sock.channelJid = meta.id;
        } catch {}
      }
    } else if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = code !== DisconnectReason.loggedOut;
      sessionRecord.status = shouldReconnect ? "reconnecting" : "logged_out";
      if (shouldReconnect) {
        setTimeout(() => {
          startRealSession(phone, { requestCode: false, onMessage }).catch(() => {});
        }, 3000);
      } else {
        activeSessions.delete(phone);
        if (existsSync(authDir)) rmSync(authDir, { recursive: true, force: true });
      }
    }
  });

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const raw of messages) {
      if (!raw.message) continue;
      storeMessage(raw);
      sessionRecord.messagesCount += 1;
      sessionRecord.lastSeen = new Date().toISOString();

      const m = serializeMessage(sock, raw);
      if (!m.isGroup && !sessionRecord.privateEnabled && !isOwnerJid(m.sender)) {
        continue;
      }
      if (typeof onMessage === "function") {
        await onMessage(sock, m, PREFIX).catch((err) => console.error("[MSG HANDLER]", err));
      }
    }
  });

  return {
    phone,
    status: sessionRecord.status,
    pairingCode
  };
}

export async function restoreExistingSessions(onMessage) {
  const dirs = readdirSync(SESSIONS_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  for (const phone of dirs) {
    if (existsSync(join(SESSIONS_ROOT, phone, "creds.json"))) {
      await startRealSession(phone, { requestCode: false, onMessage }).catch((e) =>
        console.error(`[RESTORE ${phone}]`, e.message)
      );
    }
  }
}
