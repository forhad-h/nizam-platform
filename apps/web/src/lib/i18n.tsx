"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { dirOf, LOCALES, translate, type Locale, type MessageKey } from "./messages";

export { clockTime, dateOnly, dateTime, dirOf, LOCALE_NAMES, LOCALES, timeAgo, translate, untranslated, type Locale, type MessageKey } from "./messages";

/**
 * Languages (Plan 18): English, and Arabic laid out right to left. The
 * operator picks one in the sidebar; the choice is kept on the device and sets
 * the page's `lang` and `dir`, so the layout (written with logical start/end
 * spacing) mirrors. Strings not yet translated fall back to English. The
 * Arabic wording should be reviewed by a native speaker before operational use.
 */
const STORAGE = "nizam-locale";
const CHANGED = "nizam-locale-changed";
const isLocale = (v: unknown): v is Locale => (LOCALES as readonly unknown[]).includes(v);
const keptLocale = (): Locale => {
  try {
    const kept = window.localStorage.getItem(STORAGE);
    return isLocale(kept) ? kept : "en";
  } catch {
    return "en";
  }
};
const subscribeLocale = (onChange: () => void) => {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
};

interface I18n {
  locale: Locale;
  setLocale(locale: Locale): void;
  t(key: MessageKey, vars?: Record<string, string | number>): string;
}

const I18nContext = createContext<I18n>({ locale: "en", setLocale: () => {}, t: (k, v) => translate("en", k, v) });

export function I18nProvider({ children }: { children: ReactNode }) {
  // The server renders English; the kept choice applies once in the browser, without a mismatch.
  const locale = useSyncExternalStore(subscribeLocale, keptLocale, () => "en" as Locale);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dirOf(locale);
  }, [locale]);
  const setLocale = useCallback((next: Locale) => {
    try {
      window.localStorage.setItem(STORAGE, next);
    } catch {
      // Storage blocked: the choice can't be kept.
    }
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  const value = useMemo<I18n>(() => ({ locale, setLocale, t: (key, vars) => translate(locale, key, vars) }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export const useI18n = () => useContext(I18nContext);
