import { useEffect, useState } from "react";
import { Check, Copy, Play } from "lucide-react";
import { t, type MessageKey } from "../src/web/i18n/t.js";
import { Button, ButtonGroup } from "../src/web/ui/index.js";
import { Pip } from "../src/web/screens/Pip.js";
import { LocalePicker } from "../src/web/screens/LocalePicker.js";
import { useLocale } from "../src/web/i18n/useLocale.js";

const installCommand = "npx pawnpal";
const repositoryUrl = "https://github.com/0xroylee/pawnpal";
const features: MessageKey[] = [
  "site.features.levels",
  "site.features.grades",
  "site.features.pip",
  "site.features.rewards",
  "site.features.readAloud",
  "site.features.noTyping",
];
const privacy: MessageKey[] = [
  "site.privacy.noAccount",
  "site.privacy.demo",
  "site.privacy.app",
  "site.privacy.host",
  "site.privacy.friends",
  "site.privacy.friendsKeeps",
];
const licenses: Array<{ href: string; label: MessageKey }> = [
  { href: "/licenses/LICENSE.txt", label: "site.credits.license" },
  { href: "/licenses/THIRD_PARTY_NOTICES.txt", label: "site.credits.notices" },
  { href: "/licenses/horsey/LICENSE.md", label: "site.credits.horseyLicense" },
  { href: "/licenses/nunito/OFL-Nunito.txt", label: "site.credits.nunito" },
];

export function Landing() {
  useLocale();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    // The browser looks for the #install target before React renders it.
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);
  const copy = () =>
    navigator.clipboard.writeText(installCommand).then(
      () => setCopied(true),
      () => undefined,
    );
  return (
    <main className="pp-app pp-landing">
      <section className="pp-landing__hero" aria-labelledby="site-title">
        <div className="pp-landing__hero-top">
          <LocalePicker />
          <Pip mood="happy" className="pp-landing__pip" />
        </div>
        <h1 id="site-title">{t("site.heading")}</h1>
        <p className="pp-landing__tagline">{t("site.tagline")}</p>
        <p className="pp-landing__lead">{t("site.lead")}</p>
        <ButtonGroup align="center" className="pp-landing__actions">
          <Button size="hero" to="/play/">
            <Play aria-hidden="true" />
            {t("site.try")}
          </Button>
          <Button kind="secondary" to="#install">
            {t("site.getIt")}
          </Button>
        </ButtonGroup>
        <p className="pp-landing__note">{t("site.tryNote")}</p>
      </section>
      <section className="pp-landing__section" aria-labelledby="site-features">
        <h2 id="site-features">{t("site.features.title")}</h2>
        <p>{t("site.features.audience")}</p>
        <ul className="pp-landing__features">
          {features.map((key) => (
            <li className="pp-card" key={key}>
              {t(key)}
            </li>
          ))}
        </ul>
      </section>
      <section
        id="install"
        className="pp-landing__section pp-card"
        aria-labelledby="site-install"
      >
        <h2 id="site-install">{t("site.install.title")}</h2>
        <p>{t("site.install.lead")}</p>
        <div className="pp-landing__command">
          <code>{installCommand}</code>
          <Button kind="secondary" size="compact" onPress={() => void copy()}>
            {copied ? (
              <Check aria-hidden="true" />
            ) : (
              <Copy aria-hidden="true" />
            )}
            {t(copied ? "site.install.copied" : "site.install.copy")}
          </Button>
        </div>
        <p>{t("site.install.requirements")}</p>
        <p>{t("site.install.more")}</p>
      </section>
      <section className="pp-landing__section" aria-labelledby="site-privacy">
        <h2 id="site-privacy">{t("site.privacy.title")}</h2>
        <ul className="pp-landing__list">
          {privacy.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ul>
      </section>
      <section className="pp-landing__section" aria-labelledby="site-credits">
        <h2 id="site-credits">{t("site.credits.title")}</h2>
        <p>{t("site.credits.software")}</p>
        <p>{t("site.credits.horsey")}</p>
        <ul className="pp-landing__links">
          <li>
            <a href={repositoryUrl} rel="noreferrer">
              {t("site.credits.source")}
            </a>
          </li>
          {licenses.map(({ href, label }) => (
            <li key={href}>
              <a href={href}>{t(label)}</a>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
