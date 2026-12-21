import { useEffect, useLayoutEffect, useState } from "react";
import { messages } from "./preferences/messages";
import { getSystemLocale, loadPreferences, savePreferences } from "./preferences/preferences";
import type { Preferences } from "./preferences/preferences";
import { Workbench } from "./workbench/Workbench";

export function App() {
  const [preferences, setPreferences] = useState(loadPreferences);
  const [systemLocale, setSystemLocale] = useState(getSystemLocale);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const locale = preferences.language === "system" ? systemLocale : preferences.language;

  useEffect(() => {
    function updateLocale() {
      setSystemLocale(getSystemLocale());
    }
    window.addEventListener("languagechange", updateLocale);
    updateLocale();
    return () => window.removeEventListener("languagechange", updateLocale);
  }, []);

  useLayoutEffect(() => {
    // Apply the root attributes before paint so labels and native controls agree.
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = preferences.theme;
  }, [locale, preferences.theme]);

  function updatePreferences(next: Preferences) {
    setPreferences(next);
    setStorageAvailable(savePreferences(next));
  }

  return (
    <Workbench
      copy={messages[locale]}
      preferences={preferences}
      storageAvailable={storageAvailable}
      onPreferencesChange={updatePreferences}
    />
  );
}
