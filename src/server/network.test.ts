import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { createApp } from "./app.ts";
import { openLibrary } from "./db/library.ts";
import {
  allowedHost,
  isPrivateClient,
  lanAddresses,
  lanUrls,
} from "./network.ts";

it("accepts only local and private clients and this machine's hosts on the listening port", async () => {
  for (const ip of [
    "127.0.0.1",
    "::1",
    "::ffff:127.0.0.1",
    "10.0.0.2",
    "172.31.0.2",
    "192.168.1.2",
    "169.254.1.2",
    "fc00::10",
    "fe80::2%en0",
  ])
    expect(isPrivateClient(ip), ip).toBe(true);
  for (const ip of [
    "1.1.1.1",
    "::ffff:0808:0808",
    "172.32.0.2",
    "198.51.100.8",
    "2001:db8::1",
    "0.0.0.0",
  ])
    expect(isPrivateClient(ip), ip).toBe(false);
  expect(allowedHost("localhost:4747", 4747, ["10.0.0.2"])).toBe(true);
  expect(allowedHost("10.0.0.2:4747", 4747, ["10.0.0.2"])).toBe(true);
  expect(allowedHost("10.0.0.3:4747", 4747, ["10.0.0.2"])).toBe(false);
  expect(allowedHost("localhost.evil.test:4747", 4747, [])).toBe(false);
  expect(allowedHost("localhost:1234", 4747, [])).toBe(false);
  expect(
    lanAddresses({
      en0: [
        {
          address: "10.0.0.2",
          netmask: "255.255.255.0",
          family: "IPv4",
          mac: "00:00:00:00:00:00",
          internal: false,
          cidr: "10.0.0.2/24",
        },
      ],
    }),
  ).toEqual(["10.0.0.2"]);

  const home = mkdtempSync(join(tmpdir(), "pawnpal-network-app-"));
  const library = openLibrary({ home });
  const app = createApp({
    dev: false,
    staticDir: resolve("tests/fixtures/site"),
    version: "test",
    library,
    apiDependencies: {
      network: {
        current: () => ({
          enabled: true,
          port: 4747,
        }),
      },
    },
  });
  const socket = (remoteAddress: string) => ({
    incoming: { socket: { remoteAddress } },
  });
  expect(
    (
      await app.request(
        "/api/health",
        { headers: { Host: "localhost:4747" } },
        socket("8.8.8.8"),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await app.request(
        "/api/health",
        { headers: { Host: "foreign.test:4747" } },
        socket("192.168.0.10"),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await app.request(
        "/api/health",
        { headers: { Host: "localhost:4747" } },
        socket("127.0.0.1"),
      )
    ).status,
  ).toBe(200);
  library.close();
  rmSync(home, { recursive: true, force: true });
});

it("shows Wi-Fi devices only to loopback clients when enabled", async () => {
  const home = mkdtempSync(join(tmpdir(), "pawnpal-network-"));
  const library = openLibrary({ home });
  const socket = (remoteAddress: string) => ({
    incoming: { socket: { remoteAddress } },
  });
  try {
    for (const enabled of [true, false]) {
      const app = createApp({
        dev: false,
        staticDir: resolve("tests/fixtures/site"),
        version: "test",
        library,
        apiDependencies: {
          network: { current: () => ({ enabled, port: 4747 }) },
        },
      });
      for (const address of ["127.0.0.1", "192.168.0.10"]) {
        const response = await app.request(
          "/api/network",
          { headers: { Host: "localhost:4747" } },
          socket(address),
        );
        if (!enabled && address !== "127.0.0.1") {
          expect(response.status).toBe(403);
          continue;
        }
        expect(response.status).toBe(200);
        const showBanner = enabled && address === "127.0.0.1";
        expect(await response.json()).toEqual({
          showBanner,
          devices: showBanner
            ? lanUrls(4747).map((url) => ({
                url,
                qr: expect.stringMatching(/^data:image\/png;base64,/),
              }))
            : [],
        });
      }
    }
  } finally {
    library.close();
    rmSync(home, { recursive: true, force: true });
  }
});
