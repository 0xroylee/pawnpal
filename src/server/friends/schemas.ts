import { z } from "zod";
import { animals, SIGNAL_RTT_MAX_MS } from "../../shared/friends/types.ts";

const animal = z.enum(animals);
const secret = z.string().regex(/^[a-f0-9]{32}$/);
const round = z.number().int().positive();
const ply = z.number().int().nonnegative();
export const signalReportSchema = z.object({
  at: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  link: z.enum(["live", "recovering"]),
  rttMs: z.number().int().min(0).max(SIGNAL_RTT_MAX_MS).optional(),
});
export const signalSchema = z
  .object({
    secret,
    round,
    link: signalReportSchema.shape.link,
    rttMs: signalReportSchema.shape.rttMs,
  })
  .strict();
export const inviteSchema = z.object({ animal }).strict();
export const cancelSchema = z.object({ secret }).strict();
export const gameSchema = z.object({ secret, round }).strict();
export const moveSchema = z
  .object({
    secret,
    round,
    ply,
    uci: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbnQRBN]?$/),
  })
  .strict();
export const drawSchema = z
  .object({
    secret,
    round,
    ply,
    action: z.enum(["offer", "accept", "decline"]),
  })
  .strict();
