import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { users, measurements } from "../src/platform/db/schema.js";
import { createTestDatabase } from "./database.js";

const { db, dispose } = await createTestDatabase();
afterAll(dispose);

it("grandfathers all rows at the cutoff without using profile fields or adding measurements", async () => {
  const migration = await readFile(
    new URL("../drizzle/0007_flimsy_zarek.sql", import.meta.url),
    "utf8",
  );
  await db.transaction(async (tx) => {
    // Recreate the pre-0007 shape in this disposable database, then run the actual migration.
    await tx.execute(sql`ALTER TABLE users DROP COLUMN onboarding_completed`);
    await tx.execute(sql`INSERT INTO users (role, referral_code, email_verified)
      VALUES ('client', 'old-client', true), ('trainer', 'old-trainer', false)`);
    await tx.execute(sql`INSERT INTO user_profiles (user_id, full_name, gender, birth_date)
      SELECT id, 'Old Trainer', 'male', '1990-01-01' FROM users WHERE referral_code = 'old-trainer'`);
    for (const statement of migration.split("--> statement-breakpoint")) {
      await tx.execute(sql.raw(statement));
    }
    await tx.insert(users).values({ role: "client", referral_code: "new-client" });
    expect(await tx.select().from(users).orderBy(users.referral_code)).toMatchObject([
      { referral_code: "new-client", onboarding_completed: false },
      { referral_code: "old-client", onboarding_completed: true },
      { referral_code: "old-trainer", onboarding_completed: true },
    ]);
    expect(await tx.select().from(measurements)).toEqual([]);
  });
});
