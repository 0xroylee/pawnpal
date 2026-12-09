import { formatMessage } from "../../src/web/coach/templates.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";
import {
  buildContext,
  runDetectors,
} from "../../src/web/coach/detectors/index.js";
import {
  isCoachedGrade,
  type CoachFact,
  type RephraseMode,
} from "../../src/shared/coach/types.ts";
import {
  buildRephraseRequest,
  type ChatCompletionRequest,
} from "../../src/shared/coach/promptBuilder.ts";
import type { PositionRecord } from "./positions.ts";

export type PromptRecord = {
  id: string;
  gameId: string;
  ply: number;
  mode: RephraseMode;
  kidAge: number;
  kidColor: PositionRecord["kidColor"];
  fact: CoachFact;
  templateText: string;
  request: ChatCompletionRequest;
  requestJson: string;
};

export type BuildPromptOptions = {
  model: string;
  ages: [number, number, number];
  variantSeed: number;
};

type TemplateMode = "nudge" | "explain" | "reveal" | "praise" | "hint2";

export function buildPromptRecords(
  position: PositionRecord,
  options: BuildPromptOptions,
): PromptRecord[] {
  const selectedFact = selectFact(position.facts);
  const praiseFact = position.facts.find((fact) => fact.kind === "played-fork");
  const hintFact = position.linesBefore[0]
    ? selectFact(
        runDetectors(
          buildContext({
            analysis: { fen: position.fenBefore, lines: position.linesBefore },
            kidColor: position.kidColor,
          }),
        ),
      )
    : undefined;
  const records: PromptRecord[] = [];

  for (const kidAge of options.ages) {
    if (isCoachedGrade(position.grade) && selectedFact) {
      for (const mode of ["nudge", "explain", "reveal"] as const) {
        records.push(
          makePromptRecord(
            position,
            selectedFact,
            mode,
            mode,
            kidAge,
            options.model,
          ),
        );
      }
    }

    if ((position.isOnlyMove || praiseFact) && praiseFact) {
      records.push(
        makePromptRecord(
          position,
          praiseFact,
          "praise",
          "praise",
          kidAge,
          options.model,
        ),
      );
    }

    if (hintFact) {
      records.push(
        makePromptRecord(
          position,
          hintFact,
          "hint",
          "hint2",
          kidAge,
          options.model,
        ),
      );
    }
  }

  return records;
}

function makePromptRecord(
  position: PositionRecord,
  fact: CoachFact,
  mode: RephraseMode,
  templateMode: TemplateMode,
  kidAge: number,
  model: string,
): PromptRecord {
  const templateText = renderTemplate(position, fact, templateMode);
  const input = {
    fact,
    mode,
    templateText,
    kidColor: position.kidColor,
    kidAge,
    language: "en" as const,
  };
  const request = buildRephraseRequest(input, { model });

  return {
    id: `${position.gameId}:${position.ply}:${mode}:${kidAge}`,
    gameId: position.gameId,
    ply: position.ply,
    mode,
    kidAge,
    kidColor: position.kidColor,
    fact,
    templateText,
    request,
    requestJson: JSON.stringify(request),
  };
}

function renderTemplate(
  position: PositionRecord,
  fact: CoachFact,
  mode: TemplateMode,
): string {
  return formatMessage({
    locale: "en",
    kind: fact.kind,
    mode,
    fact,
    playedMoveUci: position.moveUci,
    kidColor: position.kidColor,
  }).text;
}
