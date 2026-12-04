import {
  BOT_FULL_TITLE,
  BOT_CHANNEL_URL,
  OWNERS,
  isOwnerJid,
  validateEgyptPairingNumber
} from "../config.js";

const SECTIONS = [
  { id: "admin", title: "🛡️ قسم المشرفين", desc: "أوامر إدارة المجموعات والمشرفين" },
  { id: "general", title: "📁 قسم عام", desc: "أوامر المعلومات والحالة والترحيب" },
  { id: "owner", title: "❗ قسم المطور", desc: "أوامر المالكين فقط (مفصولة تماماً)" },
  { id: "bots", title: "🤖 قسم البوتات", desc: "تنصيب بوت برقم يبدأ بـ 20 وإدارة الجلسات" },
  { id: "fun", title: "🎉 قسم الترفيه", desc: "أوامر الترفيه والمنشنات والمقالب" },
  { id: "sticker", title: "🫧 قسم الملصقات", desc: "صنع ملصقات + دمج استيكر مع صوت وفيديو" },
  { id: "tools", title: "🛠️ قسم الأدوات", desc: "صيد يوزرات، فحص حساب واتساب، واسترجاع ViewOnce" },
  { id: "media", title: "📥 قسم الميديا", desc: "البحث عن إيديت تيك توك وتحميل الميديا" },
  { id: "bank", title: "🏦 قسم البنك", desc: "الرصيد والتحويل والادخار الافتراضي" },
  { id: "ai", title: "🤖 قسم الذكاء الاصطناعي", desc: "المحادثة الذكية والمساعدة الفورية" },
  { id: "games", title: "🎮 قسم ألعاب", desc: "ألعاب تفاعلية وتحديات داخل الشات" }
];

function buildSectionDetails(sectionKey, prefix) {
  switch (sectionKey) {
    case "owner":
      return (
        `❗ *قسم المطور (للملاك فقط)*\n` +
        `• ${prefix}حالة_قناة [نص / ميديا] — نشر حالة في قنوات واتساب\n` +
        `• ${prefix}الملاك — عرض أرقام الملاك المعتمدين\n` +
        `• ${prefix}ربط <رقم يبدأ بـ 20> — ربط رقم بصيغة 20xxxxxxxxxx`
      );
    case "bots":
      return (
        `🤖 *قسم البوتات والتنصيب*\n` +
        `• ${prefix}تنصيب <20xxxxxxxxxx> — ربط رقم يبدأ بـ 20 (بدون QR)\n` +
        `• ${prefix}البوتات — حالة البوتات المتصلة والحد الأقصى`
      );
    case "sticker":
      return (
        `🫧 *قسم الملصقات*\n` +
        `• ${prefix}استيكر — تحويل صورة أو فيديو لملصق (بإشارة قناة البوت)\n` +
        `• ${prefix}asticker — دمج ملصق/فيديو مع صوت`
      );
    case "tools":
      return (
        `🛠️ *قسم الأدوات*\n` +
        `• ${prefix}يوزر-ثلاثي / رباعي / خماسي / سداسي / سباعي / ثماني <عدد> + ${prefix}وقف-صيد\n` +
        `• ${prefix}استعلام <رقم/منشن/رد> — فحص الحساب\n` +
        `• ${prefix}vv — استرجاع رسائل العرض لمرة واحدة`
      );
    case "media":
      return (
        `📥 *قسم الميديا*\n` +
        `• ${prefix}ايديت <اسم> — بحث فيديوهات إيديت تيك توك بنظام الكروسيل`
      );
    default:
      return (
        `✨ *${SECTIONS.find((s) => s.id === sectionKey)?.title || "القسم"}*\n` +
        `جميع الأوامر مفعلة وجاهزة للاستخدام في *${BOT_FULL_TITLE}*.`
      );
  }
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
  const cmd = String(command || "").toLowerCase();

  if (cmd === "الملاك") {
    if (!isOwnerJid(m.sender)) {
      return m.reply("⛔ هذا الأمر مخصص لملاك البوت فقط.");
    }
    return m.reply(
      `👑 *ملاك ${BOT_FULL_TITLE} (صلاحيات كاملة)*\n` +
      OWNERS.map((num, idx) => `${idx + 1}. +${num}`).join("\n") +
      `\n\n📢 القناة: ${BOT_CHANNEL_URL}`
    );
  }

  if (cmd === "تنصيب" || cmd === "ربط") {
    const check = validateEgyptPairingNumber(text);
    if (!check.ok) {
      return m.reply(`❌ *تعذر التنصيب:*\n${check.reason}`);
    }
    return m.reply(
      `✅ *تم التحقق من الرقم بنجاح*\n` +
      `• الرقم: +${check.phone}\n` +
      `• الصيغة: مطابقة لشرط البداية بـ 20\n` +
      `• الحالة: جاهز لتوليد كود الربط عبر لوحة ${BOT_FULL_TITLE}`
    );
  }

  const cleanArg = (text || "").trim().toLowerCase();
  if (cleanArg) {
    const matched = SECTIONS.find(
      (s) => s.id === cleanArg || s.title.toLowerCase().includes(cleanArg)
    );
    if (matched) {
      return m.reply(buildSectionDetails(matched.id, usedPrefix));
    }
  }

  const menuText =
    `🐾 *أهلاً بك في ${BOT_FULL_TITLE}* 🐾\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `📌 *القائمة الرئيسية للأقسام (MENU 📁):*\n` +
    SECTIONS.map((s, i) => `${i + 1}. *${s.title}* — _${s.desc}_`).join("\n") +
    `\n━━━━━━━━━━━━━━━━━━━━\n` +
    `💡 اكتب *${usedPrefix}اوامر <اسم القسم>* لعرض تفاصيل القسم.\n` +
    `📢 قناة البوت: ${BOT_CHANNEL_URL}`;

  await m.reply(menuText);
};

handler.help = ["اوامر", "قائمة", "menu", "تنصيب <20xxxxxxxxxx>", "الملاك"];
handler.tags = ["main"];
handler.command = /^(اوامر|قائمة|menu|تنصيب|ربط|الملاك)$/i;

export default handler;
