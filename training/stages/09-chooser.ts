import { dirname, resolve } from "node:path";
import { parseCliArgs } from "../lib/cli.ts";
import { runChooser } from "../chooser/run.ts";

const flags = parseCliArgs(process.argv.slice(2), ["config", "run-dir"]);
for (const name of Object.keys(flags))
  if (name !== "config" && name !== "run-dir")
    throw new Error(`Unknown --${name}`);
const result = await runChooser(
  resolve(flags.config!),
  resolve(flags["run-dir"]!),
  resolve(dirname(process.argv[1]!), "../.."),
);
console.log(JSON.stringify(result));
