# Review `api-playground` & Định hướng Mobile Coding Agent

> **Ngày đánh giá:** 2026-12-28
> **Phạm vi:** Rà soát mã nguồn (`index.html`, `app.js`, `sse-parser.mjs`, `styles.css`, `tests/`, `.github/workflows/`, tài liệu hiện có) tại commit `b6e7ba4`.
> **Kết quả kiểm thử hiện tại:** `node --test tests/*.test.mjs` pass **6/6** (`smoke.test.mjs` + `sse-parser.test.mjs`).

## Tóm tắt nhanh

`api-playground` hiện là một static web app gọn, dễ đọc, zero-dependency và có ý thức bảo mật cơ bản tốt (kiểm tra HTTPS, escape nội dung bằng `textContent`, không mặc định lưu API key).

- **Điểm cần làm ngay:** Tích hợp `sse-parser.mjs` vào `app.js`, tối ưu render khi streaming, sửa một số lỗi đồng bộ state/listener, cải thiện UX mobile (đặc biệt iOS Safari) và dọn luồng deploy trùng lặp.
- **Khả năng thành Mobile Coding Agent:** **Có**, nếu định vị repo này là **mobile client (PWA)** kết nối tới backend/runner (GitHub API proxy hoặc remote runner). Không nên cố chạy full coding agent thuần phía trình duyệt.

---

## 1. Review chi tiết & hướng cải thiện

### 1.1. Ưu tiên cao (Bug & Hiệu năng)

1. **`sse-parser.mjs` chưa được tích hợp vào UI thật**
   - `app.js` (dòng 216–251) vẫn dùng `readStream()` tự viết, chưa dùng `consumeSse()` trong `sse-parser.mjs` (đã ghi chú trong `STREAMING.md`).
   - `readStream()` hiện tại:
     - Chưa hỗ trợ multiline `data:` event.
     - Chưa xử lý tách `\r\n` qua ranh giới chunk.
     - Chưa gọi `reader.cancel()` và `reader.releaseLock()` trong `finally` → dễ rò rỉ kết nối stream khi người dùng bấm **Dừng** hoặc gặp lỗi.
   - Mở rộng thêm cho `sse-parser.mjs`:
     - Hỗ trợ trường `event:` để tương thích các API dùng named SSE event (ví dụ Anthropic Messages API, OpenAI Responses API).
     - Lắng nghe `signal.addEventListener('abort', ...)` nếu dùng parser với stream tùy biến ngoài `fetch`.

2. **Render O(N²) khi streaming**
   - Trong `readStream()` (dòng 230–234) và `runDemo()` (dòng 186–190), mỗi token đều gọi `renderMessages()` → chạy `list.replaceChildren()` để dựng lại toàn bộ lịch sử chat và ép cuộn xuống đáy.
   - Trên mobile hoặc với hội thoại dài / model tốc độ cao, việc này gây giật lag, hao pin, mất vùng chọn văn bản khi người dùng đang copy, và không cho cuộn lên đọc lại khi đang stream.
   - **Đề xuất:** Cập nhật trực tiếp DOM node của tin nhắn assistant hiện tại, batch theo `requestAnimationFrame`, và chỉ auto-scroll khi người dùng đang ở gần cuối danh sách.

3. **Event listener gắn dư & ghi `localStorage` trên mỗi phím gõ**
   - Tại `app.js` (dòng 362–366), `document.querySelectorAll(".preset, input, textarea")` gắn `syncUI` lên:
     - `#prompt`: khiến mỗi ký tự người dùng nhập đều gọi `JSON.stringify(payload)` và `localStorage.setItem`, vô hiệu hóa ý định tối ưu ở dòng 379 (`if (state.activeTab === "curl") syncUI()`).
     - `#temperature`: bị gắn `syncUI` 2 lần.
     - `.preset`: gắn `input`/`change` lên thẻ `<button>` (không phát các sự kiện này).
     - `#max-tokens` và `#max-tokens-number`: mỗi lần đổi giá trị gọi `syncUI()` 2 lần.
   - **Đề xuất:** Chỉ gắn `syncUI` lên các control cấu hình trong `#sidebar` và `#reveal-key`; tách riêng handler cho `#prompt`.

4. **Các bug logic & trải nghiệm nhỏ trong `app.js`**
   - **`loadConfig()` không đồng bộ thanh trượt `#max-tokens` (dòng 64–79):** sau khi tải lại trang, `#max-tokens-number` giữ giá trị đã lưu nhưng range slider vẫn đứng ở mặc định `1024`.
   - **Không lưu preset đang chọn:** khi reload trang, nút `FPT AI` luôn được highlight dù `endpoint`/`model` đã đổi sang OpenAI hoặc Custom.
   - **Race condition khi bấm "Xóa hội thoại" lúc đang stream (dòng 413–425):** `state.controller?.abort()` khiến nhánh `catch (AbortError)` chạy ở tick sau và ghi đè toast `"Đã xóa lịch sử hội thoại"` thành `"Đã dừng phản hồi"`.
   - **Hủy request chưa cập nhật Inspector (dòng 308–310):** nhánh `AbortError` không ghi lại `state.latency`, `state.chars`, `state.raw`.
   - **Chưa parse các trường response mới (dòng 210–214):** `parseSseData()` mới đọc `delta.content ?? text`, chưa hỗ trợ `reasoning_content` (GLM / DeepSeek / Qwen), `tool_calls`, `finish_reason`, và `usage` ở chunk cuối.
   - **`demoReply()` double-escape `\\n` (dòng 173–179):** nên dùng `\n` trực tiếp; ngoài ra chuỗi có `**mô phỏng**` nhưng UI đang dùng `textContent` nên hiện nguyên ký tự `**`.
   - **`rawLines` cắt cứng 60 dòng và chỉ cập nhật sau khi stream xong (dòng 225, 306):** nên cho phép xem live (có giới hạn buffer an toàn hoặc toggle bật/tắt capture đầy đủ).
   - **Xử lý `top_k` / `max_tokens` lỏng:** `Number(fields.maxTokens.value) || 1024` chưa clamp theo `min`/`max`; `top_k: 0` có thể bị một số provider từ chối.

### 1.2. UX trên mobile (iOS Safari / Android Chrome)

- **`height: 100vh` → `100dvh`** trong `styles.css` (dòng 15) để tránh thanh composer bị che hoặc layout nhảy khi bàn phím ảo / thanh địa chỉ trình duyệt bật tắt.
- **Thiếu `env(safe-area-inset-bottom)`** cho `.composer-wrap` và `.sidebar` trên máy có home indicator.
- **Cỡ chữ input/textarea `< 16px`** (`styles.css` dòng 43: `12px`, dòng 96: `13px`) → iOS Safari sẽ **auto-zoom** khi tap vào ô nhập. Nên đặt tối thiểu `16px` ở breakpoint mobile.
- **Thẻ `<meta name="theme-color">`** (`index.html` dòng 10) đang cố định `#f8fafc`, chưa cập nhật khi bật Dark mode.
- **Accessibility cho drawer mobile:** bổ sung `aria-expanded` cho `#open-sidebar` và đóng sidebar bằng phím `Escape`.
- **Hiển thị Markdown / code block:** nên thêm Markdown renderer nhẹ + sanitize chống XSS + nút copy từng code block (đặc biệt quan trọng nếu hướng tới coding assistant).

### 1.3. Bảo mật, Repo Hygiene & CI/CD

- **Thêm `<meta http-equiv="Content-Security-Policy">`** để siết XSS trước khi tích hợp Markdown renderer.
- **Ngoại lệ URL cho local dev:** `handleSend()` (dòng 276) hiện chặn mọi URL non-HTTPS. Tốt cho bản deploy công khai, nhưng nên cân nhắc hỗ trợ tường minh `http://localhost` / `http://127.0.0.1` (ví dụ qua toggle hoặc thông báo rõ) nếu muốn kết nối Ollama / vLLM / LM Studio / local agent runner.
- **Dọn file tạm:** xóa `cloudflare-deploy-check.txt` sau khi xác nhận xong auto-deploy.
- **Thống nhất luồng deploy:** lịch sử GitHub Actions đang chạy song song cả `.github/workflows/deploy.yml` và `pages-build-deployment` (mặc định của GitHub Pages), cộng thêm Cloudflare Pages. Nên chốt **1 luồng deploy chính** và tắt luồng dư.
- **Giảm phạm vi upload artifact:** `deploy.yml` (dòng 29–31) upload `path: .`, đẩy cả `tests/`, file `.md` và file marker lên static site. Nên tách source tĩnh vào `public/` hoặc chỉ copy các file cần thiết.
- **Mở rộng CI quality checks:** `.github/workflows/quality.yml` mới chạy `node --check app.js`, chưa check `sse-parser.mjs`.
- **Mở rộng test & metadata:** thêm test hành vi cho `payload()` / `buildCurl()` (hiện `smoke.test.mjs` chỉ kiểm tra regex) và bổ sung file `LICENSE`.

---

## 2. Đánh giá khả năng phát triển thành Mobile Coding Agent

### Kết luận ngắn

**Có thể**, nhưng nên xây dựng theo mô hình **Mobile Client (PWA) + Backend/Runner**, không nên cố chạy toàn bộ coding agent thuần phía trình duyệt.

### Giới hạn của static browser-only

1. **Không có filesystem, shell, git, build/test runner thật** trong sandbox trình duyệt di động (đặc biệt iOS Safari).
2. **Dễ bị ngắt khi chạy nền:** khóa màn hình hoặc chuyển app khiến trình duyệt suspend JS và làm đứt stream SSE/fetch giữa vòng lặp tool-calling.
3. **CORS & bảo mật credential:** không phù hợp lưu API key hoặc GitHub token quyền cao trong `localStorage` trên thiết bị di động.
4. **Quản lý context/session dài:** coding agent đọc nhiều file, chạy nhiều bước lặp và tạo diff lớn → cần lưu trữ session phía server/runner.

### So sánh 3 hướng kiến trúc

| Hướng | Mô hình | Ưu điểm | Hạn chế |
|---|---|---|---|
| **1. GitHub-only Agent** *(nhẹ nhất)* | Repo hiện tại → PWA + **Cloudflare Worker proxy** nhẹ. Toolset gọi GitHub API (`read_tree`, `read_file`, `create_branch`, `commit`, `open_pr`) và kích hoạt GitHub Actions để chạy test. | Tận dụng ngay hạ tầng Cloudflare Pages sẵn có, không cần duy trì server luôn bật. | Vòng lặp sửa–test–debug chậm hơn shell thật; không preview server trực tiếp. |
| **2. Thin Mobile Client + Remote Runner** *(khuyến nghị)* | **PWA này** làm giao diện (chat, tool-call timeline, approval card, diff viewer). Một **runner/daemon** chạy ở máy dev (Tailscale / Cloudflare Tunnel) hoặc cloud sandbox (Docker / E2B / Fly) giữ repo, chạy shell/git/tests và stream event qua WebSocket/SSE. | Sức mạnh tương đương desktop coding agent, chạy nền bền bỉ khi khóa màn hình, có thể gửi Web Push khi cần phê duyệt lệnh. | Cần triển khai và bảo mật thêm một service runner. |
| **3. In-browser Sandbox** *(WebContainers / Pyodide)* | Chạy runtime ngay trong tab trình duyệt. | Không cần backend riêng cho bài toán nhỏ. | Trên mobile (nhất là iOS Safari) hạn chế RAM, tốc độ và yêu cầu `SharedArrayBuffer` / COOP / COEP. |

---

## 3. Lộ trình đề xuất

### Giai đoạn 1 — Cứng hóa nền tảng (giữ vanilla JS, zero-build)
- [ ] Tích hợp `consumeSse()` từ `sse-parser.mjs` vào `app.js` (chuyển sang `<script type="module">` trong `index.html`).
- [ ] Tối ưu streaming UI bằng cập nhật node tăng dần + `requestAnimationFrame` + smart auto-scroll.
- [ ] Sửa các lỗi state/listener: tách `syncUI` khỏi `#prompt`, sync range `#max-tokens` trong `loadConfig()`, lưu preset đang chọn, xử lý `clear-chat` race condition và cập nhật Inspector khi abort.
- [ ] Hỗ trợ `reasoning_content` (thinking block thu gọn) và hiển thị `usage` / `finish_reason`.
- [ ] Render Markdown + code block (có sanitize + CSP) + nút copy code.
- [ ] Tối ưu mobile: `100dvh`, `env(safe-area-inset-bottom)`, input `font-size >= 16px`, dynamic `theme-color`, `aria-expanded` / `Escape`.
- [ ] Thêm `manifest.json` + icon để cài thành PWA.
- [ ] Dọn `cloudflare-deploy-check.txt`, bổ sung `node --check sse-parser.mjs`, tách artifact deploy tĩnh và thống nhất nguồn deploy.

### Giai đoạn 2 — Chuẩn bị cho Agent loop
- [ ] Hỗ trợ `tools` và streaming `tool_calls` trong request builder và SSE parser.
- [ ] Lưu đa hội thoại và lịch sử phiên bằng **IndexedDB** (thay vì mất sạch khi reload).
- [ ] Thiết kế UI **step cards** (thu gọn được từng tool call + kết quả) và thẻ **Human-in-the-loop Approval** (Approve / Reject trước khi sửa file hoặc chạy lệnh nguy hiểm).
- [ ] Cân nhắc mốc chuyển stack sang **Vite + TypeScript + Preact/React/Svelte** khi độ phức tạp state machine của tool-call và diff viewer vượt ngưỡng dễ bảo trì bằng DOM thuần.

### Giai đoạn 3 — Gắn Execution Backend
- [ ] Dựng **Cloudflare Worker proxy** để ẩn API key, xử lý CORS, xác thực người dùng và rate limit.
- [ ] **MVP:** bắt đầu bằng GitHub toolset tối thiểu (đọc cây thư mục → đọc file → đề xuất patch → tạo branch/PR) **hoặc** kết nối trực tiếp tới remote runner cá nhân qua SSE/WebSocket.
- [ ] Bổ sung **unified diff viewer** tối ưu màn hình dọc và cơ chế reconnect/resume theo `session_id` khi mở lại app từ chế độ nền.
