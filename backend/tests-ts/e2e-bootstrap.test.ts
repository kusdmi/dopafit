import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const makefile = readFileSync(new URL("../../Makefile", import.meta.url), "utf8").replaceAll(
  "\r\n",
  "\n",
);
const stack = readFileSync(
  new URL("../../mobile/scripts/workout-test-stack.sh", import.meta.url),
  "utf8",
).replaceAll("\r\n", "\n");

// CI starts with an empty PostgreSQL volume, unlike a developer's warm database.
describe("cold E2E bootstrap", () => {
  it("waits for healthy infrastructure before resetting the database", () => {
    const recipe = makefile.match(/^mobile-stack-up:\n((?:\t[^\n]*\n)+)/m)?.[1];
    expect(recipe).toContain("bash mobile/scripts/workout-test-stack.sh up");
    const lines = stack.split("\n");
    const start = lines.findIndex((line) => /docker run .*--name "\$name-db"/.test(line));
    const healthy = lines.findIndex((line) => /^ {4}docker exec .*pg_isready/.test(line));
    const reset = lines.findIndex((line) => line.includes("e2e:reset"));
    const api = lines.findIndex((line) => /docker run .*--name "\$name-api"/.test(line));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(healthy).toBeGreaterThan(start);
    expect(reset).toBeGreaterThan(healthy);
    expect(api).toBeGreaterThan(reset);
    expect(stack).toContain("/dopafit_mobile_e2e");
  });

  it("probes PostgreSQL over TCP, not its temporary initialization socket", () => {
    const probes = stack.split("\n").filter((line) => /pg_isready\b/.test(line));
    expect(probes).toHaveLength(2);
    for (const probe of probes) expect(probe).toContain("pg_isready -q -h 127.0.0.1");
  });
});
