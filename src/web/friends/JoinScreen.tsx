import { useState } from "react";
import { ArrowLeft, Delete } from "lucide-react";
import { t } from "../i18n/t.js";
import { Button } from "../ui/Button.js";
import { IconButton } from "../ui/IconButton.js";
import type { FriendsError } from "./client.js";

export function JoinScreen({
  onBack,
  onLookup,
  error,
  reconnecting,
}: {
  onBack: () => void;
  onLookup: (code: string) => void;
  error?: FriendsError;
  reconnecting?: boolean;
}) {
  const [digits, setDigits] = useState("");
  const add = (n: number) => {
    const next = digits + n;
    if (next.length === 6) {
      setDigits("");
      onLookup(next);
    } else setDigits(next);
  };
  return (
    <main className="pp-app pp-hero pp-friend-gate">
      <IconButton
        className="pp-friend-start__home"
        label={t("friends.back")}
        onPress={onBack}
      >
        <ArrowLeft aria-hidden="true" />
      </IconButton>
      <h1>{t("friends.enterCode")}</h1>
      <p>{t("friends.codePrompt")}</p>
      <div className="pp-friend-code" aria-label={t("friends.inviteCode")}>
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className={i === digits.length ? "is-next" : undefined}>
            {digits[i] ?? "·"}
          </span>
        ))}
      </div>
      {error && (
        <p role="alert">
          {t(
            error.status === 429
              ? "friends.tooManyTries"
              : error.status === 409
                ? "friends.codeUsed"
                : error.status === 404
                  ? "friends.codeInvalid"
                  : "friends.error",
          )}
        </p>
      )}
      {reconnecting && <p role="status">{t("friends.reconnecting")}</p>}
      <div className="pp-friend-keypad">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
          <Button kind="secondary" key={n} onPress={() => add(n)}>
            {n}
          </Button>
        ))}
        <span />
        <Button kind="secondary" onPress={() => add(0)}>
          0
        </Button>
        <IconButton
          label={t("friends.delete")}
          onPress={() => setDigits(digits.slice(0, -1))}
        >
          <Delete aria-hidden="true" />
        </IconButton>
      </div>
    </main>
  );
}
