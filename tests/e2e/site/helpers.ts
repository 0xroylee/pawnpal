import { spawn } from "node:child_process";
import { expect, type Page } from "@playwright/test";
import { stopServer } from "../helpers.js";

// Every request the browser makes for this page, its workers included.
export function recordRequests(page: Page) {
  const urls: string[] = [];
  page.context().on("request", (request) => urls.push(request.url()));
  return urls;
}

export function expectOnlySiteRequests(urls: string[], page: Page) {
  const { origin } = new URL(page.url());
  expect(
    urls.filter((url) => new URL(url).origin !== origin),
    "requests that leave the site",
  ).toEqual([]);
  expect(
    urls.filter((url) => new URL(url).pathname.startsWith("/api/")),
    "requests to a Pawnpal server",
  ).toEqual([]);
}

export async function startSiteServer(flags: string[] = []) {
  const child = spawn(process.execPath, [
    "scripts/serve-site.mjs",
    "site-dist",
    "--port",
    "0",
    ...flags,
  ]);
  let output = "";
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`The site server did not start. ${output}`)),
        10_000,
      );
      child.once("exit", (code) => {
        clearTimeout(timeout);
        reject(new Error(`The site server exited with ${code}. ${output}`));
      });
      child.stderr.setEncoding("utf8").on("data", (data: string) => {
        output += data;
      });
      child.stdout.setEncoding("utf8").on("data", (data: string) => {
        output += data;
        const announced = / at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
        if (announced) {
          clearTimeout(timeout);
          resolve(announced);
        }
      });
    });
    return { child, url };
  } catch (error) {
    await stopServer(child, "SIGKILL");
    throw error;
  }
}
