const fs = require("fs");
const path = require("path");

const mode = process.argv[2];
if (!["personal", "share"].includes(mode)) throw new Error("Expected personal or share.");
const root = path.resolve(__dirname, "..");
const folder = path.join(root, "release", mode === "share" ? "Discord_TTS_Bot_Share" : "Discord_TTS_Bot");
fs.mkdirSync(folder, { recursive: true });
fs.copyFileSync(path.join(root, "release", mode, "Discord_TTS_Bot.exe"), path.join(folder, "Discord_TTS_Bot.exe"));
fs.copyFileSync(path.join(root, "desktop", "env-template.txt"), path.join(folder, ".env.example"));
const instructions = [
  "Discord TTS Bot — Windows 10/11 x64",
  "",
  "1. Mở Discord_TTS_Bot.exe. Không cần cài Node.js hay ffmpeg.",
  mode === "share" ? "2. Bấm Setting bot, nhập DISCORD_TOKEN, CLIENT_ID, DEV_GUILD_ID và Lưu cấu hình."
    : "2. Cấu hình WTRFMF lấy từ .env lúc build đã được nhúng. Giữ nguyên nếu dùng chung bot này.",
  "3. Bấm Bật bot: tự vào phòng đã lưu, không cần chờ ai chat. Nếu đã có người host thì ứng dụng dừng bot trên máy này.",
  "4. Tab Từ viết tắt cho phép thêm, sửa, xóa và Lưu cách đọc riêng trên máy của bạn.",
  "5. Bấm Tắt bot hoặc đóng cửa sổ để yêu cầu bot rời voice ngay.",
  "",
  "Lần đầu trên mỗi máy: vào phòng thoại muốn dùng, chạy /tts-room trong đúng kênh chat cần đọc. Bot chuyển vào ngay và lưu cấu hình.",
  "Chỉ đọc kênh chat đã chọn khi người gửi ở cùng phòng thoại. Áp dụng cả !tts và /tts. Chưa chọn phòng thì không đọc kênh nào.",
  "Bot không tự rời voice khi im lặng. Đổi phòng bằng /tts-room hoặc tắt bot để rời voice.",
  "Bot không tạo kênh mới, không cần Manage Channels. Khóa host dùng một kênh chat có sẵn.",
  "Thông báo giữ phiên host được làm mới và tự xóa khi tắt bot; không đổi phòng /tts-room.",
  "Khóa dùng chung chỉ hoạt động khi mọi người dùng phiên bản hỗ trợ khóa host.",
  "Nếu máy host bị tắt đột ngột, chờ khoảng 60 giây để khóa cũ hết hạn.",
  "",
  mode === "share" ? "Bản này không chứa token. Không gửi token hoặc .env lên GitHub công khai."
    : "Bản này chứa token bot. Chỉ gửi cho người được phép điều khiển bot; không đăng công khai.",
  "Tài liệu: https://github.com/golthan/Discord_TTS_Bot",
];
fs.writeFileSync(path.join(folder, "HUONG_DAN.txt"), "\uFEFF" + instructions.join("\r\n") + "\r\n", "utf8");
console.log(`[package] Thư mục hoàn chỉnh: ${folder}`);
