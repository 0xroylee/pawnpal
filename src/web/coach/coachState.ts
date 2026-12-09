import { Chess, type Color, type Square } from "chess.js";
import { messagesFor } from "../i18n/messages.js";
import type { Locale } from "../i18n/locale.js";
import {
  isCoachedGrade,
  type EngineLine,
  type FactKind,
  type CoachFact,
  type RephraseReason,
  type MoveAnalysis,
} from "../../shared/coach/types.js";
import {
  annotationsFor,
  annotationsForHeld,
  type BoardAnnotations,
  type BetterMove,
} from "./annotations.js";
import { buildContext, runDetectors } from "./detectors/index.js";
import { selectFact } from "./detectors/priority.js";
import { pieceAt } from "./boardQueries.js";
import {
  renderMessage,
  formatMessage,
  pieceWord,
  type VariantHistory,
} from "./templates.js";

export type CoachGrade = "great" | "good" | "oops" | "bigoops";
export type CoachPip =
  "happy" | "thinking" | "surprised" | "cheering" | "encouraging";
export type CoachMessageMode =
  "nudge" | "explain" | "reveal" | "praise" | "hint1" | "hint2" | "hint3";

export type CoachMessage = {
  text: string;
  reference: string;
  mode: CoachMessageMode;
  kind?: FactKind;
  fact?: CoachFact;
  source?: "llm" | "template";
  reason?: RephraseReason;
  grade?: CoachGrade;
  pip: CoachPip;
  late?: boolean;
};

export type CoachState = {
  message?: CoachMessage;
  annotations: BoardAnnotations;
  lastPraisePly: number;
  variantHistory: VariantHistory;
};

export type CoachEvent =
  | { type: "GRADED"; analysis: MoveAnalysis }
  | { type: "NUDGE" | "REVEAL"; analysis: MoveAnalysis }
  | {
      type: "HINT";
      tier: 1 | 2 | 3;
      lines?: EngineLine[];
      fen: string;
      ply: number;
    }
  | { type: "KID_MOVED" }
  | { type: "OPPONENT_MOVED" }
  | { type: "DISMISS" }
  | { type: "PRAISE_EXPIRED" }
  | { type: "NEW_GAME" };

export type CoachDependencies = {
  kidColor: Color;
  locale: Locale;
};

const EMPTY_ANNOTATIONS: BoardAnnotations = {
  danger: [],
  hint: [],
  arrows: [],
};

export const initialCoachState: CoachState = {
  annotations: EMPTY_ANNOTATIONS,
  lastPraisePly: Number.NEGATIVE_INFINITY,
  variantHistory: {},
};

export function coachReducer(
  state: CoachState,
  event: CoachEvent,
  deps: CoachDependencies,
): CoachState {
  switch (event.type) {
    case "GRADED":
      return gradedState(state, event.analysis, deps);
    case "NUDGE":
      return nudgeState(state, event.analysis, deps);
    case "REVEAL":
      return revealState(state, event.analysis, deps);
    case "HINT":
      return hintState(state, event, deps);
    case "KID_MOVED":
    case "DISMISS":
      return {
        ...state,
        message: undefined,
        annotations: emptyAnnotations(),
      };
    case "OPPONENT_MOVED":
      return { ...state, annotations: emptyAnnotations() };
    case "PRAISE_EXPIRED":
      return state.message?.mode === "praise"
        ? { ...state, message: undefined }
        : state;
    case "NEW_GAME":
      return initialCoachState;
  }
}

function nudgeState(
  state: CoachState,
  analysis: MoveAnalysis,
  deps: CoachDependencies,
): CoachState {
  const fact = selectFact(analysis.facts);
  const nudge = renderMessage({
    kind: fact?.kind ?? "noFact",
    mode: "nudge",
    fact,
    history: state.variantHistory,
    ply: analysis.ply,
    ...deps,
  });
  const { danger } = annotationsForHeld(
    fact,
    positionAfterMove(analysis),
    deps.kidColor,
  );
  return {
    ...state,
    message: {
      text: nudge.text,
      reference: formatMessage({
        kind: fact?.kind ?? "noFact",
        mode: "nudge",
        fact,
        kidColor: deps.kidColor,
        locale: "en",
      }).text,
      mode: "nudge",
      kind: fact?.kind,
      ...(fact ? { fact } : {}),
      grade: analysis.grade === "mistake" ? "oops" : "bigoops",
      pip: analysis.grade === "blunder" ? "surprised" : "encouraging",
    },
    annotations: { ...EMPTY_ANNOTATIONS, danger },
    variantHistory: nudge.history!,
  };
}

function revealState(
  state: CoachState,
  analysis: MoveAnalysis,
  deps: CoachDependencies,
): CoachState {
  const fact = selectFact(analysis.facts);
  const best = analysis.linesBefore[0];
  const explanation = renderMessage({
    kind: fact?.kind ?? "noFact",
    mode: "late",
    fact,
    history: state.variantHistory,
    ply: analysis.ply,
    ...deps,
  });
  const revealFact = fact?.betterMoveUci === best?.uci ? fact : undefined;
  const reveal = renderMessage({
    kind: revealFact?.kind ?? "noFact",
    mode: "reveal",
    fact: revealFact,
    playedMoveUci: analysis.moveUci,
    history: explanation.history!,
    ply: analysis.ply,
    ...deps,
  });
  return {
    ...state,
    message: {
      text: `${explanation.text} ${reveal.text}`,
      reference: `${formatMessage({ kind: fact?.kind ?? "noFact", mode: "late", fact, kidColor: deps.kidColor, locale: "en" }).text} ${formatMessage({ kind: revealFact?.kind ?? "noFact", mode: "reveal", fact: revealFact, playedMoveUci: analysis.moveUci, kidColor: deps.kidColor, locale: "en" }).text}`,
      mode: "reveal",
      kind: fact?.kind,
      ...(revealFact ? { fact: revealFact } : {}),
      pip: "encouraging",
    },
    annotations: annotationsFor(undefined, "hint3", moveFromUci(best?.uci)),
    variantHistory: reveal.history!,
  };
}

function gradedState(
  state: CoachState,
  analysis: MoveAnalysis,
  deps: CoachDependencies,
): CoachState {
  const fact = selectFact(analysis.facts);

  if (isCoachedGrade(analysis.grade)) {
    const kind = fact?.kind ?? "noFact";
    const explain = renderMessage({
      kind,
      mode: analysis.late ? "late" : "explain",
      fact,
      history: state.variantHistory,
      ply: analysis.ply,
      kidColor: deps.kidColor,
      locale: deps.locale,
    });

    if (analysis.late) {
      return {
        ...state,
        message: {
          text: explain.text,
          reference: formatMessage({
            kind,
            mode: analysis.late ? "late" : "explain",
            fact,
            kidColor: deps.kidColor,
            locale: "en",
          }).text,
          mode: "explain",
          ...(fact ? { kind: fact.kind, fact } : {}),
          grade: analysis.grade === "mistake" ? "oops" : "bigoops",
          pip: "surprised",
          late: true,
        },
        annotations: emptyAnnotations(),
        variantHistory: explain.history!,
      };
    }

    return {
      ...state,
      message: {
        text: explain.text,
        reference: formatMessage({
          kind,
          mode: "explain",
          fact,
          kidColor: deps.kidColor,
          locale: "en",
        }).text,
        mode: "explain",
        ...(fact ? { kind: fact.kind, fact } : {}),
        grade: analysis.grade === "mistake" ? "oops" : "bigoops",
        pip: "surprised",
      },
      annotations: annotationsForHeld(
        fact,
        positionAfterMove(analysis),
        deps.kidColor,
      ),
      variantHistory: explain.history!,
    };
  }

  if (
    !analysis.late &&
    analysis.attempts?.length &&
    !analysis.attempts.some((attempt) => attempt.revealed)
  ) {
    return {
      ...state,
      message: {
        text: messagesFor(deps.locale)["coach.retryBetter"],
        reference: messagesFor("en")["coach.retryBetter"],
        mode: "praise",
        grade: "good",
        pip: "cheering",
      },
      annotations: emptyAnnotations(),
      lastPraisePly: analysis.ply,
    };
  }

  if (analysis.isOnlyMove && analysis.ply - state.lastPraisePly >= 5) {
    const praiseFact = analysis.facts.find(
      (candidate) => candidate.kind === "played-fork",
    );
    const praise = renderMessage({
      kind: praiseFact?.kind ?? "noFact",
      mode: "praise",
      fact: praiseFact,
      history: state.variantHistory,
      ply: analysis.ply,
      kidColor: deps.kidColor,
      locale: deps.locale,
    });
    return {
      ...state,
      message: {
        text: praise.text,
        reference: formatMessage({
          kind: praiseFact?.kind ?? "noFact",
          mode: "praise",
          fact: praiseFact,
          kidColor: deps.kidColor,
          locale: "en",
        }).text,
        mode: "praise",
        ...(praiseFact ? { kind: praiseFact.kind, fact: praiseFact } : {}),
        grade: "great",
        pip: "cheering",
      },
      annotations: emptyAnnotations(),
      lastPraisePly: analysis.ply,
      variantHistory: praise.history!,
    };
  }

  return {
    ...state,
    message: undefined,
    annotations: emptyAnnotations(),
  };
}

function hintState(
  state: CoachState,
  event: Extract<CoachEvent, { type: "HINT" }>,
  deps: CoachDependencies,
): CoachState {
  const bestLine = event.lines?.[0];
  const better = moveFromUci(bestLine?.uci);
  if (!bestLine || !better) {
    return {
      ...state,
      annotations: emptyAnnotations(),
      message: {
        text: messagesFor(deps.locale)["coach.thinking"],
        reference: messagesFor("en")["coach.thinking"],
        mode: `hint${event.tier}`,
        pip: "thinking",
      },
    };
  }

  const facts = runDetectors(
    buildContext({
      analysis: { fen: event.fen, lines: event.lines ?? [] },
      kidColor: deps.kidColor,
    }),
  );
  const fact = selectFact(facts);
  const messageMode = `hint${event.tier}` as const;
  const templateFact = event.tier === 2 ? fact : undefined;
  const kind = event.tier === 2 ? (fact?.kind ?? "noFact") : "noFact";
  const movingPiece =
    event.tier === 1 ? pieceAt(event.fen, better.from as Square) : undefined;
  const hint = renderMessage({
    kind,
    mode: messageMode,
    fact: templateFact,
    params: movingPiece
      ? { piece: pieceWord(movingPiece, deps.locale) }
      : undefined,
    history: state.variantHistory,
    ply: event.ply,
    kidColor: deps.kidColor,
    locale: deps.locale,
  });

  return {
    ...state,
    message: {
      text: hint.text,
      reference: formatMessage({
        kind,
        mode: messageMode,
        fact: templateFact,
        params: movingPiece
          ? { piece: pieceWord(movingPiece, "en") }
          : undefined,
        kidColor: deps.kidColor,
        locale: "en",
      }).text,
      mode: messageMode,
      ...(templateFact ? { kind: templateFact.kind, fact: templateFact } : {}),
      pip: "encouraging",
    },
    annotations: annotationsFor(undefined, messageMode, better),
    variantHistory: hint.history!,
  };
}

function moveFromUci(uci: string | undefined): BetterMove | undefined {
  if (!uci || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return undefined;
  return { from: uci.slice(0, 2), to: uci.slice(2, 4) };
}

function positionAfterMove(analysis: MoveAnalysis): string {
  const move = moveFromUci(analysis.moveUci);
  if (!move) return analysis.fenBefore;
  const chess = new Chess(analysis.fenBefore);
  chess.move({
    from: move.from as Square,
    to: move.to as Square,
    ...(analysis.moveUci[4]
      ? { promotion: analysis.moveUci[4] as "q" | "r" | "b" | "n" }
      : {}),
  });
  return chess.fen();
}

function emptyAnnotations(): BoardAnnotations {
  return { danger: [], hint: [], arrows: [] };
}
