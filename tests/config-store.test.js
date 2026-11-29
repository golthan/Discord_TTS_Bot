const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { updateEnvFile, readEnvFile, validateBotConfig } = require("../desktop/config-store");

test("saving settings preserves comments, other options and literal token characters", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tts-config-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, ".env");
  fs.writeFileSync(file, "# WTRFMF\nDISCORD_TOKEN=old\nCLIENT_ID=123456789012345678\nMAX_QUEUE=42\n");
  const values = validateBotConfig({ DISCORD_TOKEN: "new#$&token", CLIENT_ID: "234567890123456789", DEV_GUILD_ID: "345678901234567890" });
  updateEnvFile(file, values);
  const saved = readEnvFile(file);
  assert.equal(saved.DISCORD_TOKEN, "new#$&token");
  assert.equal(saved.MAX_QUEUE, "42");
  assert.match(fs.readFileSync(file, "utf8"), /# WTRFMF/);
  assert.equal(saved.DEV_GUILD_ID, values.DEV_GUILD_ID);
  updateEnvFile(file, values);
  assert.equal(fs.readFileSync(file, "utf8").match(/^DISCORD_TOKEN=/gm).length, 1);
});

test("config validation rejects malformed IDs and injected env lines", () => {
  const good = { DISCORD_TOKEN: "some-token", CLIENT_ID: "234567890123456789", DEV_GUILD_ID: "345678901234567890" };
  assert.throws(() => validateBotConfig({ ...good, CLIENT_ID: "abc" }), /CLIENT_ID/);
  assert.throws(() => validateBotConfig({ ...good, DISCORD_TOKEN: "x\nMAX_QUEUE=1" }), /DISCORD_TOKEN/);
  assert.throws(() => validateBotConfig({ ...good, DEV_GUILD_ID: "" }), /DEV_GUILD_ID/);
});
