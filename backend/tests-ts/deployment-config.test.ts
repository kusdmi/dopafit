import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const caddyfile = readFileSync(new URL("../../deploy/Caddyfile", import.meta.url), "utf8");
const compose = readFileSync(
  new URL("../../deploy/docker-compose.prod.yml", import.meta.url),
  "utf8",
);

describe("production ingress isolation", () => {
  it("uses the production container name instead of a shared service alias", () => {
    // Compose adds `app` to every project's app service, even with extra aliases.
    // A second project on the ingress network must not receive production traffic.
    const project = compose.match(/^name:\s*(\S+)/m)?.[1];
    expect(project).toBe("dopafit");
    expect(caddyfile).toMatch(new RegExp(`^\\s*reverse_proxy ${project}-app-1:8000\\s*$`, "m"));
    expect(caddyfile).not.toMatch(/^\s*reverse_proxy app:8000\s*$/m);
  });
});
