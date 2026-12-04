import { useState } from "react";
import { ArrowLeft, Delete } from "lucide-react";
import { t } from "../i18n/t.js";
import { Button } from "../ui/Button.js";
import type { FriendsError } from "./client.js";
import { IconButton } from "../ui/IconButton.js";

export function GrownUpCheck({
  first,
  second,
  onBack,
  onCorrect,
  error,
  reconnecting,
}: {
  first: number;
  second: number;
  onBack: () => void;
  onCorrect: () => void;
  error?: FriendsError;
  reconnecting?: boolean;
}) {
  const [answer, setAnswer] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const digit = (value: number) => {
    if (submitted && !error) return;
    const next = answer + value;
    if (next.length === 2) {
      setAnswer("");
      if (Number(next) === first * second) {
        setSubmitted(true);
        onCorrect();
      }
    } else setAnswer(next);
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
      <h1>{t("friends.grownUpsOnly")}</h1>
      <p>{t("friends.grownUpPrompt")}</p>
      {error && <p role="alert">{t("friends.error")}</p>}
      {reconnecting && <p role="status">{t("friends.reconnecting")}</p>}
      <div className="pp-friend-gate__card">
        <div className="pp-friend-gate__question">
          {t("friends.question", { first, second })}
        </div>
        <div className="pp-friend-gate__answer" aria-live="polite">
          {answer.padEnd(2, "_")}
        </div>
        <div className="pp-friend-keypad">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
            <Button
              kind="secondary"
              key={n}
              disabled={submitted && !error}
              onPress={() => digit(n)}
            >
              {n}
            </Button>
          ))}
          <span />
          <Button
            kind="secondary"
            disabled={submitted && !error}
            onPress={() => digit(0)}
          >
            0
          </Button>
          <IconButton
            label={t("friends.delete")}
            disabled={submitted && !error}
            onPress={() => setAnswer(answer.slice(0, -1))}
          >
            <Delete aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </main>
  );
}
