import { AVAILABLE_LOCALES, setLocale } from "../i18n/locale.js";
import { t } from "../i18n/t.js";
import { useLocale } from "../i18n/useLocale.js";

export function LocalePicker() {
  const locale = useLocale();
  if (AVAILABLE_LOCALES.length < 2) return null;
  return (
    <div className="pp-segment" role="group" aria-label={t("locale.pick")}>
      {AVAILABLE_LOCALES.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={locale === option}
          onClick={() => setLocale(option)}
        >
          {t(`locale.${option}`)}
        </button>
      ))}
    </div>
  );
}
