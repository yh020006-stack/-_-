import axios from "axios";
import { generateWAMessageFromContent, prepareWAMessageMedia } from "@whiskeysockets/baileys";

const API_BASE = "https://2b.exrproto.com/api";
const API_KEY = "free_bot_2026";

let handler = async (m, { conn, text, usedPrefix, command }) => {
  if (!text) {
    return m.reply(`اكتب اسم الشخصية أو الأنمي بعد الأمر.\nمثال: *${usedPrefix + command} chainsaw man*`);
  }

  await m.reply("⏳ جاري البحث وتجهيز فيديوهات الإيديت...");

  try {
    const query = /edit|ايديت/i.test(text) ? text : `${text} edit`;
    const { data: searchRes } = await axios.get(
      `${API_BASE}/tiktok-search/public?q=${encodeURIComponent(query)}&limit=5&api_key=${API_KEY}`
    );

    if (!searchRes?.status || !searchRes.results?.length) {
      return m.reply("❌ مفيش نتايج للبحث ده.");
    }

    const cards = [];

    for (const item of searchRes.results.slice(0, 5)) {
      try {
        const { data: dlRes } = await axios.get(
          `${API_BASE}/tiktok/public?url=${encodeURIComponent(item.url)}&type=video&api_key=${API_KEY}`
        );

        const videoUrl = dlRes?.fileKey
          ? `${API_BASE}/tiktok/download?file=${dlRes.fileKey}`
          : (dlRes?.video || dlRes?.url || dlRes?.data?.play || null);

        if (!videoUrl) continue;

        const media = await prepareWAMessageMedia(
          { video: { url: videoUrl } },
          { upload: conn.waUploadToServer }
        );

        const title = (item.title || "TikTok Edit").slice(0, 80);
        const views = item.stats?.views ? item.stats.views.toLocaleString() : "0";

        cards.push({
          header: {
            title: title,
            hasMediaAttachment: true,
            videoMessage: media.videoMessage
          },
          body: {
            text: `👤 ${item.author?.nickname || item.author?.username || "TikTok"}\n👁️ ${views} مشاهدة`
          },
          footer: {
            text: "𝑺𝑵𝑶𝑶𝑷𝒀 • Edit Search"
          },
          nativeFlowMessage: {
            buttons: [
              {
                name: "cta_url",
                buttonParamsJson: JSON.stringify({
                  display_text: "فتح على تيك توك",
                  url: item.url
                })
              }
            ]
          }
        });
      } catch (e) {
        console.error("Skip video:", e.message);
      }
    }

    if (!cards.length) {
      return m.reply("❌ فشل تحميل الفيديوهات، جرّب تاني.");
    }

    const msg = generateWAMessageFromContent(
      m.chat,
      {
        viewOnceMessage: {
          message: {
            interactiveMessage: {
              body: { text: `🎬 نتايج إيديت: *${text}*` },
              footer: { text: `تم العثور على ${cards.length} فيديوهات` },
              carouselMessage: { cards }
            }
          }
        }
      },
      { quoted: m }
    );

    await conn.relayMessage(m.chat, msg.message, { messageId: msg.key.id });
  } catch (err) {
    console.error(err);
    m.reply(`❌ حصل خطأ: ${err.message}`);
  }
};

handler.help = ["ايديت <اسم>"];
handler.tags = ["search", "downloader"];
handler.command = /^(ايديت|edit)$/i;

export default handler;
