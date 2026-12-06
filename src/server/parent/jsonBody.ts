import type { Context } from "hono";
import type { ZodType } from "zod";
import { LibraryFault } from "../db/fault.ts";

export async function jsonBody<T>(
  context: Context,
  schema: ZodType<T>,
): Promise<T> {
  if (
    context.req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  )
    throw new LibraryFault(400, "Expected a JSON request");
  const result = schema.safeParse(await context.req.json().catch(() => null));
  if (!result.success) throw new LibraryFault(400, "Invalid request");
  return result.data;
}
