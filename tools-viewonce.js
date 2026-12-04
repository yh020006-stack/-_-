import {
  downloadMediaMessage,
  downloadContentFromMessage,
  normalizeMessageContent
} from "@whiskeysockets/baileys";
import pino from "pino";

const silentLogger = pino({ level: "silent" });

function unwrapViewOnce(message) {
  let cur = message;
  let viewOnce = false;

  for (let i = 0; i < 6 && cur; i++) {
    const vo =
      cur.viewOnceMessage ||
      cur.viewOnceMessageV2 ||
      cur.viewOnceMessageV2Extension;
    if (vo?.message) {
      viewOnce = true;
      cur = vo.message;
      continue;
    }
    const wrap = cur.ephemeralMessage || cur.documentWithCaptionMessage;
    if (wrap?.message) {
      cur = wrap.message;
      continue;
    }
    break;
  }

  const type = cur?.imageMessage
    ? "image"
    : cur?.videoMessage
      ? "video"
      : cur?.audioMessage
        ? "audio"
        : null;

  const media = type ? cur[`${type}Message`] : null;
  if (media?.viewOnce) viewOnce = true;

  return { cur, type, media, viewOnce };
}

let handler = async (m, { conn }) => {
  const notes = [];
  try {
    const ownMsg = normalizeMessageContent(m.message) || m.message || {};
    const ctx =
      Object.values(ownMsg).find(
        (v) => v && typeof v === "object" && v.contextInfo?.stanzaId
      )?.contextInfo || m.msg?.contextInfo;

    if (!ctx?.stanzaId) {
      return m.reply("❌ رد على صورة أو فيديو أو فويس (عرض لمرة واحدة) بالأمر `.vv`");
    }

    const key = {
      remoteJid: m.chat,
      id: ctx.stanzaId,
      ...(ctx.participant ? { participant: ctx.participant } : {}),
      ...(m.key?.remoteJidAlt ? { remoteJidAlt: m.key.remoteJidAlt } : {})
    };

    const storedOriginal =
      typeof global.getStoredWAMessage === "function"
        ? global.getStoredWAMessage(key)
        : null;

    const sources = [
      ["original copy", storedOriginal],
      ["quoted copy", ctx.quotedMessage || m.quoted?.message]
    ].filter(([, msg]) => Boolean(msg));

    if (!sources.length) {
      return m.reply("❌ مفيش نسخة من الرسالة دي في ذاكرة البوت (غالباً اتبعتت قبل ما البوت يشتغل).");
    }

    let buffer = null;
    let found = null;

    for (const [label, source] of sources) {
      const u = unwrapViewOnce(source);
      if (!u.type || !u.media) {
        notes.push(`${label}: لا توجد ميديا`);
        continue;
      }

      notes.push(
        `${label}: ${u.type}${u.viewOnce ? " (view-once)" : ""}, mediaKey ${u.media.mediaKey ? "yes" : "NO"}, directPath ${u.media.directPath ? "yes" : "NO"}`
      );

      try {
        buffer = await downloadMediaMessage(
          { key, message: u.cur },
          "buffer",
          {},
          {
            logger: silentLogger,
            reuploadRequest: (msg) => conn.updateMediaMessage(msg)
          }
        );
      } catch (e1) {
        notes.push(`${label} downloadMediaMessage error: ${e1?.message || e1}`);
        try {
          const stream = await downloadContentFromMessage(u.media, u.type);
          const chunks = [];
          for await (const chunk of stream) chunks.push(chunk);
          buffer = Buffer.concat(chunks);
        } catch (e2) {
          notes.push(`${label} fallback error: ${e2?.message || e2}`);
          buffer = null;
        }
      }

      if (Buffer.isBuffer(buffer) && buffer.length > 0) {
        found = u;
        break;
      }
      buffer = null;
    }

    if (!found || !buffer) {
      throw new Error("تعذر تحميل الميديا");
    }

    const caption = found.media.caption || "";

    if (found.type === "image") {
      await conn.sendMessage(
        m.chat,
        { image: buffer, caption, mimetype: found.media.mimetype || "image/jpeg" },
        { quoted: m }
      );
    } else if (found.type === "video") {
      await conn.sendMessage(
        m.chat,
        { video: buffer, caption, mimetype: found.media.mimetype || "video/mp4" },
        { quoted: m }
      );
    } else {
      await conn.sendMessage(
        m.chat,
        {
          audio: buffer,
          mimetype: found.media.mimetype || "audio/ogg; codecs=opus",
          ptt: Boolean(found.media.ptt)
        },
        { quoted: m }
      );
    }
  } catch (error) {
    console.error("[VV ERROR]", error);
    await m.reply(
      `❌ فشل استرجاع الميديا: ${error?.message || error}\n\n🔎 التفاصيل:\n${notes.join("\n") || "(لا يوجد)"}\n\n💡 رد على الرسالة قبل ما تفتحها على موبايلك.`
    );
  }
};

handler.help = ["vv", "vo", "viewonce", "rvo"];
handler.tags = ["tools"];
handler.command = /^(vv|vo|viewonce|viewmedia|rvo)$/i;

export default handler;
