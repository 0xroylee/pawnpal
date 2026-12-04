import type { GameView } from "../../shared/friends/types.js";
import { t } from "../i18n/t.js";

export function friendOutcome(view: GameView) {
  const result = view.result;
  const other = view.animals[view.you === "w" ? "b" : "w"];
  if (!result || !other) return undefined;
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
  return { heading, line };
}
