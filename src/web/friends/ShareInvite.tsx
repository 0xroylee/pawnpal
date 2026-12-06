import { Fragment, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { t } from "../i18n/t.js";
import { Pip } from "../screens/Pip.js";
import { Button } from "../ui/Button.js";
import { IconButton } from "../ui/IconButton.js";

export function ShareInvite({
  code,
  gone,
  reconnecting,
  error,
  onCancel,
}: {
  code: string;
  gone: boolean;
  reconnecting: boolean;
  error: boolean;
  onCancel: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const grouped = `${code.slice(0, 3)} ${code.slice(3)}`;
  const share = async () => {
    const url = new URL("/play/", window.location.origin);
    url.searchParams.set("invite", code);
    if (typeof navigator.share === "function") {
      await navigator
        .share({
          url: url.href,
          text: t("friends.shareText", { code: grouped }),
        })
        .catch(() => undefined);
    } else {
      try {
        await navigator.clipboard.writeText(url.href);
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 2000);
      } catch {
        /* The code remains available to read aloud. */
      }
    }
  };
  if (gone)
    return (
      <main className="pp-app pp-hero pp-friend-share">
        <p role="alert">{t("friends.inviteExpired")}</p>
        <Button onPress={onCancel}>{t("friends.play")}</Button>
      </main>
    );
  return (
    <main className="pp-app pp-hero pp-friend-share">
      <IconButton
        className="pp-friend-share__cancel"
        label={t("friends.cancel")}
        onPress={onCancel}
      >
        <X aria-hidden="true" />
      </IconButton>
      <Pip mood="happy" className="pp-friend-start__pip" />
      <h1>{t("friends.inviteReady")}</h1>
      <div className="pp-friend-share__card">
        <p>{t("friends.inviteCode")}</p>
        <div
          className="pp-friend-share__code pp-friend-code"
          aria-label={grouped}
        >
          {code.split("").map((digit, index) => (
            <Fragment key={index}>
              {index === 3 && " "}
              <span>{digit}</span>
            </Fragment>
          ))}
        </div>
        <Button size="hero" onPress={() => void share()}>
          {t(
            typeof navigator.share === "function"
              ? "friends.shareInvite"
              : copied
                ? "friends.copied"
                : "friends.copyLink",
          )}
        </Button>
      </div>
      <div className="pp-friend-share__waiting" role="status">
        <span className="pp-friend-share__dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        {t("friends.waitingForFriend")}
      </div>
      {error && <p role="alert">{t("friends.error")}</p>}
      {reconnecting && <p role="status">{t("friends.reconnecting")}</p>}
    </main>
  );
}
