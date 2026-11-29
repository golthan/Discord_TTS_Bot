const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const dotenv = require("dotenv");

const ROOT = path.resolve(__dirname, "..");

function runNode(file, args, root) {
  const result = spawnSync(process.execPath, [file, ...args], {
    cwd: root, stdio: "inherit", windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Lệnh ${path.basename(file)} thất bại (mã ${result.status ?? result.signal}).`);
}

async function packageApplication(options) {
  const { build, Platform, Arch } = require("electron-builder");
  return build({
    projectDir: options.root,
    targets: Platform.WINDOWS.createTarget(["portable"], Arch.x64),
    config: options.config,
    publish: "never",
  });
}

async function buildDesktop(mode, {
  root = ROOT,
  compile = () => runNode(require.resolve("typescript/bin/tsc"), [], root),
  packageApp = packageApplication,
  finish = () => runNode(path.join(root, "scripts", "package-folder.js"), [mode], root),
} = {}) {
  if (!["personal", "share"].includes(mode)) throw new Error("Chọn chế độ personal hoặc share.");
  const release = path.join(root, "release");
  fs.mkdirSync(release, { recursive: true });
  const lockFile = path.join(release, ".desktop-build.lock");
  let lock;
  try { lock = fs.openSync(lockFile, "wx", 0o600); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new Error("Đang có một lệnh đóng gói khác. Chờ lệnh đó kết thúc rồi thử lại. " +
      "Nếu lần build trước bị ngắt, chỉ xóa release/.desktop-build.lock sau khi chắc chắn nó đã dừng.");
  }
  let snapshotDir = null;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    // Remove only files and the empty directory created by this build.
    if (snapshotDir) {
      const snapshot = path.join(snapshotDir, "embedded-env.json");
      if (fs.existsSync(snapshot)) fs.unlinkSync(snapshot);
      fs.rmdirSync(snapshotDir);
    }
    fs.closeSync(lock);
    fs.unlinkSync(lockFile);
  };
  process.once("exit", cleanup);
  try {
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, mode }), "utf8");
    const extraResources = [];
    if (mode === "personal") {
      const envFile = path.join(root, ".env");
      if (!fs.existsSync(envFile)) throw new Error("Thiếu .env. Tạo từ .env.example và điền cấu hình trước khi build cá nhân.");
      const values = dotenv.parse(fs.readFileSync(envFile, "utf8"));
      const missing = ["DISCORD_TOKEN", "CLIENT_ID"].filter((key) => !values[key]?.trim());
      if (missing.length) throw new Error(`.env thiếu: ${missing.join(", ")}`);
      snapshotDir = fs.mkdtempSync(path.join(release, ".build-input-"));
      const snapshot = path.join(snapshotDir, "embedded-env.json");
      fs.writeFileSync(snapshot, JSON.stringify(values, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
      extraResources.push({ from: snapshot, to: "embedded-env.json" });
    }
    await compile();
    await packageApp({ root, config: {
      directories: { output: path.join(release, mode) },
      // Always exclude the legacy shared file, even if prepare-env was run.
      files: ["dist/**/*", "desktop/**/*", "!desktop/embedded-env.json", "package.json"],
      extraResources,
    } });
    await finish();
  } finally {
    process.removeListener("exit", cleanup);
    cleanup();
  }
}

if (require.main === module) {
  process.once("SIGINT", () => process.exit(130));
  process.once("SIGTERM", () => process.exit(143));
  buildDesktop(process.argv[2]).catch((error) => {
    console.error(`[build-desktop] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { buildDesktop };
