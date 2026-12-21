import type { Messages } from "./messages";
import { isLanguage, isTheme, languages, themes } from "./preferences";
import type { Preferences } from "./preferences";

export function PreferencesPanel({
  copy,
  preferences,
  storageAvailable,
  onChange,
}: {
  copy: Messages;
  preferences: Preferences;
  storageAvailable: boolean;
  onChange: (preferences: Preferences) => void;
}) {
  return (
    <div className="preferences">
      <h1>{copy.settings}</h1>
      <label className="preferences__row">
        <span>{copy.theme}</span>
        <select id="theme-select" value={preferences.theme} onChange={(event) => {
          const theme = event.currentTarget.value;
          if (isTheme(theme)) onChange({ ...preferences, theme });
        }}>
          {themes.map((theme) => <option value={theme} key={theme}>{copy.themes[theme]}</option>)}
        </select>
      </label>
      <label className="preferences__row">
        <span>{copy.language}</span>
        <select id="language-select" value={preferences.language} onChange={(event) => {
          const language = event.currentTarget.value;
          if (isLanguage(language)) onChange({ ...preferences, language });
        }}>
          {languages.map((language) => (
            <option value={language} key={language} lang={language === "system" ? undefined : language}>
              {copy.languages[language]}
            </option>
          ))}
        </select>
      </label>
      {!storageAvailable && <p className="preferences__notice" role="status">{copy.saveError}</p>}
    </div>
  );
}
