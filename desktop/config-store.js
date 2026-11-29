const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

const BOT_KEYS = ["DISCORD_TOKEN", "CLIENT_ID", "DEV_GUILD_ID"];

// Preserve comments and advanced options when the settings dialog updates .env.
function updateEnvFile(file, values) {
  let text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  for (const key of BOT_KEYS) {
    const line = `${key}=${JSON.stringify(values[key] || "")}`;
    const pattern = new RegExp(`^(?:export\\s+)?${key}\\s*=.*$`, "gm");
    if (pattern.test(text)) text = text.replace(pattern, () => line);
    else text += `${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return dotenv.parse(fs.readFileSync(file, "utf8"));
}

function validateBotConfig(values) {
  if (!values || typeof values !== "object") throw new Error("Cấu hình không hợp lệ.");
  const result = {};
  for (const key of BOT_KEYS) {
    if (typeof values[key] !== "string" || /[\r\n\0]/.test(values[key])) {
      throw new Error(`${key} không hợp lệ.`);
    }
    result[key] = values[key].trim();
  }
  if (!result.DISCORD_TOKEN || result.DISCORD_TOKEN.length > 256) {
    throw new Error("Hãy nhập Discord token của bot.");
  }
  for (const key of ["CLIENT_ID", "DEV_GUILD_ID"]) {
    if (!/^\d{17,20}$/.test(result[key])) throw new Error(`${key} phải là ID Discord (17–20 chữ số).`);
  }
  return result;
}

module.exports = { BOT_KEYS, updateEnvFile, readEnvFile, validateBotConfig };
