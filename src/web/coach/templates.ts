import type { Color } from "chess.js";
import messages from "../i18n/en.json";
import { choose, type Nonempty, type Slot } from "./chooser/index.js";
import { messagesFor } from "../i18n/messages.js";
import type { Locale } from "../i18n/locale.js";
import type {
  CoachFact,
  CoachMode,
  FactKind,
  PieceRef,
} from "../../shared/coach/types.ts";

export type MessageKey = keyof typeof messages & string;
export type TemplateKind = FactKind | "noFact";
export type HintTemplateMode = "hint1" | "hint2" | "hint3";
export type TemplateMode = CoachMode | HintTemplateMode | "late";
export type MessageParams = {
  piece?: string;
  attacker?: string;
  betterPiece?: string;
  target?: string;
  mateIn?: string;
};
export type MessageKeyOptions = { escape?: boolean; promotion?: boolean };
export type VariantHistory = Record<string, readonly MessageKey[]>;

const PIECE_MESSAGE_KEYS: Record<PieceRef["type"], MessageKey> = {
  p: "piece.pawn",
  n: "piece.knight",
  b: "piece.bishop",
  r: "piece.rook",
  q: "piece.queen",
  k: "piece.king",
};

export function messageKeys(
  kind: TemplateKind,
  mode: TemplateMode,
  options: MessageKeyOptions = {},
): MessageKey[] {
  let prefix: string;
  if (kind === "missed-fork" && mode === "reveal" && options.promotion)
    prefix = "coach.missed-fork.promotionReveal.";
  else if (mode === "hint1") prefix = "hint.tier1.";
  else if (mode === "hint2") {
    prefix = kind === "noFact" ? "hint.tier2.generic." : `hint.tier2.${kind}.`;
  } else if (mode === "hint3") prefix = "hint.tier3.";
  else if (mode === "late") {
    prefix = kind === "noFact" ? "coach.noFact.late." : `coach.${kind}.late.`;
  } else if (mode === "reveal" && options.escape) {
    prefix = "coach.reveal.escape.";
  } else if (kind === "noFact" && mode === "explain") {
    prefix = "coach.noFact.explain.";
  } else if (kind === "noFact" && mode === "nudge") {
    prefix = "coach.noFact.nudge.";
  } else if (kind === "noFact" && mode === "reveal") {
    prefix = "coach.reveal.generic.";
  } else if (kind === "noFact" && mode === "praise") {
    prefix = "coach.noFact.praise.";
  } else if (kind !== "noFact") {
    prefix = `coach.${kind}.${mode}.`;
  } else {
    return [];
  }

  return (Object.keys(messages) as MessageKey[])
    .filter((key) => key.startsWith(prefix))
    .sort(compareVariantKeys);
}

export function factParams(
  fact: CoachFact | undefined,
  kidColor: Color,
  locale: Locale,
  playedMoveUci?: string,
): MessageParams {
  if (!fact) return {};
  const kidPiece =
    (fact.subject?.color === kidColor ? fact.subject : undefined) ??
    fact.targets?.find((piece) => piece.color === kidColor);
  const betterPiece =
    (fact.betterMover?.color === kidColor ? fact.betterMover : undefined) ??
    (fact.subject?.color === kidColor ? fact.subject : undefined) ??
    (fact.attacker?.color === kidColor ? fact.attacker : undefined);
  const target = fact.targets?.[0];
  const betterWord = betterPiece ? pieceWord(betterPiece, locale) : undefined;
  const distinctSameType =
    fact.betterMover?.color === kidColor &&
    hasSameTypeThreatenedRole(fact, fact.betterMover) &&
    !betterMoverIsThreatenedPiece(fact, playedMoveUci, kidColor);

  return {
    ...(kidPiece ? { piece: pieceWord(kidPiece, locale) } : {}),
    ...(fact.attacker ? { attacker: pieceWord(fact.attacker, locale) } : {}),
    ...(betterWord
      ? {
          betterPiece: distinctSameType
            ? messagesFor(locale)["coach.piece.other"].replace(
                "{piece}",
                betterWord,
              )
            : betterWord,
        }
      : {}),
    ...(target ? { target: pieceWord(target, locale) } : {}),
    ...(fact.mateIn
      ? { mateIn: messagesFor(locale)[countKey(fact.mateIn)] }
      : {}),
  };
}

export type RenderInput = {
  kind: TemplateKind;
  mode: TemplateMode;
  fact?: CoachFact;
  params?: Partial<MessageParams>;
  playedMoveUci?: string;
  kidColor: Color;
  locale: Locale;
};

export function renderMessage(
  input: RenderInput & {
    ply: number;
    history?: VariantHistory;
  },
): { key: MessageKey; text: string; history: VariantHistory } {
  const { keys, params } = resolvedMessage(input);
  const filledSlots = new Set(
    Object.entries(params)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key as Slot),
  );
  const group = keys[0]!.replace(/\.\d+$/, "");
  const history = input.history ?? {};
  const recent = history[group] ?? [];
  const key = choose({
    candidates: keys as unknown as Nonempty<MessageKey>,
    filledSlots,
    recent,
    ply: input.ply,
  });
  return {
    key,
    text: formatKey(input, key, params),
    history: { ...history, [group]: [...recent, key].slice(-2) },
  };
}

function resolvedMessage(input: RenderInput) {
  const escape =
    input.mode === "reveal" &&
    (input.kind === "hanging-piece" ||
      input.kind === "allowed-fork" ||
      input.kind === "threat") &&
    betterMoverIsThreatenedPiece(
      input.fact,
      input.playedMoveUci,
      input.kidColor,
    );
  const promotion = missedForkPromotion(input);
  const keys = messageKeys(input.kind, input.mode, {
    escape,
    promotion: Boolean(promotion),
  });
  const params = mergedParams(input);
  if (promotion) {
    if (input.mode === "nudge" || input.mode === "hint2") delete params.piece;
    else if (input.mode !== "hint1" && input.mode !== "hint3")
      params.piece = messagesFor(input.locale)[PIECE_MESSAGE_KEYS[promotion]];
  }
  if (!keys.length)
    throw new Error(
      `No coach message variants for ${input.kind}.${input.mode}`,
    );
  return { keys, params };
}

export function messageChoices(input: RenderInput) {
  const { keys, params } = resolvedMessage(input);
  return {
    candidates: keys as unknown as Nonempty<MessageKey>,
    filledSlots: Object.entries(params)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key as Slot),
    choices: keys.map((key) => ({ key, text: formatKey(input, key, params) })),
  };
}

function missedForkPromotion(
  input: RenderInput,
): "q" | "r" | "b" | "n" | undefined {
  const fact = input.fact;
  if (
    input.kind !== "missed-fork" ||
    fact?.kind !== "missed-fork" ||
    fact.betterMover?.type !== "p" ||
    fact.betterMover.color !== input.kidColor
  )
    return;
  const promotion = fact.betterMoveUci?.match(
    /^[a-h][27][a-h][18]([qrbn])$/,
  )?.[1];
  return promotion === "q" ||
    promotion === "r" ||
    promotion === "b" ||
    promotion === "n"
    ? promotion
    : undefined;
}

export function formatMessage(input: RenderInput & { key?: MessageKey }): {
  key: MessageKey;
  text: string;
} {
  const escape =
    input.mode === "reveal" &&
    betterMoverIsThreatenedPiece(
      input.fact,
      input.playedMoveUci,
      input.kidColor,
    );
  const key = input.key ?? messageKeys(input.kind, input.mode, { escape })[0];
  if (!key)
    throw new Error(
      `No coach message variants for ${input.kind}.${input.mode}`,
    );
  return { key, text: formatKey(input, key) };
}

function mergedParams(input: RenderInput): MessageParams {
  return {
    ...factParams(
      input.fact,
      input.kidColor,
      input.locale,
      input.playedMoveUci,
    ),
    ...input.params,
  };
}

function formatKey(
  input: RenderInput,
  key: MessageKey,
  params = mergedParams(input),
): string {
  const localized = messagesFor(input.locale);
  return localized[key].replace(
    /\{(piece|attacker|betterPiece|target|mateIn)\}/g,
    (_placeholder, name: keyof MessageParams) =>
      params[name] ?? localized["coach.piece.generic"],
  );
}

export function betterMoverIsThreatenedPiece(
  fact: CoachFact | undefined,
  playedMoveUci: string | undefined,
  kidColor: Color,
): boolean {
  const mover = fact?.betterMover;
  if (!fact || !mover || mover.color !== kidColor) return false;
  const targets = [fact.subject, ...(fact.targets ?? [])].filter(
    (piece) => piece?.color === kidColor,
  );
  const from = playedMoveUci?.slice(0, 2);
  const to = playedMoveUci?.slice(2, 4);
  return targets.some(
    (target) =>
      target?.type === mover.type &&
      target.color === mover.color &&
      (target.square === mover.square ||
        (from === mover.square && to === target.square)),
  );
}

function hasSameTypeThreatenedRole(fact: CoachFact, mover: PieceRef): boolean {
  return [fact.subject, ...(fact.targets ?? [])].some(
    (target) => target?.type === mover.type && target.color === mover.color,
  );
}

const COUNT_KEYS = {
  1: "coach.count.1",
  2: "coach.count.2",
  3: "coach.count.3",
} as const satisfies Record<1 | 2 | 3, MessageKey>;

function countKey(value: number): MessageKey {
  return value === 1 || value === 2 || value === 3
    ? COUNT_KEYS[value]
    : "coach.count.more";
}

export function pieceWord(piece: PieceRef, locale: Locale): string {
  return messagesFor(locale)[PIECE_MESSAGE_KEYS[piece.type]];
}

function compareVariantKeys(left: MessageKey, right: MessageKey): number {
  return (
    Number(left.match(/\.(\d+)$/)?.[1]) - Number(right.match(/\.(\d+)$/)?.[1])
  );
}
