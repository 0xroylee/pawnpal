import type { Hono } from "hono";
import { jsonBody } from "../db/jsonBody.ts";
import { rephraseSchema } from "../db/schemas.ts";
import type { CoachBrain } from "./brain.ts";

export function coachRoutes(api: Hono, brain: CoachBrain) {
  api.get("/coach/status", (context) => context.json(brain.status()));
  api.post("/coach/rephrase", async (context) =>
    context.json(await brain.phrase(await jsonBody(context, rephraseSchema))),
  );
}
