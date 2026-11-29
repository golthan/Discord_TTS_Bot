const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const words = require("../dist/tts/abbreviations");
const { sanitizeForTTS } = require("../dist/tts/sanitize");

test("defaults expand adjacent words and punctuation without matching inside Vietnamese words", () => {
  words.setAbbreviations(words.defaultAbbreviations());
  assert.equal(sanitizeForTTS("mn mn, hnay ko dc!"), "mọi người mọi người, hôm nay không được!");
  assert.equal(sanitizeForTTS("game hàm cơm"), "game hàm cơm");
  assert.equal(sanitizeForTTS("dmdm dcm dmm"), "địt mẹ mày địt mẹ mày địt mẹ mày");
  assert.equal(sanitizeForTTS("kk kkkk"), "keke keke");
  assert.equal(sanitizeForTTS("mn ko", "en"), "mn ko");
});

test("custom replacements are literal, case insensitive and applied once", () => {
  words.setAbbreviations({ "c++": "$& lập trình", x: "k", k: "không", "đc": "được" });
  assert.equal(sanitizeForTTS("C++, x ĐC."), "$& lập trình, k được.");
  words.setAbbreviations({ kk: "cười", dm: "đùa mà" });
  assert.equal(sanitizeForTTS("kkkk dmdm"), "cười đùa mà");
  words.setAbbreviations({});
  assert.equal(sanitizeForTTS("mn ko"), "mn ko");
});

test("local saves reload without changing source defaults; invalid saves preserve old file", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tts-words-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "abbreviations.json");
  assert.equal(words.readAbbreviations(file).mn, "mọi người");
  words.saveAbbreviations(file, { wtr: "bạn bè" });
  assert.equal(words.readAbbreviations(file).wtr, "bạn bè");
  assert.equal(words.defaultAbbreviations().mn, "mọi người");
  assert.throws(() => words.saveAbbreviations(file, { bad: "" }));
  assert.equal(words.readAbbreviations(file).wtr, "bạn bè");
  assert.throws(() => words.validateAbbreviations({ MN: "a", mn: "b" }), /trùng/);
  process.env.ABBREVIATIONS_FILE = file;
  words.reloadAbbreviations();
  assert.equal(sanitizeForTTS("WTR"), "bạn bè");
  delete process.env.ABBREVIATIONS_FILE;
});
