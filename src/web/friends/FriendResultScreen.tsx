import { Eye, Home } from "lucide-react";
import type { GameView } from "../../shared/friends/types.js";
import { t } from "../i18n/t.js";
import { Pip } from "../screens/Pip.js";
import { ProfileAvatar } from "../screens/ProfileScreens.js";
import { Button } from "../ui/index.js";
import { friendOutcome } from "./friendOutcome.js";

export function FriendResultScreen({
  view,
  onHome,
  onRematch,
  onReview,
  rematch,
  gone,
  reconnecting,
}: {
  view: GameView;
  onHome: () => void;
  onRematch: () => void;
  onReview: () => void;
  rematch: "idle" | "waiting" | "received" | "asking" | "starting";
  gone: boolean;
  reconnecting: boolean;
}) {
  const own = view.animals[view.you];
  const other = view.animals[view.you === "w" ? "b" : "w"];
  const outcome = friendOutcome(view);
  if (!view.result || !own || !other || !outcome) return null;
  const otherName = t(`library.avatar.${other}`);
  const won = view.result.winner === view.you;
  const draw = view.result.winner === "draw";
  const { heading, line } = outcome;
  return (
    <main className="pp-app pp-friend-result">
      <div className="pp-friend-result__card">
        <div className="pp-friend-versus">
          <div>
            <ProfileAvatar avatar={other} />
            <span>{otherName}</span>
          </div>
          <span>{t("friends.versus")}</span>
          <div>
            <ProfileAvatar avatar={own} />
            <span>{t("friends.you")}</span>
          </div>
        </div>
        <h1>{heading}</h1>
        <p>{line}</p>
        <Pip
          mood={draw ? "happy" : won ? "cheering" : "encouraging"}
          className="pp-friend-result__pip"
        />
        <Button
          appearance="reward"
          className="pp-friend-result__review"
          onPress={onReview}
        >
          <Eye aria-hidden="true" />
          {t("friends.review")}
        </Button>
        {gone || view.otherLeft ? (
          <p>{t("friends.wentHome", { animal: otherName })}</p>
        ) : rematch === "received" || rematch === "starting" ? (
          <p>{t("friends.wantsRematch", { animal: otherName })}</p>
        ) : null}
        {reconnecting && <p>{t("friends.reconnecting")}</p>}
        <div className="pp-friend-result__actions">
          {!gone &&
            !view.otherLeft &&
            (rematch === "waiting" ? (
              <div className="pp-friend-share__waiting" role="status">
                <span className="pp-friend-share__dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>{t("friends.waiting", { animal: otherName })}</span>
              </div>
            ) : (
              <Button
                onPress={onRematch}
                disabled={rematch === "asking" || rematch === "starting"}
              >
                {t("friends.playAgain")}
              </Button>
            ))}
          <Button kind="plain" onPress={onHome}>
            <Home aria-hidden="true" />
            {t("friends.home")}
          </Button>
        </div>
      </div>
    </main>
  );
}
