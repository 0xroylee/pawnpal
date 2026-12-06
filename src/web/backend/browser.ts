import type { Backend } from "./types.js";
import { friendsClient } from "../friends/client.js";

function unavailable(): Promise<never> {
  return Promise.reject(
    new Error("The demo has no profiles, parent settings or coach model"),
  );
}

// Dev hooks such as ?fen= stay on this machine, as PAWNPAL_DEV does on the
// npm server, so end-to-end tests can use them and the public site can't.
function isLoopback(hostname: string) {
  return (
    hostname === "localhost" ||
    hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname)
  );
}

export const browserBackend: Backend = {
  health: async () => ({ dev: isLoopback(window.location.hostname) }),
  library: {
    listProfiles: async () => [],
    createProfile: unavailable,
    updateProfile: unavailable,
    preferences: unavailable,
    deleteProfile: unavailable,
    startGame: unavailable,
    getGame: unavailable,
    saveGame: unavailable,
    listGames: unavailable,
    stats: unavailable,
    badges: unavailable,
    suggestion: unavailable,
    respond: unavailable,
  },
  parent: {
    status: async () => ({
      pinSet: false,
      unlocked: false,
      setup: false,
      retryAfterMs: 0,
    }),
    pin: unavailable,
    unlock: unavailable,
    finishSetup: unavailable,
    coach: unavailable,
    updateCoach: unavailable,
    testCoach: unavailable,
    models: unavailable,
    data: unavailable,
    network: unavailable,
    updateNetwork: unavailable,
    reset: unavailable,
  },
  coach: {
    status: async () => ({ enabled: false, paused: false, timeoutMs: 3000 }),
    phrase: unavailable,
  },
  network: async () => ({ showBanner: false, devices: [] }),
  friends: friendsClient,
  capabilities: { profiles: false, friends: true },
};
