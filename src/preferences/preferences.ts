export const themes = ["system", "light", "dark"] as const;
export const languages = ["system", "zh-CN", "en"] as const;

export type Theme = (typeof themes)[number];
export type Language = (typeof languages)[number];
export type Locale = Exclude<Language, "system">;

export type Preferences = {
  theme: Theme;
  language: Language;
};

const storageKey = "serialflow.preferences.v1";
const defaults: Preferences = { theme: "system", language: "system" };

export function isTheme(value: unknown): value is Theme {
  return themes.some((theme) => theme === value);
}

export function isLanguage(value: unknown): value is Language {
  return languages.some((language) => language === value);
}

export function loadPreferences(): Preferences {
  try {
    const stored = localStorage.getItem(storageKey);
    const parsed: unknown = stored === null ? null : JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null) return defaults;

    // Validate fields independently so a stale value cannot discard a valid preference.
    return {
      theme: "theme" in parsed && isTheme(parsed.theme) ? parsed.theme : defaults.theme,
      language: "language" in parsed && isLanguage(parsed.language) ? parsed.language : defaults.language,
    };
  } catch {
    return defaults;
  }
}

export function savePreferences(preferences: Preferences): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(preferences));
    return true;
  } catch {
    return false;
  }
}

export function getSystemLocale(): Locale {
  return navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}
