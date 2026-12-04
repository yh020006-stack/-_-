export const BOT_NAME = "𝑺𝑵𝑶𝑶𝑷𝒀";
export const BOT_FULL_TITLE = "𝑺𝑵𝑶𝑶𝑷𝒀 🐾 BOT";
export const BOT_FOOTER = "𝑺𝑵𝑶𝑶𝑷𝒀 • WHATSAPP BOT";
export const PREFIX = ".";
export const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 50);

// الملاك بصلاحيات كاملة ومفصولة تماماً عن المستخدمين العاديين
export const OWNERS = [
  "201140554100", // يوسف
  "201123785198"  // الصديق
];

export const OWNER_JIDS = new Set(OWNERS.map((n) => `${n}@s.whatsapp.net`));

// شرط التنصيب / الربط: يبدأ بـ 20
export const PAIRING_PREFIX = "20";
export const PAIRING_REGEX = /^20\d{8,13}$/;

// قناة البوت (لإظهار شارة إعادة التوجيه من القناة على الاستيكرات دون نشر استيكرات داخل القناة)
export const BOT_CHANNEL_URL = "https://whatsapp.com/channel/0029Vb9gBRl3WHTTN2NMD336";
export const BOT_CHANNEL_INVITE_CODE = "0029Vb9gBRl3WHTTN2NMD336";
export const BOT_CHANNEL_JID = process.env.BOT_CHANNEL_JID || "";
export const BOT_CHANNEL_NAME = process.env.BOT_CHANNEL_NAME || "𝑺𝑵𝑶𝑶𝑷𝒀 CHANNEL";
export const BOT_CHANNEL_SERVER_MSG_ID = Number(process.env.BOT_CHANNEL_SERVER_MSG_ID || 1);

export function isOwnerJid(jid = "") {
  const clean = String(jid).split("@")[0].split(":")[0];
  return OWNERS.includes(clean) || OWNER_JIDS.has(jid);
}

export function validateEgyptPairingNumber(rawInput = "") {
  const digits = String(rawInput).replace(/[^0-9]/g, "");
  if (!digits.startsWith("20")) {
    return {
      ok: false,
      reason: "يجب أن يبدأ الرقم بكود الدولة 20 (مثال: 201140554100)"
    };
  }
  if (!PAIRING_REGEX.test(digits)) {
    return {
      ok: false,
      reason: "صيغة الرقم غير صحيحة، تأكد من كتابة الرقم كاملاً بالصيغة 20xxxxxxxxxx"
    };
  }
  return { ok: true, phone: digits, jid: `${digits}@s.whatsapp.net` };
}
