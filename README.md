# Discord TTS Bot

Bot đọc tin nhắn chat trong voice channel Discord, kèm app desktop (Electron) có nút Bật/Tắt, cửa sổ log, Setting bot và tab chỉnh từ viết tắt. Bấm Bật bot là bot tự vào phòng đã lưu bằng `/tts-room`, không cần chờ ai chat và không tự rời khi im lặng. Khi tắt bot hoặc đóng app, bot gửi yêu cầu rời voice ngay, chờ Discord xác nhận rồi thoát.

## Yêu cầu hệ thống

| Thứ cần có | Phiên bản | Ghi chú |
| --- | --- | --- |
| [Node.js](https://nodejs.org) | >= 22.12 (khuyên dùng v24 LTS) | Kèm sẵn `npm`; chỉ máy dev/build cần cài |
| Git | bất kỳ | Để clone repo |
| Windows | 10/11 x64 | Để chạy app `.exe` và đóng gói |
| ffmpeg | — | **Không cần cài riêng**, đã có sẵn qua `ffmpeg-static` |

## Thư viện cần cài

Toàn bộ đã khai báo trong `package.json`, chỉ cần chạy **một lệnh**:

```bash
npm install
```

Danh sách để tham khảo (không cần cài tay từng cái):

### Dependencies — bắt buộc để bot chạy

| Thư viện | Vai trò |
| --- | --- |
| `discord.js` | Client Discord, slash command, đọc tin nhắn |
| `@discordjs/voice` | Kết nối voice channel, phát audio |
| `libsodium-wrappers` | Mã hoá gói tin voice (Discord bắt buộc) |
| `ffmpeg-static` | Binary ffmpeg đi kèm để transcode audio |
| `undici` | HTTP client gọi API TTS, có connection pool |
| `quick-lru` | Cache TTS trong RAM |
| `dotenv` | Đọc biến môi trường từ `.env` |

### DevDependencies — chỉ cần khi dev/build

| Thư viện | Vai trò |
| --- | --- |
| `typescript` | Biên dịch `src/` → `dist/` |
| `ts-node`, `ts-node-dev` | Chạy thẳng TypeScript khi dev (`npm run dev` / `watch`) |
| `@types/node`, `@types/libsodium-wrappers` | Type definitions |
| `electron` | Chạy app desktop |
| `electron-builder` | Đóng gói ra file `.exe` |

### Tuỳ chọn — chưa cài, cài thêm nếu cần

Repo có sẵn file cấu hình nhưng **chưa khai báo trong `package.json`**:

```bash
npm i -D eslint @eslint/js prettier   # cho eslint.config.mjs và .prettierrc
npm i -g pm2                          # cho ecosystem.config.js, khi deploy lên VPS Linux
```

## Chạy ở chế độ dev

```powershell
npm install
Copy-Item .env.example .env  # chỉ chạy nếu chưa có .env
npm run dev            # chạy bot bằng terminal, không có giao diện
npm run desktop        # chạy app desktop có giao diện
```

Điền cấu hình trong `.env` trước khi chạy terminal. Với desktop, có thể mở app rồi bấm **Setting bot** để nhập trực tiếp; không cần tự tạo `.env` trước. Giữ nguyên `.env` hiện có nếu đang dùng bot của WTRFMF.

Nếu PowerShell báo `npm.ps1 cannot be loaded because running scripts is disabled`, chạy một lần cho tài khoản hiện tại rồi thử lại:

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

## Setting bot và từ viết tắt

Bấm **Setting bot** để mở cửa sổ chỉnh ba thông tin:

| Trường | Cách lấy |
| --- | --- |
| `DISCORD_TOKEN` | Discord Developer Portal → ứng dụng → Bot → Token |
| `CLIENT_ID` | Discord Developer Portal → ứng dụng → General Information → Application ID |
| `DEV_GUILD_ID` | Discord → User Settings → Advanced → bật Developer Mode → nhấp phải tên server đã thêm bot → Copy Server ID |

Tạo ứng dụng/bot tại [Discord Developer Portal](https://discord.com/developers/applications), bật **Message Content Intent** trong trang Bot và mời bot vào server với quyền xem/gửi tin nhắn, đọc lịch sử, kết nối và nói trong voice. Không cần quyền Manage Channels.

Nếu dùng bot của server **WTRFMF**, giữ nguyên các giá trị hiện có. Muốn dùng bot riêng cho server khác, tạo bot rồi thay cả ba trường. Token hiện tại không hiện lại trên giao diện; **để trống ô token để giữ nguyên**, chỉ nhập khi muốn đổi. Tắt bot trước khi lưu cấu hình mới, rồi bấm **Bật bot**. Nút **Dùng cấu hình mặc định** khôi phục cấu hình đi kèm bản app; khi chạy từ mã nguồn, đó là `.env` được đọc lúc mở app.

Tab **Từ viết tắt** hiển thị hai cột: từ viết tắt và cách đọc đầy đủ. Thêm, sửa hoặc xóa dòng rồi bấm **Lưu từ viết tắt**. Thay đổi áp dụng cho các tin nhắn tiếp theo; những câu đã vào hàng đợi giữ cách đọc cũ. Không phân biệt hoa/thường, hỗ trợ từ sát dấu câu, không thay bên trong từ dài hơn và không thay lặp lại phần văn bản vừa được mở rộng. Danh sách này dùng khi đọc tiếng Việt.

Mặc định lấy từ [src/tts/abbreviations.json](src/tts/abbreviations.json), được tách từ các quy tắc có sẵn trong `src/tts/sanitize.ts`. Cách đọc biểu cảm/ký hiệu vẫn nằm trong `sanitize.ts`. Bấm **Khôi phục mặc định** để nạp lại danh sách gốc, rồi **Lưu từ viết tắt** để áp dụng. Giới hạn 1000 mục, mỗi từ tối đa 60 ký tự và cách đọc tối đa 300 ký tự.

Các thay đổi được lưu vào `data/abbreviations.json` trên **máy của người host**, không đồng bộ với người khác. Có thể chỉnh file JSON này thủ công khi bot đã tắt. Chạy bằng terminal dùng `data/abbreviations.json` trong thư mục hiện tại; chạy desktop dùng thư mục dữ liệu của app.

## Tránh nhiều máy host cùng bot

Ứng dụng chặn mở hai bản trên cùng máy. Giữa nhiều máy, bot dùng thông báo giữ phiên trong **một kênh chat có sẵn** trên Discord để giữ khóa host trước khi xử lý lệnh hoặc đọc tin nhắn. Bản mở sau sẽ báo **“Bot đã được host bởi người khác”** và dừng tiến trình bot của mình, không ngắt voice của người đang host. Nếu nhiều máy bật đồng thời, chúng chọn một máy theo ID tin nhắn khóa.

**Bot không tạo kênh mới và không yêu cầu Manage Channels.** Vào phòng thoại muốn dùng rồi chạy `/tts-room` ở đúng kênh chat cần đọc: bot vào/chuyển phòng ngay và lưu cả hai kênh. Những lần Bật bot tiếp theo trên cùng máy, bot tự vào phòng này sau khi giành được quyền host, kể cả khi phòng đang trống. Khóa host không đổi cấu hình phòng đọc.

**Chỉ đọc đúng cặp phòng thoại + kênh chat đã chọn.** Người gửi phải ở phòng thoại đó và gửi tin trong đúng kênh chat đó. Quy tắc áp dụng cho tin nhắn thường, `!tts` và `/tts`; các lệnh đọc không thể vượt qua bộ lọc. Thread hoặc kênh chat gắn với voice khác cũng bị bỏ qua, trừ khi chính kênh đó đã được chọn bằng `/tts-room`.

Nếu máy host chưa lưu phòng hoặc đã chạy `/tts-room-clear`, bot không đọc bất kỳ kênh nào. Chạy `/tts-room` một lần để thiết lập; `/tts-room-show` xem lại cặp kênh đang chọn. Cấu hình phòng lưu riêng trên mỗi máy trong `data/guild-settings.json`, không đồng bộ sang host khác. Nếu phòng đã lưu bị xóa hoặc bot thiếu quyền vào, app ghi lý do vào log để bạn chọn lại; không tự chọn phòng khác.

Không có hẹn giờ rời voice khi idle. Đổi phòng bằng `/tts-room` sẽ dừng nội dung đang đọc, xóa hàng đợi cũ và lưu phòng mới trước khi trả lời thành công. Chỉ đổi kênh chat trên cùng phòng thoại cũng xóa hàng đợi của kênh chat cũ. Tắt bot/đóng app hoặc chủ động dùng `/tts-leave` sẽ rời voice. `/tts-room-clear` dừng đọc và bỏ cấu hình nhưng giữ bot trong voice cho tới khi bạn chuyển phòng hoặc tắt bot.

1. Nếu bot ở nhiều server, kiểm tra host dùng **server có ID nhỏ nhất**, rồi chọn kênh text có ID nhỏ nhất mà bot có đủ **View Channel**, **Send Messages**, **Read Message History**. Log trong app cho biết kênh được dùng. Tất cả máy dùng cùng bot chọn cùng kênh, kể cả khi cấu hình `/tts-room` lưu trên mỗi máy khác nhau.
2. Trong kênh này có thông báo “Discord TTS Bot: thông báo giữ phiên host”, không nhắc tên ai và tắt thông báo đẩy. Bot làm mới thông báo mỗi 10 giây, xóa thông báo cũ và xóa khi tắt bình thường. Có thể chat như bình thường; đừng xóa thông báo giữ phiên khi bot đang hoạt động.
3. Không cần tạo kênh riêng, sửa topic kênh hoặc cấp Administrator. Nếu không có kênh chat nào truy cập được, cấp ba quyền đọc/gửi trên một kênh hiện có rồi bật lại bot.

Khóa được gia hạn mỗi 10 giây. Khi tắt bình thường, bot rời voice rồi giải phóng khóa. Nếu máy bị tắt đột ngột, khóa hết hạn sau khoảng **60 giây** kể từ lần gia hạn cuối. Khi không kiểm tra/gia hạn được khóa, bot chủ động dừng; không tự bỏ qua khóa. Lần khởi động cần thêm vài giây để kiểm tra.

Mọi người phải dùng phiên bản mới có cơ chế khóa này. Hãy tắt các bản cũ trước khi chuyển sang bản dùng kênh chat có sẵn; bản cũ dùng kênh khóa riêng sẽ không nhận ra khóa của bản mới. Phần mềm khác dùng cùng token không tuân theo khóa vẫn có thể gây trùng. Đây là cơ chế điều phối qua Discord, cần kết nối và quyền đọc/gửi trong kênh chat, không phải khóa độc quyền do Discord cấp cho token. Thêm/bớt server, kênh chat hoặc đổi quyền truy cập nên thực hiện khi tất cả host đã tắt. Lịch sử chat cũ không cần dọn; bot chỉ kiểm tra phần tin nhắn mới để tìm phiên host còn hiệu lực.

## Biến môi trường

Chỉ 2 biến đầu là bắt buộc, còn lại có giá trị mặc định (xem [src/config.ts](src/config.ts)).

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `DISCORD_TOKEN` | **bắt buộc** | Token bot từ Discord Developer Portal |
| `CLIENT_ID` | **bắt buộc** | Application ID của bot |
| `DEV_GUILD_ID` | — | Server test: đăng ký slash command tức thì thay vì chờ global |
| `MAX_QUEUE` | `30` | Số câu tối đa trong hàng đợi mỗi server |
| `MAX_GLOBAL_QUEUE` | `200` | Hàng đợi tối đa toàn bot |
| `MAX_INPUT_LEN` | `350` | Độ dài tối đa một câu được đọc |
| `USER_COOLDOWN` | `900` | Thời gian chờ giữa 2 lần đọc của cùng 1 user (ms) |
| `CACHE_DIR` | `./tts_cache` | Thư mục cache audio trên đĩa |
| `ENABLE_DISK_CACHE` | `false` | Bật cache audio ra đĩa |
| `MEMORY_CACHE_SIZE` | `1000` | Số audio giữ trong RAM |
| `TTS_FETCH_TIMEOUT_MS` | `10000` | Timeout mỗi request TTS |
| `TTS_MAX_CONCURRENT_FETCHES` | `8` | Số request TTS chạy song song |
| `TTS_HTTP_CONNECTIONS` | `12` | Số kết nối trong pool của `undici` |
| `MAX_GUILD_TEXTS_TRACKED` | `200` | Số kênh text theo dõi mỗi server |

> Lưu ý: `DEFAULT_TTS_ENGINE`, `DEFAULT_GENDER`, `DEFAULT_SPEED` có trong `.env.example` nhưng hiện **không được code đọc tới** — cài đặt giọng nói lưu theo từng server trong `data/`.

## Đóng gói thư mục chứa Discord_TTS_Bot.exe

Máy build cần Windows x64, Node.js, npm và Git. Người nhận `.exe` **không cần cài Node.js, npm hay ffmpeg**. Máy build cần Internet ở lần đầu để tải Electron và các công cụ đóng gói.

### Từ GitHub về bản chia sẻ cho khách hàng

```powershell
git clone https://github.com/golthan/Discord_TTS_Bot.git
cd Discord_TTS_Bot
npm install
npm run dist:share
```

Nếu đã clone và cài thư viện thì chỉ cần chạy `npm run dist:share`. Lệnh tự biên dịch, loại cấu hình nhúng khỏi bản chia sẻ, tạo `.exe` portable và tập hợp thư mục:

```text
release/
  Discord_TTS_Bot_Share/
    Discord_TTS_Bot.exe
    .env.example
    HUONG_DAN.txt
```

Gửi **thư mục `release/Discord_TTS_Bot_Share`** cho người nhận, hoặc nén bằng PowerShell:

```powershell
Compress-Archive -Path .\release\Discord_TTS_Bot_Share -DestinationPath .\release\Discord_TTS_Bot_Share.zip -Force
```

Người nhận giải nén, mở `Discord_TTS_Bot.exe`, bấm **Setting bot**, nhập ba thông tin, lưu và bấm **Bật bot**. Bản chia sẻ không chứa token WTRFMF; người muốn host cùng bot cần nhận cấu hình riêng từ chủ bot. Cũng có thể đổi tên `.env.example` thành `.env`, điền thông tin và đặt cạnh `.exe` để làm cấu hình ban đầu.

### Bản cá nhân hoặc nhóm WTRFMF được phép host

Giữ `.env` hiện có hoặc tạo `.env` từ mẫu rồi điền đúng cấu hình. Chạy:

```powershell
npm run dist
```

Kết quả là thư mục `release/Discord_TTS_Bot/`, chứa `Discord_TTS_Bot.exe`, `.env.example` và `HUONG_DAN.txt`. Cấu hình `.env` lúc build được nhúng làm mặc định, phù hợp với WTRFMF: người nhận được phép host mở app và giữ nguyên cấu hình. Từ viết tắt mặc định lấy từ file trong `src/tts`; danh sách riêng của máy build không được tự mang theo.

**Bản này chứa token có thể trích xuất được. Chỉ gửi cho người được phép điều khiển bot, không đăng công khai.** Dùng `npm run dist:share` cho bản công khai/khách hàng tự nhập cấu hình.

Hai bản có thư mục đầu ra riêng; thư mục `release/personal` và `release/share` chứa đầu ra trung gian của electron-builder. Mỗi lần build cá nhân chụp một bản cấu hình riêng, đóng gói vào `resources/embedded-env.json`, rồi dọn bản tạm sau khi xong. Bản chia sẻ luôn loại cấu hình này và không xóa file cấu hình mà một build khác đang đọc. Không cần chạy `npm run prepare-env` trước hai lệnh đóng gói.

Script dùng khóa `release/.desktop-build.lock` để tránh hai lệnh đóng gói chạy chồng lên nhau. Nếu có build khác đang chạy, chờ nó kết thúc rồi chạy lại. Nếu terminal hoặc máy đã bị tắt đột ngột và không còn tiến trình build nào, có thể xóa khóa còn sót:

```powershell
Remove-Item -LiteralPath .\release\.desktop-build.lock
```

Nếu bản cũ báo `ENOENT ... desktop/embedded-env.json`, đó có thể là do `dist:share` đã xóa file dùng chung trong lúc `dist` còn đóng gói. Bản mới không còn dùng file chung này. Chờ mọi lệnh build cũ kết thúc, rồi chạy lại `npm run dist` hoặc `npm run dist:share`.

`.env`, `desktop/embedded-env.json`, `data/` và `release/` đều được Git bỏ qua. Không commit token vào README hay mã nguồn.

## Dữ liệu khi chạy

App desktop lưu `.env` đã chỉnh (khi chạy bản đóng gói), `data/` (cấu hình từng server và từ viết tắt), `desktop-settings.json` và `tts_cache/` trong thư mục user data của Windows. Bấm **Mở thư mục dữ liệu** trong app để xem:

```
%APPDATA%\discord-bot\
```

Khi chạy `npm run desktop`, Setting bot lưu trực tiếp vào `.env` của dự án và giữ lại comment cùng các biến khác. Khi chạy `.exe`, cấu hình đã lưu trong thư mục dữ liệu được ưu tiên hơn `.env` cạnh `.exe`, rồi đến cấu hình nhúng. Nhiều bản `.exe` của cùng app trong cùng tài khoản Windows dùng chung dữ liệu đã lưu; nếu dùng bản chia sẻ trên máy đã cấu hình WTRFMF trước đó, app vẫn nhớ cấu hình cũ.

Tắt bot bằng nút hoặc đóng cửa sổ sẽ gửi lệnh rời voice ngay; app chỉ chờ tối đa 4 giây để Discord xác nhận. Nếu mất mạng, tiến trình bị ép tắt hoặc máy mất điện thì không thể bảo đảm Discord cập nhật tức thì. `IDLE_TIMEOUT_MS` trong `.env` cũ không còn được sử dụng và có thể xóa. Bot thử vào lại phòng hiện tại khi kết nối voice tạm thời bị gián đoạn; chuyển phòng hoặc tắt bot sẽ hủy việc vào lại phòng cũ.

## Kiểm tra thay đổi

```powershell
npm test
```

Lệnh biên dịch và kiểm tra lưu cấu hình, từ viết tắt, tranh khóa host, đường khởi động thật, khôi phục phòng đã lưu, giữ kết nối sau 24 giờ im lặng giả lập và giới hạn kênh đọc qua tin nhắn thường/`!tts`/`/tts`. Các kiểm thử dùng Discord giả lập, không đăng nhập bot thật. Để kiểm tra thực tế, chọn phòng bằng `/tts-room`, thử chat ở kênh khác, tắt/bật lại bot và kiểm tra bot tự vào đúng phòng đã lưu.

Kiểm tra thêm thao tác giao diện bằng cửa sổ Electron ẩn với cấu hình giả:

```powershell
npm run test:ui
```

## Cấu trúc

| Đường dẫn | Vai trò |
| --- | --- |
| `src/` | Mã nguồn bot (TypeScript) |
| `desktop/` | App Electron: `main.js` quản lý tiến trình bot, `renderer/` là giao diện |
| `scripts/build-desktop.js` | Biên dịch, giữ khóa build và đóng gói cấu hình riêng cho từng lần chạy |
| `scripts/prepare-env.js` | Lệnh cũ tạo `desktop/embedded-env.json`; quy trình build mới không cần và không đóng gói file này |
| `scripts/package-folder.js` | Gom `.exe`, mẫu cấu hình và hướng dẫn vào thư mục chia sẻ |
| `src/tts/abbreviations.json` | Danh sách từ viết tắt mặc định |
| `src/utils/hostLease.ts` | Điều phối một máy host qua kênh chat có sẵn trên Discord |
| `tests/` | Kiểm thử không dùng token hoặc kết nối Discord thật |
