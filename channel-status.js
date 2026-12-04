// plugins/channel-status.js
import crypto from "crypto";
import fs from "fs";
import https from "https";
import * as Baileys from "@whiskeysockets/baileys";

const {
  proto,
  generateWAMessage,
  generateWAMessageFromContent,
  normalizeMessageContent,
  getBinaryNodeChild,
  getBinaryNodeChildren,
  DEFAULT_CONNECTION_CONFIG = {}
} = Baileys;

const encodeNewsletterMsg = Baileys.encodeNewsletterMessage || ((msg) => proto.Message.encode(msg).finish());
const isNewsletterJid = Baileys.isJidNewsletter || ((jid) => typeof jid === "string" && jid.endsWith("@newsletter"));
const genMsgId = Baileys.generateMessageIDV2 || Baileys.generateMessageID || (() => "3EB0" + crypto.randomBytes(9).toString("hex").toUpperCase());
const SERVER_ACK_STATUS = Baileys.WAMessageStatus?.SERVER_ACK ?? 2;
const NEWSLETTER_STATUS_TYPE = proto.StatusAttribution?.Type?.NEWSLETTER_STATUS ?? 9;

const NEWSLETTER_MEDIA_PATH_MAP = {
  image: "/newsletter/newsletter-image",
  video: "/newsletter/newsletter-video",
  gif: "/newsletter/newsletter-video",
  audio: "/newsletter/newsletter-audio",
  ptt: "/newsletter/newsletter-audio",
  document: "/newsletter/newsletter-document",
  sticker: "/newsletter/newsletter-image",
  "thumbnail-link": "/newsletter/newsletter-thumbnail-link"
};

const noop = () => {};
const fallbackLogger = {
  level: "silent",
  trace: noop,
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  fatal: noop,
  child: () => fallbackLogger
};

const safeLogger = typeof DEFAULT_CONNECTION_CONFIG?.logger?.child === "function"
  ? DEFAULT_CONNECTION_CONFIG.logger
  : fallbackLogger;

async function getAdminChannels(conn) {
  const res = await conn.query({
    tag: "iq",
    attrs: { type: "get", xmlns: "w:mex", to: "s.whatsapp.net" },
    content: [{
      tag: "query",
      attrs: { query_id: "6388546374527196" },
      content: Buffer.from(JSON.stringify({ variables: {} }))
    }]
  });

  const raw = getBinaryNodeChild(res, "result")?.content?.toString();
  const parsed = JSON.parse(raw || "{}");
  const list = parsed?.data?.xwa2_newsletter_subscribed || [];
  if (!Array.isArray(list)) return [];

  return list
    .filter((c) => ["ADMIN", "OWNER"].includes(String(c?.viewer_metadata?.role || "").toUpperCase()))
    .map((c) => ({
      id: c.id,
      name: c.thread_metadata?.name?.text || c.id,
      role: c.viewer_metadata?.role || "ADMIN"
    }));
}

async function getMediaConn(sock, forceRefresh = false) {
  if (typeof sock.refreshMediaConn === "function") {
    return sock.refreshMediaConn(forceRefresh);
  }
  const res = await sock.query({
    tag: "iq",
    attrs: { type: "set", xmlns: "w:m", to: "s.whatsapp.net" },
    content: [{ tag: "media_conn", attrs: {} }]
  });
  const mc = getBinaryNodeChild(res, "media_conn");
  const hosts = (getBinaryNodeChildren ? getBinaryNodeChildren(mc, "host") : [])
    .map((h) => ({ hostname: h.attrs?.hostname }))
    .filter((h) => h.hostname);
  return { auth: mc?.attrs?.auth, hosts };
}

function postRawFile(url, fileInput, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const isBuffer = Buffer.isBuffer(fileInput);
    let contentLength;
    if (isBuffer) {
      contentLength = fileInput.length;
    } else if (typeof fileInput === "string") {
      try { contentLength = fs.statSync(fileInput).size; } catch {}
    }

    const headers = {
      "Content-Type": "application/octet-stream",
      Origin: "https://web.whatsapp.com",
      ...(contentLength !== undefined ? { "Content-Length": contentLength } : {})
    };

    const req = https.request(url, { method: "POST", headers, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        try { resolve(JSON.parse(body)); } catch { resolve(undefined); }
      });
    });

    req.on("timeout", () => req.destroy(new Error("انتهى وقت رفع الميديا للسيرفر")));
    req.on("error", reject);

    if (isBuffer) req.end(fileInput);
    else if (typeof fileInput === "string") {
      const stream = fs.createReadStream(fileInput);
      stream.on("error", (err) => req.destroy(err));
      stream.pipe(req);
    } else if (fileInput && typeof fileInput.pipe === "function") {
      fileInput.on("error", (err) => req.destroy(err));
      fileInput.pipe(req);
    } else {
      req.destroy(new Error("تنسيق ملف الميديا غير مدعوم للرفع"));
    }
  });
}

async function uploadNewsletterMedia(sock, fileInput, { mediaType, fileEncSha256B64, timeoutMs }) {
  const mediaPath = NEWSLETTER_MEDIA_PATH_MAP[mediaType];
  if (!mediaPath) throw new Error(`نوع الميديا غير مدعوم للقنوات: ${mediaType}`);

  const token = encodeURIComponent(
    String(fileEncSha256B64 || "").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  );

  let uploadInfo = await getMediaConn(sock, false);
  const hosts = uploadInfo?.hosts || [];
  let refreshed = false;
  let lastErr;

  for (const { hostname } of hosts) {
    try {
      const auth = encodeURIComponent(uploadInfo.auth);
      const url = `https://${hostname}${mediaPath}/${token}?auth=${auth}&token=${token}&server_thumb_gen=1`;
      const result = await postRawFile(url, fileInput, timeoutMs || 45000);

      if (result?.url || result?.direct_path || result?.handle) {
        return {
          mediaUrl: result.url,
          directPath: result.direct_path,
          handle: result.handle ?? result.media_id ?? result.mediaId ?? result.fbid,
          meta_hmac: result.meta_hmac,
          fbid: result.fbid,
          ts: result.ts
        };
      }
      lastErr = new Error(`رد غير متوقع من السيرفر: ${JSON.stringify(result)}`);
      if (!refreshed) {
        uploadInfo = await getMediaConn(sock, true);
        refreshed = true;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error("فشل رفع الميديا على جميع سيرفرات واتساب");
}

function getStatusMediaType(message) {
  const content = normalizeMessageContent ? normalizeMessageContent(message) : message;
  if (content?.imageMessage) return "image";
  if (content?.videoMessage) return content.videoMessage.gifPlayback ? "gif" : "video";
  if (content?.audioMessage) return "audio";
  return undefined;
}

function waitForStatusServerId(sock, { jid, messageId, timeoutMs = 8000 }) {
  let settle;
  const promise = new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.ws?.off?.("CB:status", onStatus);
      resolve(value);
    };
    const onStatus = (node) => {
      if (node?.tag !== "status") return;
      const attrs = node.attrs || {};
      if (jid && attrs.from && attrs.from !== jid) return;
      if (messageId && attrs.id && attrs.id !== messageId) return;
      const sid = attrs.server_id !== undefined ? Number(attrs.server_id) : undefined;
      if (Number.isFinite(sid)) finish(sid);
    };
    const timer = setTimeout(() => finish(undefined), timeoutMs);
    sock.ws?.on?.("CB:status", onStatus);
    settle = finish;
  });
  promise.cancel = () => settle?.(undefined);
  return promise;
}

async function sendNewsletterStatus(sock, jid, content, options = {}) {
  if (!isNewsletterJid(jid)) throw new TypeError("المعرف ليس لقناة واتساب (@newsletter)");
  const userJid = sock.authState?.creds?.me?.id || sock.user?.id;
  if (!userJid) throw new Error("البوت غير متصل بشكل صحيح");

  let uploadedMediaHandle;
  const upload = async (filePath, uploadOpts) => {
    const result = await uploadNewsletterMedia(sock, filePath, uploadOpts);
    if (result?.handle) uploadedMediaHandle = result.handle;
    return result;
  };

  const contentWithAttr = {
    ...content,
    contextInfo: {
      statusAttributions: [{ type: NEWSLETTER_STATUS_TYPE }],
      featureEligibilities: { canBeReshared: true },
      ...(content?.contextInfo || {})
    }
  };

  const messageId = options.messageId || genMsgId(userJid);
  const fullMsg = await generateWAMessage(jid, contentWithAttr, {
    logger: safeLogger,
    userJid,
    upload,
    mediaCache: DEFAULT_CONNECTION_CONFIG.mediaCache,
    options: DEFAULT_CONNECTION_CONFIG.options,
    messageId
  });

  const mediaType = getStatusMediaType(fullMsg.message);
  if (mediaType && !uploadedMediaHandle) {
    throw new Error("فشل الحصول على معرف رفع الميديا (media_id) من سيرفر القنوات");
  }

  const attrs = {
    to: jid,
    id: fullMsg.key.id,
    type: mediaType ? "media" : "text"
  };
  if (mediaType) attrs.media_id = String(uploadedMediaHandle);

  const node = {
    tag: "status",
    attrs,
    content: [{
      tag: "plaintext",
      attrs: mediaType ? { mediatype: mediaType } : {},
      content: encodeNewsletterMsg(fullMsg.message)
    }]
  };

  const echoPromise = waitForStatusServerId(sock, {
    jid,
    messageId: fullMsg.key.id,
    timeoutMs: options.serverIdTimeoutMs ?? 8000
  });

  const ackPromise = sock.waitForMessage(fullMsg.key.id, options.ackTimeoutMs ?? 20000);

  let response;
  try {
    await sock.sendNode(node);
    response = await ackPromise;
  } catch (err) {
    echoPromise.cancel();
    throw err;
  }

  if (!response) {
    echoPromise.cancel();
    throw new Error("انتهى وقت انتظار رد سيرفر واتساب (ACK Timeout)");
  }

  const ackAttrs = response.attrs || {};
  if (ackAttrs.error) {
    echoPromise.cancel();
    const code = String(ackAttrs.error);
    const hint = ["401", "403", "not-authorized", "forbidden"].includes(code)
      ? " — تأكد أن البوت أدمن وأن القناة تدعم حالات القنوات"
      : "";
    throw new Error(`رفض واتساب النشر (${code})${hint}`);
  }

  const echoedServerId = await echoPromise;
  const ackServerId = ackAttrs.server_id !== undefined ? Number(ackAttrs.server_id) : undefined;
  const serverId = Number.isFinite(ackServerId) ? ackServerId : echoedServerId;

  fullMsg.status = SERVER_ACK_STATUS;
  fullMsg.newsletterStatusServerId = serverId;
  return { fullMsg, serverId, ack: ackAttrs };
}

const SESSION_TTL_MS = 5 * 60 * 1000;
const pendingSessions = new Map();
const latestUserToken = new Map();

function createSession({ chat, sender, channels, payload, mediaLabel }) {
  const token = crypto.randomBytes(3).toString("hex");
  const userKey = `${chat}:${sender}`;

  const oldToken = latestUserToken.get(userKey);
  if (oldToken) {
    const old = pendingSessions.get(oldToken);
    if (old?.timer) clearTimeout(old.timer);
    pendingSessions.delete(oldToken);
  }

  const timer = setTimeout(() => {
    pendingSessions.delete(token);
    if (latestUserToken.get(userKey) === token) latestUserToken.delete(userKey);
  }, SESSION_TTL_MS);

  const session = { token, chat, sender, channels, payload, mediaLabel, busy: false, timer };
  pendingSessions.set(token, session);
  latestUserToken.set(userKey, token);
  return session;
}

function clearSession(session) {
  if (!session) return;
  clearTimeout(session.timer);
  pendingSessions.delete(session.token);
  const userKey = `${session.chat}:${session.sender}`;
  if (latestUserToken.get(userKey) === session.token) latestUserToken.delete(userKey);
}

async function publishToChannel(conn, m, session, channelIndex) {
  const channel = session.channels[channelIndex];
  if (!channel) return m.reply("❌ رقم القناة غير صحيح.");
  if (session.busy) return;
  session.busy = true;

  await conn.sendMessage(m.chat, { react: { text: "⏳", key: m.key } }).catch(() => {});

  try {
    const { serverId, fullMsg } = await sendNewsletterStatus(conn, channel.id, session.payload);
    clearSession(session);

    await conn.sendMessage(m.chat, { react: { text: "✅", key: m.key } }).catch(() => {});

    if (serverId !== undefined) {
      return m.reply(
        `✅ *تم نشر الحالة في القناة بنجاح*\n\n` +
        `• *القناة:* ${channel.name}\n` +
        `• *النوع:* ${session.mediaLabel}\n` +
        `• *معرف الحالة:* ${serverId}`
      );
    }

    return m.reply(
      `⚠️ *تم إرسال الطلب للسيرفر بدون خطأ، لكن لم يرجع معرف نشر (server_id)*\n\n` +
      `• *القناة:* ${channel.name}\n` +
      `• *النوع:* ${session.mediaLabel}\n` +
      `• *ID:* ${fullMsg?.key?.id || "-"}\n\n` +
      `💡 إذا لم تظهر الحالة داخل القناة، فهذا يعني أن واتساب لم يفعّل ميزة *حالات القنوات* لهذه القناة بعد.`
    );
  } catch (e) {
    session.busy = false;
    console.error("[channel-status]", e);
    await conn.sendMessage(m.chat, { react: { text: "❌", key: m.key } }).catch(() => {});
    return m.reply(`❌ *فشل نشر الحالة على (${channel.name}):*\n${e.message || e}`);
  }
}

async function sendChannelPicker(conn, m, session, usedPrefix, command) {
  const listText = session.channels
    .map((ch, i) => `${i + 1}. *${ch.name}* (${ch.role === "OWNER" ? "مالك" : "أدمن"})`)
    .join("\n");

  const bodyText =
    `📢 *اختر القناة لنشر الحالة عليها*\n\n` +
    `• *النوع:* ${session.mediaLabel}\n` +
    `• *عدد القنوات المتاحة:* ${session.channels.length}\n\n` +
    `${listText}\n\n` +
    `_اضغط على زر القناة بالأسفل أو أرسل رقمها (تنتهي الجلسة خلال 5 دقائق)_`;

  try {
    const buttons = session.channels.length <= 3
      ? session.channels.map((ch, i) => ({
          name: "quick_reply",
          buttonParamsJson: JSON.stringify({
            display_text: `📢 ${ch.name.slice(0, 22)}`,
            id: `${usedPrefix + command} --pub ${session.token} ${i}`
          })
        }))
      : [{
          name: "single_select",
          buttonParamsJson: JSON.stringify({
            title: "📢 اختر القناة",
            sections: [{
              title: "القنوات التي البوت أدمن فيها",
              rows: session.channels.map((ch, i) => ({
                header: ch.role === "OWNER" ? "مالك القناة" : "مشرف القناة",
                title: ch.name.slice(0, 40),
                description: ch.id,
                id: `${usedPrefix + command} --pub ${session.token} ${i}`
              }))
            }]
          })
        }];

    const msg = generateWAMessageFromContent(m.chat, {
      viewOnceMessage: {
        message: {
          messageContextInfo: {
            deviceListMetadata: {},
            deviceListMetadataVersion: 2
          },
          interactiveMessage: proto.Message.InteractiveMessage.create({
            header: proto.Message.InteractiveMessage.Header.create({
              title: "نشر حالة قناة",
              hasMediaAttachment: false
            }),
            body: proto.Message.InteractiveMessage.Body.create({
              text: bodyText
            }),
            footer: proto.Message.InteractiveMessage.Footer.create({
              text: "𝑺𝑵𝑶𝑶𝑷𝒀 • Channel Status"
            }),
            nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
              buttons
            })
          })
        }
      }
    }, { quoted: m });

    await conn.relayMessage(m.chat, msg.message, {
      messageId: msg.key.id,
      additionalNodes: [{
        tag: "biz",
        attrs: {},
        content: [{
          tag: "interactive",
          attrs: { type: "native_flow", v: "1" },
          content: [{
            tag: "native_flow",
            attrs: { v: "9", name: "mixed" }
          }]
        }]
      }]
    });
  } catch {
    await m.reply(bodyText);
  }
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
  const rawText = (text || "").trim();

  const pubMatch = rawText.match(/^--pub\s+([a-f0-9]+)\s+(\d+)$/i);
  if (pubMatch) {
    const [, token, idxStr] = pubMatch;
    const session = pendingSessions.get(token);
    if (!session) return m.reply("⌛ انتهت صلاحية الجلسة، أعد إرسال الأمر من جديد.");
    if (session.sender !== m.sender) return m.reply("⚠️ هذا الاختيار خاص بمن طلب الأمر فقط.");
    return publishToChannel(conn, m, session, Number(idxStr));
  }

  const q = m.quoted ? m.quoted : m;
  const mime = (q.msg || q).mimetype || q.mediaType || "";
  const isImage = /image/i.test(mime);
  const isVideo = /video/i.test(mime);
  const isAudio = /audio/i.test(mime);
  const textContent = rawText || (!isImage && !isVideo && !isAudio ? (m.quoted?.text || "").trim() : "");

  if (!isImage && !isVideo && !isAudio && !textContent) {
    return m.reply(
      `📢 *نشر حالة في قنوات واتساب*\n\n` +
      `• *نص:* ${usedPrefix + command} النص هنا (أو رد على رسالة نصية)\n` +
      `• *صورة / فيديو / صوت:* رد على الميديا بـ ${usedPrefix + command} (ويمكنك إضافة كابشن)\n\n` +
      `_سيعرض لك البوت تلقائياً القنوات التي هو أدمن فيها لتختار منها._`
    );
  }

  await conn.sendMessage(m.chat, { react: { text: "🔍", key: m.key } }).catch(() => {});

  try {
    const channels = await getAdminChannels(conn);
    if (!channels.length) {
      await conn.sendMessage(m.chat, { react: { text: "❌", key: m.key } }).catch(() => {});
      return m.reply("❌ البوت ليس أدمن أو مالكاً في أي قناة حالياً.");
    }

    let payload;
    let mediaLabel;

    if (isImage || isVideo || isAudio) {
      const buffer = await q.download();
      if (!buffer || !buffer.length) throw new Error("فشل تحميل الميديا");

      if (isImage) {
        payload = { image: buffer, caption: rawText || "" };
        mediaLabel = "صورة";
      } else if (isVideo) {
        const isGif = Boolean(q.msg?.gifPlayback);
        payload = { video: buffer, caption: rawText || "", ...(isGif ? { gifPlayback: true } : {}) };
        mediaLabel = isGif ? "GIF" : "فيديو";
      } else {
        payload = { audio: buffer, mimetype: mime || "audio/mp4", ptt: Boolean(q.msg?.ptt) };
        mediaLabel = "صوت";
      }
    } else {
      payload = {
        text: textContent,
        backgroundColor: "#1f2c34",
        font: 1
      };
      mediaLabel = "نص";
    }

    const session = createSession({
      chat: m.chat,
      sender: m.sender,
      channels,
      payload,
      mediaLabel
    });

    await sendChannelPicker(conn, m, session, usedPrefix, command);
  } catch (e) {
    console.error("[channel-status]", e);
    await conn.sendMessage(m.chat, { react: { text: "❌", key: m.key } }).catch(() => {});
    return m.reply(`❌ *حدث خطأ:*\n${e.message || e}`);
  }
};

handler.before = async function (m) {
  const txt = (m.text || "").trim();
  if (!/^\d+$/.test(txt)) return false;

  const userKey = `${m.chat}:${m.sender}`;
  const token = latestUserToken.get(userKey);
  if (!token) return false;

  const session = pendingSessions.get(token);
  if (!session) return false;

  const index = Number(txt) - 1;
  if (index < 0 || index >= session.channels.length) return false;

  await publishToChannel(this, m, session, index);
  return true;
};

handler.help = ["حالة_قناة [نص / رد على صورة أو فيديو أو صوت]"];
handler.tags = ["owner"];
handler.command = /^(حالة_قناة|حاله_قناه|ستوري_قناة|chstatus|nlstatus)$/i;
handler.owner = true;

export default handler;
