/**
 * The app's messages in each language (Plan 18), and how to fill them in.
 * Used by the I18nProvider in i18n.tsx.
 */
export const LOCALES = ["en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", ar: "العربية" };
export const dirOf = (locale: Locale): "ltr" | "rtl" => (locale === "ar" ? "rtl" : "ltr");

const en = {
  "app.name": "Nizam",
  "app.tagline": "operational map",
  "signin.prompt": "Sign in with your operator account to join the shared map.",
  "signin.expired": "Your session has ended. Sign in again to rejoin the map.",
  "signin.button": "Sign in",
  "signin.redirecting": "Redirecting…",
  "session.checking": "Checking your session…",
  "link.live": "Live",
  "link.syncing": "Syncing",
  "link.connecting": "Connecting",
  "link.offline": "Offline",
  "offline.start": "No network: working from what this device kept. Live aircraft, alerts and plan decisions come back with the connection.",
  "offline.copy": "Showing the map as kept on this device.",
  "offline.edits.one": "1 edit waits here and will be sent when the connection is back.",
  "offline.edits.many": "{count} edits wait here and will be sent when the connection is back.",
  "offline.edits.none": "Edits you make are kept here and sent when the connection is back.",
  "section.operators": "Operators ({count})",
  "section.draw": "Draw",
  "section.annotations": "Annotations ({count})",
  "section.coas": "Courses of action ({count})",
  "section.compare": "Compare plans",
  "section.reviews": "After-action reviews ({count})",
  "section.supervision": "Supervision",
  "section.air": "Air picture",
  "section.alerts": "Alerts ({count})",
  "section.hazards": "Hazards",
  "room.classification": "room {level}",
  "signout": "Sign out",
  "language": "Language",
} as const;
export type MessageKey = keyof typeof en;

const ar: Partial<Record<MessageKey, string>> = {
  "app.name": "نظام",
  "app.tagline": "الخريطة العملياتية",
  "signin.prompt": "سجّل الدخول بحساب المشغّل للانضمام إلى الخريطة المشتركة.",
  "signin.expired": "انتهت جلستك. سجّل الدخول مرة أخرى للعودة إلى الخريطة.",
  "signin.button": "تسجيل الدخول",
  "signin.redirecting": "جارٍ التحويل…",
  "session.checking": "جارٍ التحقق من جلستك…",
  "link.live": "مباشر",
  "link.syncing": "جارٍ المزامنة",
  "link.connecting": "جارٍ الاتصال",
  "link.offline": "غير متصل",
  "offline.start": "لا توجد شبكة: العمل مما حفظه هذا الجهاز. تعود الطائرات المباشرة والتنبيهات وقرارات الخطط مع عودة الاتصال.",
  "offline.copy": "تُعرض الخريطة كما حُفظت على هذا الجهاز.",
  "offline.edits.one": "تعديل واحد ينتظر هنا وسيُرسل عند عودة الاتصال.",
  "offline.edits.many": "{count} تعديلات تنتظر هنا وستُرسل عند عودة الاتصال.",
  "offline.edits.none": "تُحفظ تعديلاتك هنا وتُرسل عند عودة الاتصال.",
  "section.operators": "المشغّلون ({count})",
  "section.draw": "الرسم",
  "section.annotations": "التعليقات على الخريطة ({count})",
  "section.coas": "مسارات العمل ({count})",
  "section.compare": "مقارنة الخطط",
  "section.reviews": "مراجعات ما بعد العمل ({count})",
  "section.supervision": "الإشراف",
  "section.air": "الصورة الجوية",
  "section.alerts": "التنبيهات ({count})",
  "section.hazards": "المخاطر",
  "room.classification": "تصنيف الغرفة {level}",
  "signout": "تسجيل الخروج",
  "language": "اللغة",
};

const MESSAGES: Record<Locale, Partial<Record<MessageKey, string>>> = { en, ar };

/** A message in a language, with {name} placeholders filled; English when it isn't translated yet. */
export function translate(locale: Locale, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const text = MESSAGES[locale][key] ?? en[key];
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

/** Every key the Arabic messages still lack, for a review. */
export const untranslated = (locale: Locale): MessageKey[] => (Object.keys(en) as MessageKey[]).filter((k) => !(k in MESSAGES[locale]));

