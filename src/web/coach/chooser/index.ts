import messages from "../../i18n/en.json";
import type { MessageKey } from "../templates.js";

export type Nonempty<T> = readonly [T, ...T[]];
export type Slot = "piece" | "attacker" | "betterPiece" | "target" | "mateIn";

export type ChoiceInput = {
  candidates: Nonempty<MessageKey>;
  filledSlots: ReadonlySet<Slot>;
  recent: readonly MessageKey[];
  ply: number;
};

export function remainingCandidates(input: ChoiceInput): MessageKey[] {
  if (!Number.isInteger(input.ply) || input.ply < 0) {
    throw new Error("Ply must be a nonnegative integer");
  }
  const eligible = input.candidates.filter((key) =>
    [
      ...messages[key].matchAll(
        /\{(piece|attacker|betterPiece|target|mateIn)\}/g,
      ),
    ].every((match) => input.filledSlots.has(match[1] as Slot)),
  );
  let remaining = eligible.length ? eligible : [...input.candidates];
  const group = input.candidates[0].replace(/\.\d+$/, "");
  for (const key of input.recent.slice(-2).reverse()) {
    if (key.replace(/\.\d+$/, "") === group && remaining.length > 1) {
      remaining = remaining.filter((candidate) => candidate !== key);
    }
  }
  return remaining;
}

export function choose(input: ChoiceInput): MessageKey {
  const remaining = remainingCandidates(input);
  return remaining[input.ply % remaining.length]!;
}
