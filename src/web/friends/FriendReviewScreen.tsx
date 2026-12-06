import { Chess } from "chess.js";
import type { MoveAnalysis } from "../../shared/coach/types.js";
import type { GameView } from "../../shared/friends/types.js";
import type { GameState } from "../../shared/game/types.js";
import { initialGame } from "../game/reducer.js";
import { ReviewScreen } from "../screens/ReviewScreen.js";
import { friendOutcome } from "./friendOutcome.js";

export function FriendReviewScreen({
  view,
  analyses,
  onDone,
  onHome,
}: {
  view: GameView;
  analyses: Record<string, unknown>;
  onDone: () => void;
  onHome: () => void;
}) {
  const chess = new Chess();
  const history = view.moves.map((uci) => {
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci[4],
    });
    return {
      uci,
      san: move.san,
      from: move.from,
      to: move.to,
      color: move.color,
    };
  });
  const stored = analyses[String(view.round)];
  const entries =
    typeof stored === "object" && stored !== null ? Object.entries(stored) : [];
  const grades = Object.fromEntries(
    entries.filter(([, value]) => value !== null && typeof value === "object"),
  ) as Record<number, MoveAnalysis>;
  const state: GameState = {
    ...initialGame(),
    phase: "over",
    fen: view.fen,
    kidColor: view.you,
    history,
    analyses: grades,
  };
  const incomplete = history.some(
    (move, index) => move.color === view.you && !grades[index + 1],
  );
  return (
    <ReviewScreen
      state={state}
      outcome={friendOutcome(view)}
      stars={null}
      voiceOn={false}
      ownMovesOnly
      incomplete={incomplete}
      onDone={onDone}
      onHome={onHome}
    />
  );
}
