import { prepareWAMessageMedia } from "@whiskeysockets/baileys";
import { exec } from "child_process";
import { promisify } from "util";
import { writeFileSync, unlinkSync, existsSync, readFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { randomBytes } from "node:crypto";
import { BOT_CHANNEL_JID, BOT_CHANNEL_NAME, BOT_CHANNEL_SERVER_MSG_ID } from "../config.js";

const execAsync = promisify(exec);

let handler = async (m, { conn }) => {
  const q = m.quoted ? m.quoted : m;
  const mime = (q.msg || q).mimetype || q.mediaType || "";
  const isImage = /image/i.test(mime);
  const isVideo = /video/i.test(mime);

  if (!isImage && !isVideo) {
    return m.reply("❌ رد على **صورة** أو **فيديو قصير** بالأمر `.s` أو `.استيكر`");
  }

  await conn.sendMessage(m.chat, { react: { text: "⏳", key: m.key } }).catch(() => {});
  const id = `${Date.now()}_${randomBytes(3).toString("hex")}`;
  const inPath = join(tmpdir(), `stk_in_${id}.${isVideo ? "mp4" : "jpg"}`);
  const outPath = join(tmpdir(), `stk_out_${id}.webp`);

  try {
    const buf = await q.download();
    if (!buf?.length) throw new Error("فشل تحميل الميديا");
    writeFileSync(inPath, buf);

    const vf = "scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000";
    const cmd = isVideo
      ? `ffmpeg -y -i "${inPath}" -vf "fps=12,${vf}" -c:v libwebp -lossless 0 -compression_level 5 -q:v 40 -loop 0 -preset default -an -t 10 "${outPath}"`
      : `ffmpeg -y -i "${inPath}" -vf "${vf}" -c:v libwebp -lossless 0 -compression_level 5 -q:v 75 -preset default "${outPath}"`;

    await execAsync(cmd, { timeout: 60000 });
    const webpBuf = readFileSync(outPath);

    const media = await prepareWAMessageMedia(
      { sticker: webpBuf, isAnimated: isVideo },
      { upload: conn.waUploadToServer }
    );

    const jid = BOT_CHANNEL_JID || conn?.channelJid || "";
    const channelCtx = jid
      ? {
          isForwarded: true,
          forwardingScore: 999,
          forwardedNewsletterMessageInfo: {
            newsletterJid: jid,
            newsletterName: BOT_CHANNEL_NAME,
            serverMessageId: BOT_CHANNEL_SERVER_MSG_ID
          }
        }
      : {};

    await conn.relayMessage(
      m.chat,
      {
        ...media,
        stickerMessage: {
          ...media.stickerMessage,
          ...(Object.keys(channelCtx).length ? { contextInfo: channelCtx } : {})
        }
      },
      { quoted: m }
    );

    await conn.sendMessage(m.chat, { react: { text: "✅", key: m.key } }).catch(() => {});
  } catch (e) {
    await conn.sendMessage(m.chat, { react: { text: "❌", key: m.key } }).catch(() => {});
    m.reply(`❌ تعذر إنشاء الاستيكر: ${e.message || e}`);
  } finally {
    try { if (existsSync(inPath)) unlinkSync(inPath); } catch {}
    try { if (existsSync(outPath)) unlinkSync(outPath); } catch {}
  }
};

handler.help = ["استيكر", "s"];
handler.tags = ["sticker"];
handler.command = /^(استيكر|ملصق|s|sticker)$/i;

export default handler;
