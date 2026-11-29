const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildDesktop } = require("../scripts/build-desktop");

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tts-build-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "desktop"));
  fs.writeFileSync(path.join(root, ".env"), "DISCORD_TOKEN=test-token\nCLIENT_ID=123456789012345678\nDEV_GUILD_ID=234567890123456789\n");
  return root;
}

test("personal build uses an independent config snapshot even when the old shared file is removed", async (t) => {
  const root = project(t);
  const legacy = path.join(root, "desktop", "embedded-env.json");
  fs.writeFileSync(legacy, JSON.stringify({ DISCORD_TOKEN: "old-token" }));
  let snapshot;
  let finished = false;
  await buildDesktop("personal", {
    root, compile() {},
    async packageApp({ config }) {
      assert(config.files.includes("!desktop/embedded-env.json"));
      snapshot = config.extraResources[0].from;
      assert.notEqual(snapshot, legacy);
      assert.equal(config.extraResources[0].to, "embedded-env.json");
      fs.unlinkSync(legacy); // Reproduce the old dist:share --clear race.
      fs.writeFileSync(path.join(root, ".env"), "DISCORD_TOKEN=changed-after-build-start\n");
      await Promise.resolve();
      assert.equal(JSON.parse(fs.readFileSync(snapshot, "utf8")).DISCORD_TOKEN, "test-token");
    },
    finish() { finished = true; assert(fs.existsSync(snapshot)); },
  });
  assert.equal(finished, true);
  assert.equal(fs.existsSync(snapshot), false);
  assert.equal(fs.existsSync(path.join(root, "release", ".desktop-build.lock")), false);
});

test("share build excludes all embedded config without deleting the legacy personal config", async (t) => {
  const root = project(t);
  const legacy = path.join(root, "desktop", "embedded-env.json");
  fs.writeFileSync(legacy, "legacy-private-config");
  fs.unlinkSync(path.join(root, ".env"));
  await buildDesktop("share", {
    root, compile() {}, finish() {},
    packageApp({ config }) {
      assert.deepEqual(config.extraResources, []);
      assert(config.files.includes("!desktop/embedded-env.json"));
      assert.equal(fs.readFileSync(legacy, "utf8"), "legacy-private-config");
    },
  });
  assert.equal(fs.readFileSync(legacy, "utf8"), "legacy-private-config");
});

test("overlapping builds are rejected before compile or packaging touches the first build", async (t) => {
  const root = project(t);
  let continueBuild;
  let enteredBuild;
  const entered = new Promise((resolve) => { enteredBuild = resolve; });
  const first = buildDesktop("personal", {
    root, compile() {}, finish() {},
    async packageApp({ config }) {
      const snapshot = config.extraResources[0].from;
      enteredBuild();
      await new Promise((resolve) => { continueBuild = resolve; });
      assert(fs.existsSync(snapshot));
    },
  });
  await entered;
  try {
    await assert.rejects(buildDesktop("share", { root, compile: assert.fail, packageApp: assert.fail, finish: assert.fail }), /đóng gói khác/);
  } finally { continueBuild(); await first; }
  await buildDesktop("share", { root, compile() {}, packageApp() {}, finish() {} });
});

test("packaging failure removes private snapshot and releases the build lock", async (t) => {
  const root = project(t);
  let snapshot;
  await assert.rejects(buildDesktop("personal", {
    root, compile() {}, finish: assert.fail,
    packageApp({ config }) { snapshot = config.extraResources[0].from; throw new Error("packaging failed"); },
  }), /packaging failed/);
  assert.equal(fs.existsSync(snapshot), false);
  assert.deepEqual(fs.readdirSync(path.join(root, "release")), []);
});

test("missing credentials fail before compile and clean up the lock", async (t) => {
  const root = project(t);
  fs.unlinkSync(path.join(root, ".env"));
  await assert.rejects(buildDesktop("personal", {
    root, compile: assert.fail, packageApp: assert.fail, finish: assert.fail,
  }), /Thiếu .env/);
  assert.equal(fs.existsSync(path.join(root, "release", ".desktop-build.lock")), false);
});
