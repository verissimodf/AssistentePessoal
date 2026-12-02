import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { pt, type TKey } from "./locales/pt";

export type { TKey };
export type Lang = "pt" | "en" | "es";
export const LANGS: { id: Lang; label: string; speech: string }[] = [
  { id: "pt", label: "Português", speech: "pt-BR" },
  { id: "en", label: "English", speech: "en-US" },
  { id: "es", label: "Español", speech: "es-ES" },
];

type Dict = Record<TKey, string>;

const localeCache: Partial<Record<Lang, Dict>> = {
  pt,
};

const inFlightLoads: Partial<Record<Lang, Promise<Dict>>> = {};

export function isLocaleLoaded(lang: Lang): boolean {
  return Boolean(localeCache[lang]);
}

export async function loadLocale(lang: Lang): Promise<Dict> {
  if (localeCache[lang]) return localeCache[lang]!;
  if (inFlightLoads[lang]) return inFlightLoads[lang]!;

  const loader = (async (): Promise<Dict> => {
    try {
      if (lang === "en") {
        const mod = await import("./locales/en");
        localeCache.en = mod.en;
        return mod.en;
      }
      if (lang === "es") {
        const mod = await import("./locales/es");
        localeCache.es = mod.es;
        return mod.es;
      }
      return pt;
    } finally {
      delete inFlightLoads[lang];
    }
  })();

  inFlightLoads[lang] = loader;
  return loader;
}

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: (k: TKey) => string }>({
  lang: "pt",
  setLang: () => {},
  t: (k) => pt[k],
});

const VALID_LANGS = new Set<Lang>(["pt", "en", "es"]);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("pt");
  const [activeDict, setActiveDict] = useState<Dict>(pt);

  useEffect(() => {
    const saved = localStorage.getItem("jarvis.lang") as Lang | null;
    if (saved && VALID_LANGS.has(saved)) {
      setLangState(saved);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    if (lang === "pt") {
      setActiveDict(pt);
      return;
    }
    const cached = localeCache[lang];
    if (cached) {
      setActiveDict(cached);
      return;
    }
    void loadLocale(lang)
      .then((dict) => {
        if (alive) setActiveDict(dict);
      })
      .catch(() => {
        if (alive) setActiveDict(pt);
      });
    return () => {
      alive = false;
    };
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    if (!VALID_LANGS.has(l)) return;
    setLangState(l);
    localStorage.setItem("jarvis.lang", l);
    document.documentElement.lang = l;
    const cached = localeCache[l];
    if (cached) {
      setActiveDict(cached);
    }
  }, []);

  const t = useCallback((k: TKey) => activeDict[k] ?? pt[k], [activeDict]);

  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
export const speechLang = (l: Lang) => LANGS.find((x) => x.id === l)!.speech;
