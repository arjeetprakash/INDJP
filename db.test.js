import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const databaseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "indjp-db-test-"));
process.env.NODE_ENV = "development";
process.env.LOCAL_DATABASE_DIR = databaseDirectory;
process.env.ADMIN_EMAIL = "test-admin@example.invalid";
process.env.ADMIN_PASSWORD = "temporary-test-password-only";
delete process.env.MONGODB_URI;

const database = await import("./db.js");
await database.initializeDatabase();

after(async () => {
  await database.closeDatabase();
  await fs.rm(databaseDirectory, { recursive: true, force: true });
});

test("find bounds default result sets and honors smaller requested limits", async () => {
  for (let index = 0; index < 120; index += 1) {
    await database.insertOne("articles", {
      locale: "en",
      title: `Article ${index}`,
      slug: `article-${index}`,
      body: "Test article",
      published: false,
      published_at: null,
    });
  }

  assert.equal((await database.find("articles", { locale: "en" })).length, 100);
  assert.equal((await database.find("articles", { locale: "en" }, { limit: 25 })).length, 25);
});

test("missing Atlas configuration fails before loading the local preview database", () => {
  const env = { ...process.env };
  delete env.NODE_ENV;
  delete env.MONGODB_URI;
  delete env.LOCAL_DATABASE_DIR;

  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", "import('./db.js')"],
    { cwd: process.cwd(), env, encoding: "utf8" },
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /MONGODB_URI is required unless NODE_ENV=development/);
  assert.doesNotMatch(result.stderr, /@electric-sql\/pglite/);
});
