import { useEffect, useRef } from "react";
import { Chess } from "chess.js";
import { Volume2, VolumeX } from "lucide-react";
import type { GameView } from "../../shared/friends/types.js";
import { Board } from "../board/Board.js";
import { t } from "../i18n/t.js";
import { GameLayout } from "../screens/GameScreen.js";
import { Pip } from "../screens/Pip.js";
import { ProfileAvatar } from "../screens/ProfileScreens.js";
import { selectMoveSound, type Sounds } from "../sound/sounds.js";
import { IconButton } from "../ui/IconButton.js";

export function FriendGameScreen({
  view,
  optimisticFen,
  reconnecting,
  gone,
  sounds,
  muted,
  onToggleSound,
  onMove,
}: {
  view: GameView;
  optimisticFen?: string;
  reconnecting: boolean;
  gone: boolean;
  sounds: Sounds;
  muted: boolean;
  onToggleSound: () => void;
  onMove: (uci: string) => void;
}) {
  const lastPlayed = useRef({ round: view.round, count: view.moves.length });
  useEffect(() => {
    if (
      lastPlayed.current.round !== view.round ||
      lastPlayed.current.count > view.moves.length
    )
      lastPlayed.current = { round: view.round, count: 0 };
    const chess = new Chess();
    for (const [index, uci] of view.moves.entries()) {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4],
      });
      if (index >= lastPlayed.current.count)
        sounds.play(
          selectMoveSound({
            isGameOver:
              chess.isGameOver() ||
              (index === view.moves.length - 1 && view.status === "over"),
            givesCheck: chess.isCheck(),
            isCapture: Boolean(move.captured),
          }),
        );
    }
    lastPlayed.current.count = view.moves.length;
  }, [sounds, view.moves, view.round, view.status]);
  const chess = new Chess(optimisticFen ?? view.fen);
  const lastUci = view.moves.at(-1);
  const lastMove = lastUci
    ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) }
    : undefined;
  const checkSquare = chess.isCheck()
    ? chess
        .board()
        .flat()
        .find((piece) => piece?.type === "k" && piece.color === chess.turn())
        ?.square
    : undefined;
  const own = view.animals[view.you];
  const other = view.animals[view.you === "w" ? "b" : "w"];
  if (!own || !other) return null;
  const ownName = t(`library.avatar.${own}`);
  const otherName = t(`library.avatar.${other}`);
  const kidTurn =
    view.status === "playing" &&
    view.turn === view.you &&
    !optimisticFen &&
    !gone;
  const status = gone
    ? t("friends.wentHome", { animal: otherName })
    : reconnecting
      ? t("friends.reconnecting")
      : kidTurn
        ? t("friends.yourMove")
        : t("friends.thinking", { animal: otherName });
  const opponent = (place: "top" | "board") => (
    <div className={`pp-player pp-game__opponent pp-game__opponent--${place}`}>
      <ProfileAvatar avatar={other} />
      <span className="pp-player__name">{otherName}</span>
    </div>
  );
  return (
    <main
      className="pp-app pp-game pp-friend-game"
      style={{ paddingBottom: "var(--pp-safe-bottom)" }}
    >
      <header className="pp-game__topbar">
        <span /> <h1 className="pp-game__title">{t("friends.play")}</h1>
        {opponent("top")}
        <div className="pp-game__actions">
          <IconButton
            label={muted ? t("game.soundUnmute") : t("game.soundMute")}
            onPress={onToggleSound}
          >
            {muted ? (
              <VolumeX aria-hidden="true" />
            ) : (
              <Volume2 aria-hidden="true" />
            )}
          </IconButton>
        </div>
      </header>
      <GameLayout>
        <section className="pp-game__board-column">
          {opponent("board")}
          <Board
            fen={optimisticFen ?? view.fen}
            lastMove={lastMove}
            checkSquare={checkSquare}
            orientation={view.you === "w" ? "white" : "black"}
            interactive={kidTurn}
            onMove={({ from, to, promotion }) => {
              const chess = new Chess();
              for (const uci of view.moves)
                chess.move({
                  from: uci.slice(0, 2),
                  to: uci.slice(2, 4),
                  promotion: uci[4],
                });
              const move = chess.move({ from, to, promotion });
              sounds.play(
                selectMoveSound({
                  isGameOver: chess.isGameOver(),
                  givesCheck: chess.isCheck(),
                  isCapture: Boolean(move.captured),
                }),
              );
              lastPlayed.current = {
                round: view.round,
                count: view.moves.length + 1,
              };
              onMove(`${from}${to}${promotion ?? ""}`);
            }}
          />
          <div className="pp-player pp-game__kid">
            <ProfileAvatar avatar={own} />
            <span className="pp-player__name">
              {t("friends.animalYou", { animal: ownName })}
            </span>
          </div>
        </section>
        <aside className="pp-game__side-column">
          <div className="pp-game__coach pp-friend-strip">
            <Pip mood={kidTurn ? "happy" : "thinking"} />
            <span role="status">{status}</span>
          </div>
        </aside>
      </GameLayout>
    </main>
  );
}
