import { describe, expect, it } from "vitest";
import { finalizeFact, type FactKind } from "../../shared/coach/types.js";
import messages from "../i18n/en.json";
import { factParams, messageKeys, renderMessage } from "./templates.js";

const kinds: FactKind[] = [
  "allowed-mate",
  "missed-mate",
  "hanging-piece",
  "allowed-fork",
  "missed-capture",
  "missed-fork",
  "threat",
  "played-fork",
];

describe("coach templates", () => {
  it("lists available variants for every fact and hint mode", () => {
    for (const kind of kinds) {
      for (const mode of [
        "nudge",
        "explain",
        "reveal",
        "praise",
        "late",
      ] as const) {
        expect(messageKeys(kind, mode).length).toBeGreaterThanOrEqual(2);
      }
      expect(messageKeys(kind, "hint2").length).toBeGreaterThanOrEqual(2);
    }
    expect(messageKeys("noFact", "explain").length).toBeGreaterThanOrEqual(2);
    expect(messageKeys("noFact", "late").length).toBeGreaterThanOrEqual(2);
    expect(messageKeys("noFact", "praise").length).toBeGreaterThanOrEqual(2);
    expect(messageKeys("noFact", "reveal").length).toBeGreaterThanOrEqual(2);
    expect(messageKeys("noFact", "hint1").length).toBeGreaterThanOrEqual(2);
    expect(messageKeys("noFact", "hint3").length).toBeGreaterThanOrEqual(2);
  });

  it("renders piece words from the role fields", () => {
    const fact = finalizeFact({
      kind: "hanging-piece",
      subject: { type: "n", color: "w", square: "f3" },
      attacker: { type: "r", color: "b", square: "f8" },
      threatMoveSan: "Rxf3",
      threatMoveUci: "f8f3",
    });

    expect(factParams(fact, "w", "en")).toEqual({
      piece: "knight",
      attacker: "rook",
      betterPiece: "knight",
    });
    const message = renderMessage({
      locale: "en",
      kind: fact.kind,
      mode: "explain",
      fact,
      ply: 0,
      kidColor: "w",
    });
    expect(message.text).toContain("knight");
    expect(message.text).toContain("rook");
    expect(message.text).not.toMatch(/[a-h][1-8]\b/i);
    expect(message.text).not.toMatch(/\{[^}]+\}/);
  });

  it("rotates variants without repeating the same group consecutively", () => {
    const result = renderMessage({
      locale: "en",
      kind: "allowed-mate",
      mode: "reveal",
      kidColor: "w",
      params: { betterPiece: "knight" },
      history: { "coach.allowed-mate.reveal": ["coach.allowed-mate.reveal.3"] },
      ply: 2,
    });
    expect(result.key).toBe("coach.allowed-mate.reveal.1");

    const input = {
      locale: "en",
      kind: "played-fork",
      mode: "nudge",
      kidColor: "w",
      params: { piece: "knight" },
      ply: 0,
    } as const;
    const keys = messageKeys("played-fork", "nudge");
    expect(keys).toEqual([
      "coach.played-fork.nudge.1",
      "coach.played-fork.nudge.2",
    ]);
    for (const key of keys) {
      const placeholders = [...messages[key].matchAll(/\{([^}]+)\}/g)].map(
        (match) => match[1],
      );
      expect(
        placeholders.every((slot) => slot === "piece"),
        `${key} is eligible`,
      ).toBe(true);
    }
    const first = renderMessage(input);
    const second = renderMessage({ ...input, history: first.history });
    const third = renderMessage({ ...input, history: second.history });
    expect([first.key, second.key, third.key]).toEqual([
      keys[0],
      keys[1],
      keys[0],
    ]);
    expect(third.history["coach.played-fork.nudge"]).toEqual([
      keys[1],
      keys[0],
    ]);
    const other = renderMessage({
      ...input,
      mode: "explain",
      history: third.history,
    });
    expect(other.key).toBe("coach.played-fork.explain.1");
    expect(other.history["coach.played-fork.nudge"]).toEqual(
      third.history["coach.played-fork.nudge"],
    );
    expect(other.history["coach.played-fork.explain"]).toEqual([other.key]);
  });
});
