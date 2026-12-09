import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { FactKind } from "../../src/shared/coach/types.ts";
import { finalizeFact } from "../../src/shared/coach/types.ts";
import {
  betterMoverIsThreatenedPiece,
  messageKeys,
  formatMessage,
} from "../../src/web/coach/templates.ts";

const messages = JSON.parse(
  await readFile(
    new URL("../../src/web/i18n/en.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;

const chineseMessages = JSON.parse(
  await readFile(
    new URL("../../src/web/i18n/zh-Hans.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;
const locales = ["en", "zh-Hans"] as const;
const messagesByLocale = { en: messages, "zh-Hans": chineseMessages };

const factKinds: FactKind[] = [
  "allowed-mate",
  "missed-mate",
  "hanging-piece",
  "allowed-fork",
  "missed-capture",
  "missed-fork",
  "threat",
  "played-fork",
];
const modes = ["nudge", "explain", "reveal", "praise", "late"];
const thirdPersonWords =
  /\b(?:he|she|him|his|her|they|them|their|player|kid|child|student)\b/i;
const blameWords =
  /\b(?:bad|terrible|stupid|dumb|awful|horrible|wrong|worst|silly|lazy|careless)\b/i;

describe("coach wording", () => {
  it("matches allowed-mate wording to the confirmed mate distance", () => {
    const fact = finalizeFact({
      kind: "allowed-mate",
      subject: { type: "k", color: "w", square: "h1" },
      attacker: { type: "r", color: "b", square: "f7" },
      mateIn: 3,
      threatMoveSan: "Rf7+",
      threatMoveUci: "f8f7",
    });

    for (const key of messageKeys(fact.kind, "explain")) {
      const rendered = formatMessage({
        locale: "en",
        kind: fact.kind,
        mode: "explain",
        fact,
        key,
        kidColor: "w",
      }).text;
      expect(rendered).toContain("three moves");
      expect(rendered).toMatch(/first move/);
      expect(rendered).not.toMatch(/next\b/i);
      expect(rendered).toContain("rook");
      const chinese = formatMessage({
        locale: "zh-Hans",
        kind: fact.kind,
        mode: "explain",
        fact,
        key,
        kidColor: "w",
      }).text;
      expect(chinese).toContain("三步");
      expect(chinese).toContain("车");
    }
  });

  it("describes forks without assuming a king is one of the targets", () => {
    const fact = finalizeFact({
      kind: "missed-fork",
      subject: { type: "n", color: "w", square: "f3" },
      targets: [
        { type: "r", color: "b", square: "e8" },
        { type: "q", color: "b", square: "d5" },
      ],
      betterMoveSan: "Nd4",
      betterMoveUci: "f3d4",
    });

    for (const mode of ["explain", "reveal", "praise"] as const) {
      for (const key of messageKeys(fact.kind, mode)) {
        const rendered = formatMessage({
          locale: "en",
          kind: fact.kind,
          mode,
          fact,
          key,
          kidColor: "w",
        }).text;
        expect(rendered).not.toMatch(/\bking\b/i);
      }
    }
  });

  it("keeps missed opportunities retrospective on the post-move board", () => {
    for (const kind of [
      "missed-mate",
      "missed-capture",
      "missed-fork",
    ] as const) {
      for (const key of messageKeys(kind, "explain")) {
        const rendered = formatMessage({
          locale: "en",
          kind,
          mode: "explain",
          kidColor: "w",
          key,
        }).text;
        expect(rendered, key).toMatch(/\b(?:had|could have|would have)\b/i);
      }
    }
  });

  it("keeps every late explanation retrospective", () => {
    for (const kind of [...factKinds, "noFact"] as const) {
      for (const key of messageKeys(kind, "late")) {
        const rendered = formatMessage({
          locale: "en",
          kind,
          mode: "late",
          kidColor: "w",
          key,
        }).text;
        expect(rendered, key).toMatch(
          /\b(?:had|could have|would have|was|were|left|gave|allowed|led|let|made|created|passed up)\b/i,
        );
        expect(rendered, key).not.toMatch(/\b(?:can|is|are)\b/i);
      }
    }
  });

  it("names the opponent's piece in the hanging-piece reveal", () => {
    const fact = finalizeFact({
      kind: "hanging-piece",
      subject: { type: "r", color: "w", square: "g3" },
      attacker: { type: "r", color: "b", square: "g8" },
      threatMoveSan: "Rxg3",
      threatMoveUci: "g8g3",
    });
    const key = "coach.hanging-piece.reveal.2" as const;

    expect(
      formatMessage({
        locale: "en",
        kind: fact.kind,
        mode: "reveal",
        fact,
        key,
        kidColor: "w",
      }).text,
    ).toContain("opponent's rook");
  });

  it("uses escape wording when the better mover is the threatened piece", () => {
    const fact = finalizeFact({
      kind: "hanging-piece",
      subject: { type: "r", color: "w", square: "g3" },
      attacker: { type: "r", color: "b", square: "g8" },
      betterMover: { type: "r", color: "w", square: "g2" },
      threatMoveUci: "g8g3",
      betterMoveUci: "g2c2",
    });
    const playedMoveUci = "g2g3";
    expect(betterMoverIsThreatenedPiece(fact, playedMoveUci, "w")).toBe(true);

    const keys = messageKeys(fact.kind, "reveal", { escape: true });
    expect(keys).toHaveLength(3);
    for (const key of keys) {
      const rendered = formatMessage({
        locale: "en",
        kind: fact.kind,
        mode: "reveal",
        fact,
        playedMoveUci,
        key,
        kidColor: "w",
      }).text;
      if (key === "coach.reveal.escape.3") {
        expect(rendered).toBe("If your rook is in danger, try this move.");
        expect(
          formatMessage({
            locale: "zh-Hans",
            kind: fact.kind,
            mode: "reveal",
            fact,
            playedMoveUci,
            key,
            kidColor: "w",
          }).text,
        ).toBe("要是你的车有危险，试试这一步。");
      } else {
        expect(rendered).toMatch(/safe square|out of danger/i);
      }
      expect(rendered).not.toMatch(/protect your rook/);
    }
  });

  it("labels a distinct same-type better mover as the other piece", () => {
    const fact = finalizeFact({
      kind: "hanging-piece",
      subject: { type: "r", color: "w", square: "h3" },
      attacker: { type: "r", color: "b", square: "h8" },
      betterMover: { type: "r", color: "w", square: "a2" },
      threatMoveUci: "h8h3",
      betterMoveUci: "a2a3",
    });
    const playedMoveUci = "b2b3";
    expect(betterMoverIsThreatenedPiece(fact, playedMoveUci, "w")).toBe(false);

    for (const key of messageKeys(fact.kind, "reveal")) {
      const rendered = formatMessage({
        locale: "en",
        kind: fact.kind,
        mode: "reveal",
        fact,
        playedMoveUci,
        key,
        kidColor: "w",
      }).text;
      expect(rendered).toContain("other rook");
      const chinese = formatMessage({
        locale: "zh-Hans",
        kind: fact.kind,
        mode: "reveal",
        fact,
        playedMoveUci,
        key,
        kidColor: "w",
      }).text;
      expect(chinese).toContain("另一个车");
    }
  });

  it("keeps coach and hint copy short, kind, and free of board coordinates", () => {
    for (const locale of locales) {
      for (const [key, text] of Object.entries(messagesByLocale[locale])) {
        if (!key.startsWith("coach.") && !key.startsWith("hint.")) continue;
        expect(text, `${locale}: ${key}`).not.toMatch(/[a-h][1-8]/i);
        expect(text, `${locale}: ${key}`).not.toMatch(/\d/);
        if (locale === "en") {
          expect(text, key).not.toMatch(thirdPersonWords);
          expect(text, key).not.toMatch(blameWords);
          for (const sentence of text.split(/[.!?]+/).filter(Boolean)) {
            expect(
              sentence.trim().split(/\s+/).length,
              `${key}: ${sentence}`,
            ).toBeLessThanOrEqual(25);
          }
        } else {
          expect(text, key).not.toMatch(/笨|蠢|糟|差|懒|粗心/u);
          expect(text, key).not.toContain("您");
          expect(text, key).not.toMatch(/[.!?,]/);
          const replacements: Record<string, string> = {
            piece: "车",
            attacker: "车",
            target: "车",
            betterPiece: "另一个车",
            mateIn: "几步",
          };
          const rendered = text.replace(
            /\{([\w.-]+)\}/g,
            (_, name: string) => replacements[name] ?? "棋子",
          );
          for (const sentence of rendered
            .split(/[。！？]|……/u)
            .filter(Boolean)) {
            expect(
              [...sentence].length,
              `${key}: ${sentence}`,
            ).toBeLessThanOrEqual(30);
          }
        }
      }
    }
  });

  it("provides variants with distinct openings and guaranteed slots", () => {
    const seven = factKinds.filter((kind) => kind !== "played-fork");
    const guaranteed: Record<string, string[]> = {
      "allowed-fork": ["piece", "attacker", "target"],
      "allowed-mate": ["piece", "betterPiece", "attacker", "mateIn"],
      "hanging-piece": ["piece", "betterPiece", "attacker"],
      "missed-capture": ["piece", "betterPiece", "target"],
      "missed-fork": ["piece", "betterPiece", "target"],
      "missed-mate": ["piece", "betterPiece", "mateIn"],
      "played-fork": ["piece", "betterPiece", "target"],
      threat: ["piece", "attacker", "target"],
      noFact: [],
      generic: [],
      escape: ["piece", "betterPiece"],
    };
    const groups: [string, number, string[]][] = [];
    for (const kind of factKinds) {
      for (const mode of modes) {
        const minimum =
          kind === "played-fork"
            ? mode === "praise"
              ? 4
              : 2
            : mode === "praise"
              ? 2
              : mode === "late"
                ? 3
                : 4;
        groups.push([`coach.${kind}.${mode}.`, minimum, guaranteed[kind]!]);
      }
      groups.push([
        `hint.tier2.${kind}.`,
        seven.includes(kind) && kind.startsWith("missed-") ? 4 : 2,
        guaranteed[kind]!,
      ]);
    }
    for (const mode of ["explain", "nudge", "late", "praise"])
      groups.push([`coach.noFact.${mode}.`, 3, []]);
    groups.push(
      ["coach.reveal.generic.", 3, []],
      ["coach.reveal.escape.", 3, guaranteed.escape!],
      ["hint.tier1.", 4, ["piece"]],
      ["hint.tier2.generic.", 4, []],
      ["hint.tier3.", 4, []],
    );
    for (const locale of locales)
      for (const [prefix, minimum, slots] of groups) {
        const keys = keysFor(prefix, locale);
        expect(keys.length, `${locale} ${prefix}`).toBeGreaterThanOrEqual(
          minimum,
        );
        const texts = keys.map((key) => messagesByLocale[locale][key]!);
        const openings = texts.map((line) =>
          locale === "en"
            ? line.toLowerCase().split(/\s+/).slice(0, 3).join(" ")
            : [...line].slice(0, 4).join(""),
        );
        for (let i = 2; i < keys.length; i++) {
          expect(
            openings.slice(0, i),
            `${locale} ${keys[i]} opening`,
          ).not.toContain(openings[i]);
          const used = [...texts[i]!.matchAll(/\{(\w+)\}/g)].map(
            (match) => match[1],
          );
          expect(
            used.every((slot) => slots.includes(slot!)),
            `${locale} ${keys[i]} slots`,
          ).toBe(true);
        }
        expect(
          texts.some((line) =>
            [...line.matchAll(/\{(\w+)\}/g)].every((match) =>
              slots.includes(match[1]!),
            ),
          ),
          `${locale} ${prefix} has guaranteed slots`,
        ).toBe(true);
      }
  });

  it("keeps move notation out of every nudge variant", () => {
    for (const kind of [...factKinds, "noFact"] as const) {
      const fact =
        kind === "noFact"
          ? undefined
          : finalizeFact({
              kind,
              subject: { type: "n", color: "w", square: "f3" },
              attacker: { type: "r", color: "b", square: "f8" },
              targets: [{ type: "q", color: "b", square: "e5" }],
              betterMoveSan: "Nxe5",
              betterMoveUci: "f3e5",
              mateIn: 2,
            });
      for (const key of messageKeys(kind, "nudge")) {
        for (const locale of locales) {
          const { text } = formatMessage({
            locale,
            kind,
            mode: "nudge",
            fact,
            key,
            kidColor: "w",
          });
          expect(text, key).not.toMatch(/[a-h][1-8]|\b[O0]-[O0]/);
        }
      }
    }
  });
});

function keysFor(prefix: string, locale: (typeof locales)[number]): string[] {
  return Object.keys(messagesByLocale[locale]).filter((key) =>
    key.startsWith(prefix),
  );
}
