import type {
  emptyCoachLibrary,
  Library,
  openLibrary,
  previewLibrary,
} from "./db/library.ts";
import { avatars, type Avatar } from "../shared/game/library.ts";
import { llmSettingsSchema } from "./db/schemas.ts";
import { CoachBrain, ollamaBaseUrl, suggestModel } from "./llm/brain.ts";

type CommandDeps = {
  env: NodeJS.ProcessEnv;
  log: (message: string) => void;
  error: (message: string) => void;
  fetch?: typeof globalThis.fetch;
  openLibrary: typeof openLibrary;
  previewLibrary: typeof previewLibrary;
  emptyCoachLibrary: typeof emptyCoachLibrary;
};

export function coachStatusLine(
  settings: ReturnType<Library["getLlmSettings"]>,
) {
  if (settings.enabled && settings.model)
    return `Coach brain: ${settings.model} at ${settings.baseUrl}.`;
  return "Coach brain: built-in wording. Run `npx pawnpal coach` to list models, then `npx pawnpal coach --model <name>` to connect one.";
}

export async function runCommand(
  argv: string[],
  deps: CommandDeps,
): Promise<number> {
  if (argv[0] === "remove") return remove(argv.slice(1), deps);
  if (argv[0] === "reset") return reset(argv.slice(1), deps);
  return coach(argv, deps);
}

function reset(args: string[], deps: CommandDeps): number {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--yes")) {
    deps.error("Invalid reset option.");
    return 1;
  }
  const library =
    args[0] === "--yes"
      ? deps.openLibrary({ home: deps.env.PAWNPAL_HOME })
      : deps.previewLibrary({ home: deps.env.PAWNPAL_HOME });
  try {
    if (args[0] === "--yes") {
      library!.reset();
      deps.log("Players, games and settings removed.");
    } else {
      const { players, games, settings } = library?.household() ?? {
        players: 0,
        games: 0,
        settings: 0,
      };
      deps.log(
        `Would remove ${players} players, ${games} games and ${settings} settings.`,
      );
      deps.log("Run `npx pawnpal reset --yes` to remove them.");
    }
    return 0;
  } finally {
    library?.close();
  }
}

function remove(args: string[], deps: CommandDeps): number {
  let animal: string | undefined;
  let id: string | undefined;
  let yes = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--yes" && !yes) yes = true;
    else if (arg === "--id" && id === undefined) {
      id = args[++index];
      if (!id || id.startsWith("--")) {
        deps.error("Missing player id.");
        return 1;
      }
    } else if (arg && !arg.startsWith("-") && animal === undefined)
      animal = arg;
    else {
      deps.error("Invalid remove option.");
      return 1;
    }
  }
  if (
    (id === undefined) === (animal === undefined) ||
    (animal !== undefined && !avatars.includes(animal as Avatar))
  ) {
    deps.error("Specify a known animal or player id.");
    return 1;
  }
  const library = deps.previewLibrary({ home: deps.env.PAWNPAL_HOME });
  if (!library) {
    deps.error("Player not found.");
    return 1;
  }
  try {
    const avatar =
      id === undefined
        ? (animal as Avatar)
        : library.listProfiles().find((profile) => profile.id === id)?.avatar;
    const players =
      avatar === undefined
        ? []
        : library
            .playersWith(avatar)
            .filter((player) => id === undefined || player.id === id);
    if (players.length === 0) {
      deps.error("Player not found.");
      return 1;
    }
    if (players.length > 1) {
      for (const player of players)
        deps.log(
          `${player.avatar} · ${player.id} · ${player.createdAt} · ${player.games} ${player.games === 1 ? "game" : "games"}`,
        );
      deps.log(
        "Run `npx pawnpal remove --id <id> --yes` to remove one player.",
      );
      return 0;
    }
    const player = players[0]!;
    if (yes) {
      const writable = deps.openLibrary({ home: deps.env.PAWNPAL_HOME });
      try {
        writable.deleteProfile(player.id);
      } finally {
        writable.close();
      }
      deps.log(`Removed ${player.avatar}.`);
    } else {
      deps.log(
        `Would remove ${player.avatar} and ${player.games} ${player.games === 1 ? "game" : "games"}.`,
      );
      deps.log(
        id === undefined
          ? `Run \`npx pawnpal remove ${animal} --yes\` to remove this player.`
          : `Run \`npx pawnpal remove --id ${id} --yes\` to remove this player.`,
      );
    }
    return 0;
  } finally {
    library.close();
  }
}

async function coach(argv: string[], deps: CommandDeps): Promise<number> {
  let model: string | undefined;
  let baseUrl: string | undefined;
  let off = false;
  for (let index = 1; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === "--off" && !off) {
      off = true;
    } else if (
      (flag === "--model" && model === undefined) ||
      (flag === "--url" && baseUrl === undefined)
    ) {
      const value = argv[++index];
      if (!value || value.startsWith("--")) {
        deps.error(`Missing value for ${flag}`);
        return 1;
      }
      if (flag === "--model") model = value;
      else baseUrl = value;
    } else {
      deps.error("Invalid coach option.");
      return 1;
    }
  }
  if (
    (off && (model !== undefined || baseUrl !== undefined)) ||
    (baseUrl !== undefined && model === undefined) ||
    (model !== undefined && !model.trim())
  ) {
    deps.error("Invalid coach options.");
    return 1;
  }
  const library =
    off || model !== undefined
      ? deps.openLibrary({ home: deps.env.PAWNPAL_HOME })
      : (deps.previewLibrary({ home: deps.env.PAWNPAL_HOME }) ??
        deps.emptyCoachLibrary());
  try {
    const brain = new CoachBrain(library, deps.fetch);
    const saved = library.getLlmSettings();
    if (off) {
      library.setSetting("llm", JSON.stringify({ ...saved, enabled: false }));
      deps.log("Coach brain disabled. Pip is using built-in wording.");
      return 0;
    }
    let settings = saved;
    if (model !== undefined) {
      const key = deps.env.PAWNPAL_COACH_KEY;
      const parsed = llmSettingsSchema.safeParse({
        enabled: true,
        baseUrl: baseUrl ?? ollamaBaseUrl,
        model,
        ...(key === undefined ? {} : { apiKey: key }),
        timeoutMs: 3000,
      });
      if (!parsed.success) {
        deps.error("Invalid coach URL, model, or key.");
        return 1;
      }
      settings = brain.configuration(parsed.data);
      if (key === "") delete settings.apiKey;
      library.setSetting("llm", JSON.stringify(settings));
    }
    const log = (message: string) =>
      deps.log(
        settings.apiKey
          ? message.replaceAll(settings.apiKey, "[redacted]")
          : message,
      );
    if (model === undefined) {
      log(`Enabled: ${settings.enabled}`);
      log(`Server URL: ${settings.baseUrl}`);
      log(`Model: ${settings.model || "none"}`);
      log(`API key stored: ${settings.apiKey ? "yes" : "no"}`);
      const result = await brain.models(settings);
      log(
        result.connected
          ? "Available models:"
          : "Could not connect to the coach server.",
      );
      for (const name of result.models)
        log(`  ${name}${name === suggestModel() ? " (suggested)" : ""}`);
    }
    if (settings.model) {
      const result = await brain.test(settings);
      log(
        `Model reply · ${(result.elapsedMs / 1000).toFixed(1)} seconds: ${result.text}`,
      );
      if (result.source === "template") log("The test used built-in wording.");
      if (result.elapsedMs > 3000)
        log("This model may be too slow on this computer. Try a smaller one.");
    }
    return 0;
  } finally {
    library.close();
  }
}
