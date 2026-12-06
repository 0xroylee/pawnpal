import type { GameView } from "../../shared/friends/types.js";
import { t } from "../i18n/t.js";
import { Pip } from "../screens/Pip.js";
import { ProfileAvatar } from "../screens/ProfileScreens.js";
import { Button } from "../ui/index.js";

export function FriendResultScreen({
  view,
  onHome,
}: {
  view: GameView;
  onHome: () => void;
}) {
  const result = view.result;
  const own = view.animals[view.you];
  const other = view.animals[view.you === "w" ? "b" : "w"];
  if (!result || !own || !other) return null;
  const otherName = t(`library.avatar.${other}`);
  const won = result.winner === view.you;
  const draw = result.winner === "draw";
  const heading =
    result.reason === "checkmate"
      ? t("friends.checkmate")
      : result.reason === "timeout"
        ? won
          ? t("friends.timeOutAnimal", { animal: otherName })
          : t("friends.timeOutYou")
        : result.reason === "resign"
          ? won
            ? t("friends.animalGaveUp", { animal: otherName })
            : t("friends.youGaveUp")
          : t("friends.draw");
  const line = draw
    ? result.reason === "agreed"
      ? t("friends.agreedDraw")
      : result.reason === "stalemate"
        ? t("result.draw.stalemate")
        : result.reason === "threefold"
          ? t("result.draw.threefold")
          : result.reason === "fifty-move"
            ? t("result.draw.fifty-move")
            : t("result.draw.insufficient")
    : won
      ? t("friends.youWin")
      : t("friends.animalWins", { animal: otherName });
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
        {/* Rematch and private review actions belong here in the next unit. */}
        <Button kind="plain" onPress={onHome}>
          {t("friends.home")}
        </Button>
      </div>
    </main>
  );
}
