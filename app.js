(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const presets = {
    fpt: { endpoint: "https://token-api.fpt.ai/v1/chat/completions", model: "GLM-5.4", topK: true },
    openai: { endpoint: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini", topK: false },
    custom: null,
  };
  const storageKey = "openai_compat_playground_v1";
  const state = {
    messages: [],
    demo: false,
    stream: true,
    controller: null,
    activeTab: "chat",
    raw: "",
    status: "",
    latency: null,
    chunks: 0,
    chars: 0,
    keys: {},
    keyOrigin: "",
  };
  const fields = {
    endpoint: $("endpoint"), key: $("api-key"), model: $("model"), system: $("system-prompt"),
    temperature: $("temperature"), maxTokens: $("max-tokens-number"), topP: $("top-p"),
    enableTopK: $("enable-top-k"), topK: $("top-k"), presence: $("presence"),
    frequency: $("frequency"), enableStop: $("enable-stop"), stop: $("stop"),
    saveKey: $("save-key"), stream: $("stream"),
  };

  function toast(message) {
    const node = $("toast");
    node.textContent = message;
    node.classList.add("visible");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => node.classList.remove("visible"), 2200);
  }

  function readStorage() {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || "null");
    } catch {
      return null;
    }
  }

  const chatKey = `${storageKey}_chat_v1`;

  // The conversation survives a reload; saving happens after full renders only,
  // not per streamed token.
  function saveChat() {
    try {
      localStorage.setItem(chatKey, JSON.stringify(state.messages));
    } catch {
      toast("Không thể lưu hội thoại trong trình duyệt này");
    }
  }

  function loadChat() {
    try {
      const stored = localStorage.getItem(chatKey);
      if (!stored) return;
      const saved = JSON.parse(stored);
      if (!Array.isArray(saved)) {
        toast("Không thể tải hội thoại đã lưu trong trình duyệt");
        return;
      }
      state.messages = saved.flatMap((message) => {
        if (!message || !["user", "assistant", "error"].includes(message.role) || typeof message.content !== "string") return [];
        const restored = { role: message.role, content: message.content };
        if (message.placeholder === true) restored.placeholder = true;
        const meta = message.meta;
        if (meta && typeof meta.model === "string" && Number.isFinite(meta.latency)
          && typeof meta.stream === "boolean" && typeof meta.demo === "boolean"
          && (meta.details === undefined || (Array.isArray(meta.details) && meta.details.every((detail) => typeof detail === "string")))) {
          restored.meta = { model: meta.model, latency: meta.latency, stream: meta.stream, demo: meta.demo, details: meta.details || [] };
        }
        return [restored];
      });
      if (state.messages.length !== saved.length) toast("Một số tin nhắn đã lưu không hợp lệ và bị bỏ qua");
    } catch {
      toast("Không thể tải hội thoại đã lưu trong trình duyệt");
    }
  }

  function originOf(url) {
    try { return new URL(url).origin; } catch { return ""; }
  }

  // Each API key belongs to one origin, so it is never carried over to another provider.
  function switchKey() {
    const next = originOf(fields.endpoint.value.trim());
    if (next === state.keyOrigin) return;
    if (state.keyOrigin) state.keys[state.keyOrigin] = fields.key.value;
    fields.key.value = state.keys[next] ?? (state.keyOrigin ? "" : fields.key.value);
    state.keyOrigin = next;
  }

  function syncPreset() {
    const endpoint = fields.endpoint.value.trim();
    const match = Object.keys(presets).find((name) => presets[name]?.endpoint === endpoint) || "custom";
    document.querySelectorAll(".preset").forEach((item) => item.classList.toggle("active", item.dataset.preset === match));
  }

  function saveConfig() {
    if (state.keyOrigin) state.keys[state.keyOrigin] = fields.key.value;
    const config = {
      version: 2,
      endpoint: fields.endpoint.value.trim(), model: fields.model.value.trim(),
      system: fields.system.value, temperature: Number(fields.temperature.value),
      maxTokens: Number(fields.maxTokens.value) || 1024, topP: Number(fields.topP.value),
      enableTopK: fields.enableTopK.checked, topK: Number(fields.topK.value),
      presence: Number(fields.presence.value), frequency: Number(fields.frequency.value),
      enableStop: fields.enableStop.checked, stop: fields.stop.value, stream: fields.stream.checked,
      saveKey: fields.saveKey.checked, apiKeys: fields.saveKey.checked ? state.keys : {},
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(config));
    } catch {
      toast("Không thể lưu cấu hình trong trình duyệt này");
    }
  }

  function loadConfig() {
    const saved = readStorage();
    if (!saved) return;
    for (const [key, input] of Object.entries(fields)) {
      const prop = ({
        endpoint: "endpoint", model: "model", system: "system", temperature: "temperature",
        maxTokens: "maxTokens", topP: "topP", enableTopK: "enableTopK", topK: "topK",
        presence: "presence", frequency: "frequency", enableStop: "enableStop", stop: "stop",
        saveKey: "saveKey", stream: "stream",
      })[key];
      if (saved[prop] !== undefined && input.type === "checkbox") input.checked = Boolean(saved[prop]);
      else if (saved[prop] !== undefined) input.value = saved[prop];
    }
    // Older configs enabled stop="END" by default, which truncated replies.
    if (!saved.version && saved.stop === "END") fields.enableStop.checked = false;
    if (saved.saveKey) {
      state.keys = { ...saved.apiKeys };
      const key = state.keys[originOf(fields.endpoint.value.trim())] ?? saved.apiKey;
      if (typeof key === "string") fields.key.value = key;
    }
    state.stream = fields.stream.checked;
  }

  function payload(messages) {
    const entries = [];
    if (fields.system.value.trim()) entries.push({ role: "system", content: fields.system.value.trim() });
    entries.push(...messages.filter((message) => ["user", "assistant"].includes(message.role) && message.content && !message.placeholder)
      .map(({ role, content }) => ({ role, content })));
    const body = {
      model: fields.model.value.trim() || "GLM-5.4",
      messages: entries.length ? entries : [{ role: "user", content: $("prompt").value.trim() || "Xin chào" }],
      temperature: Number(fields.temperature.value),
      max_tokens: Number(fields.maxTokens.value) || 1024,
      top_p: Number(fields.topP.value),
      presence_penalty: Number(fields.presence.value),
      frequency_penalty: Number(fields.frequency.value),
      stream: fields.stream.checked,
    };
    // OpenAI only reports usage for streams when asked; other providers may reject the option.
    if (body.stream && originOf(fields.endpoint.value.trim()) === "https://api.openai.com") body.stream_options = { include_usage: true };
    if (fields.enableTopK.checked) body.top_k = Number(fields.topK.value) || 0;
    if (fields.enableStop.checked && fields.stop.value.trim()) body.stop = fields.stop.value.trim();
    return body;
  }

  function shellQuote(value) {
    return `'${String(value).replace(/'/g, "'\\''")}'`;
  }

  function buildCurl() {
    const endpoint = fields.endpoint.value.trim() || presets.fpt.endpoint;
    const token = $("reveal-key").checked && fields.key.value ? fields.key.value : "YOUR_API_KEY";
    return `curl -X POST ${shellQuote(endpoint)} \\\n  -H ${shellQuote("Content-Type: application/json")} \\\n  -H ${shellQuote(`Authorization: Bearer ${token}`)} \\\n  -d ${shellQuote(JSON.stringify(payload(state.messages), null, 2))}`;
  }

  function syncUI() {
    $("temperature-value").value = fields.temperature.value;
    $("top-p-value").value = fields.topP.value;
    $("presence-value").value = fields.presence.value;
    $("frequency-value").value = fields.frequency.value;
    fields.topK.disabled = !fields.enableTopK.checked;
    fields.stop.disabled = !fields.enableStop.checked;
    const hasKey = Boolean(fields.key.value.trim());
    $("key-status").textContent = hasKey ? "Đã nhập" : "Chưa nhập";
    $("key-status").className = hasKey ? "success-text" : "warning-text";
    let host = "endpoint";
    try { host = new URL(fields.endpoint.value).host || host; } catch {}
    $("model-badge").textContent = `${fields.model.value.trim() || "model"} · ${host}`;
    $("mode-label").textContent = state.demo ? "Mô phỏng" : "API thật";
    $("mode-toggle").querySelector(".status-dot").style.background = state.demo ? "#f59e0b" : "#10b981";
    $("composer-hint").textContent = state.demo
      ? "Đang mô phỏng — không gửi request thật."
      : fields.saveKey.checked ? "API key đang được lưu cục bộ trên trình duyệt." : "API key chỉ được giữ trong phiên hiện tại.";
    $("message-count").textContent = `${state.messages.length} tin nhắn`;
    $("empty-state").classList.toggle("hidden", state.messages.length > 0);
    $("curl-preview").textContent = buildCurl();
    $("json-preview").textContent = JSON.stringify(payload(state.messages), null, 2);
    saveConfig();
  }

  const bubbles = new WeakMap();
  let streamFrame = 0;

  // While streaming, update only the active bubble, at most once per frame.
  function scheduleStreamRender(message) {
    if (streamFrame) return;
    streamFrame = requestAnimationFrame(() => {
      streamFrame = 0;
      const content = bubbles.get(message);
      if (!content) return;
      const box = $("messages");
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      renderMarkdown(content, message.content);
      if (atBottom) box.scrollTop = box.scrollHeight;
    });
  }

  function renderMessages() {
    // A pending frame would overwrite the metadata added by this full render.
    cancelAnimationFrame(streamFrame);
    streamFrame = 0;
    const list = $("message-list");
    list.replaceChildren();
    for (const message of state.messages) {
      const row = document.createElement("div");
      row.className = `message ${message.role === "user" ? "user" : message.role === "error" ? "error" : "assistant"}`;
      const bubble = document.createElement("div");
      bubble.className = "message-bubble";
      const content = document.createElement("div");
      content.className = "md-content";
      renderMarkdown(content, message.content);
      bubbles.set(message, content);
      bubble.append(content);
      if (message.meta) {
        const meta = document.createElement("div");
        meta.className = "message-meta";
        const { model, latency, stream, demo, details = [] } = message.meta;
        meta.textContent = [model, `${latency} ms`, stream ? "stream" : "json", ...(demo ? ["mô phỏng"] : []), ...details].join(" · ");
        bubble.append(meta);
      }
      row.append(bubble);
      list.append(row);
    }
    $("messages").scrollTop = $("messages").scrollHeight;
    saveChat();
  }

  function updateInspector() {
    $("request-status").textContent = state.status || "Chưa có request";
    $("latency").textContent = state.latency == null ? "—" : `${state.latency} ms`;
    $("chunks").textContent = state.chunks ? String(state.chunks) : "—";
    $("characters").textContent = state.chars ? String(state.chars) : "—";
    $("raw-preview").textContent = state.raw || "// Chưa có dữ liệu. Hãy gửi tin nhắn ở tab Chat.";
  }

  function setGenerating(active) {
    $("send").classList.toggle("hidden", active);
    $("stop-request").classList.toggle("hidden", !active);
    $("prompt").disabled = active;
  }

  function demoReply(question) {
    if (/hố đen|black.?hole/i.test(question)) {
      return "Đây là phản hồi **mô phỏng** để kiểm tra giao diện.\\n\\nHố đen thường hình thành khi lõi của một ngôi sao rất lớn sụp đổ dưới lực hấp dẫn sau khi cạn nhiên liệu. Ranh giới mà ánh sáng không thể thoát ra gọi là chân trời sự kiện.";
    }
    return `Đây là phản hồi **mô phỏng** từ cấu hình hiện tại:\\n\\n- Model: ${fields.model.value || "GLM-5.4"}\\n- temperature: ${fields.temperature.value} · top_p: ${fields.topP.value} · max_tokens: ${fields.maxTokens.value}\\n- stream: ${fields.stream.checked ? "bật" : "tắt"}\\n\\nBạn có thể mở tab cURL & JSON để xem request body.`;
  }

  async function runDemo(assistant, question, started) {
    const answer = demoReply(question).replace(/\\n/g, "\n");
    let raw = [];
    let count = 0;
    if (fields.stream.checked) {
      const words = answer.split(/(\s+)/).filter(Boolean);
      for (const word of words) {
        if (state.controller.signal.aborted) break;
        assistant.content += word;
        count++;
        if (count <= 30) raw.push(`data: ${JSON.stringify({ choices: [{ delta: { content: word } }] })}`);
        scheduleStreamRender(assistant);
        await new Promise((resolve) => setTimeout(resolve, 18));
      }
      if (count > 30) raw.push(`... (${count - 30} chunks tiếp theo)`);
      raw.push("data: [DONE]");
    } else {
      await new Promise((resolve) => setTimeout(resolve, 350));
      assistant.content = answer;
      count = 1;
      raw.push(JSON.stringify({ choices: [{ message: { role: "assistant", content: answer } }] }, null, 2));
    }
    state.latency = Math.round(performance.now() - started);
    state.chunks = count;
    state.chars = assistant.content.length;
    state.status = "200 OK (Mô phỏng)";
    state.raw = raw.join("\n");
    assistant.meta = { model: fields.model.value || "GLM-5.4", latency: state.latency, stream: fields.stream.checked, demo: true };
    renderMessages();
    updateInspector();
  }

  function errorText(error) {
    return typeof error === "string" ? error : error?.message || JSON.stringify(error);
  }

  function describeReply({ ttft, finish, usage }) {
    const warnings = { length: " ⚠ bị cắt do max_tokens", content_filter: " ⚠ bị lọc nội dung" };
    const details = [];
    if (ttft != null) details.push(`token đầu ${ttft} ms`);
    if (finish) details.push(`finish_reason: ${finish}${warnings[finish] || ""}`);
    if (usage) details.push(`token: ${usage.prompt_tokens ?? "?"} vào, ${usage.completion_tokens ?? "?"} ra`);
    return details;
  }

  async function readStream(response, assistant, started) {
    const rawLines = [];
    const reply = { count: 0, ttft: null, finish: null, usage: null };
    let failure = null;
    try {
      const { done } = await consumeSse(response.body, (data) => {
        if (rawLines.length < 60) rawLines.push(`data: ${data}`);
        else if (rawLines.length === 60) rawLines.push("... (đã cắt bớt log hiển thị)");
        let event;
        try { event = JSON.parse(data); } catch { return; } // Ignore non-JSON events.
        if (event?.error) {
          failure ??= errorText(event.error);
          if (rawLines.length > 60) rawLines.push(`data: ${data}`); // Always keep the error.
          return;
        }
        const choice = event?.choices?.[0];
        reply.finish = choice?.finish_reason ?? reply.finish;
        reply.usage = event?.usage ?? reply.usage;
        const text = choice?.delta?.content ?? choice?.text ?? "";
        if (reply.ttft === null && (text || choice?.delta?.reasoning_content)) reply.ttft = Math.round(performance.now() - started);
        if (!text) return;
        assistant.content += text;
        reply.count++;
        scheduleStreamRender(assistant);
      }, { signal: state.controller?.signal });
      if (done) rawLines.push("data: [DONE]");
    } finally {
      state.raw = rawLines.join("\n"); // Keep the log even when the stream fails.
    }
    if (failure) throw new Error(`Lỗi trong stream: ${failure}`);
    return reply;
  }

  async function readJson(response, assistant) {
    const json = await response.json();
    state.raw = JSON.stringify(json, null, 2);
    if (json?.error) throw new Error(`API trả lỗi: ${errorText(json.error)}`);
    const choice = json?.choices?.[0];
    assistant.content = choice?.message?.content ?? choice?.text ?? "";
    return { count: 1, ttft: null, finish: choice?.finish_reason, usage: json?.usage };
  }

  async function handleSend(event) {
    event.preventDefault();
    if (state.controller || !$("prompt").value.trim()) return;
    const question = $("prompt").value.trim();
    state.messages.push({ role: "user", content: question });
    $("prompt").value = "";
    $("prompt").style.height = "auto";
    const assistant = { role: "assistant", content: "" };
    state.messages.push(assistant);
    state.controller = new AbortController();
    const started = performance.now();
    Object.assign(state, { raw: "", status: "", latency: null, chunks: 0, chars: 0 });
    updateInspector();
    setGenerating(true);
    syncUI();
    renderMessages();
    try {
      if (state.demo) {
        await runDemo(assistant, question, started);
        return;
      }
      switchKey();
      const endpoint = fields.endpoint.value.trim();
      if (!fields.key.value.trim()) throw new Error("Bạn chưa nhập API Key. Hãy nhập Bearer token hoặc bật chế độ Mô phỏng.");
      let url;
      try { url = new URL(endpoint); } catch { throw new Error("Endpoint URL không hợp lệ."); }
      if (url.protocol !== "https:") throw new Error("Endpoint URL phải bắt đầu bằng https://");
      const body = payload(state.messages.slice(0, -1));
      const response = await fetch(url.href, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${fields.key.value.trim()}` },
        body: JSON.stringify(body),
        signal: state.controller.signal,
      });
      state.status = `${response.status} ${response.statusText}`;
      if (!response.ok) {
        const text = await response.text();
        state.raw = text || state.status;
        updateInspector();
        throw new Error(`HTTP ${response.status} ${response.statusText}${text ? `\n${text.slice(0, 600)}` : ""}`);
      }
      // Some providers ignore stream=true and answer with plain JSON.
      const isJson = response.headers.get("content-type")?.includes("application/json");
      const streamed = fields.stream.checked && Boolean(response.body) && !isJson;
      const reply = streamed ? await readStream(response, assistant, started) : await readJson(response, assistant);
      if (!assistant.content) {
        assistant.content = "(Phản hồi không có nội dung text)";
        assistant.placeholder = true;
      }
      state.latency = Math.round(performance.now() - started);
      state.chunks = reply.count;
      state.chars = assistant.placeholder ? 0 : assistant.content.length;
      assistant.meta = { model: body.model, latency: state.latency, stream: streamed, demo: false, details: describeReply(reply) };
      renderMessages();
      updateInspector();
    } catch (error) {
      if (error.name === "AbortError") {
        if (!assistant.content) {
          assistant.content = "(Đã dừng phản hồi)";
          assistant.placeholder = true;
        }
        toast("Đã dừng phản hồi");
      } else {
        // Keep any text that had already streamed in.
        if (!assistant.content) state.messages = state.messages.filter((message) => message !== assistant);
        state.messages.push({ role: "error", content: error.message === "Failed to fetch"
          ? "Không thể kết nối từ trình duyệt. Có thể do lỗi mạng hoặc CORS; hãy kiểm tra endpoint hoặc dùng lệnh cURL."
          : error.message });
        if (!state.status) state.status = "Lỗi kết nối";
      }
      renderMessages();
      updateInspector();
    } finally {
      state.controller = null;
      setGenerating(false);
      syncUI();
    }
  }

  function switchTab(tab) {
    state.activeTab = tab;
    document.querySelectorAll(".tab").forEach((button) => button.classList.toggle("active", button.dataset.tab === tab));
    document.querySelectorAll(".panel").forEach((panel) => panel.classList.toggle("hidden", panel.id !== `panel-${tab}`));
    if (tab === "curl") syncUI(); // Pick up the unsent prompt in the previews.
  }

  document.querySelectorAll(".preset").forEach((button) => button.addEventListener("click", () => {
    document.querySelectorAll(".preset").forEach((item) => item.classList.toggle("active", item === button));
    const preset = presets[button.dataset.preset];
    if (preset) {
      fields.endpoint.value = preset.endpoint;
      fields.model.value = preset.model;
      fields.enableTopK.checked = preset.topK;
      fields.enableStop.checked = false;
      switchKey();
      if (button.dataset.preset === "openai") fields.topK.value = "40";
      toast(`Đã áp dụng preset ${button.textContent}`);
    }
    syncUI();
  }));
  document.querySelectorAll(".tab").forEach((button) => button.addEventListener("click", () => switchTab(button.dataset.tab)));
  document.querySelectorAll(".suggestion").forEach((button) => button.addEventListener("click", () => {
    $("prompt").value = button.dataset.prompt;
    $("prompt").focus();
  }));
  document.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", async () => {
    const text = $(button.dataset.copy).textContent;
    try {
      await navigator.clipboard.writeText(text);
      toast("Đã sao chép vào clipboard");
    } catch {
      toast("Không thể sao chép. Hãy cấp quyền clipboard cho trang.");
    }
  }));
  $("message-list").addEventListener("click", async (event) => {
    const button = event.target.closest(".code-copy");
    if (!button) return;
    const text = button.closest(".md-code")?.querySelector("pre")?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(text);
      toast("Đã sao chép vào clipboard");
    } catch {
      toast("Không thể sao chép. Hãy cấp quyền clipboard cho trang.");
    }
  });
  // The prompt and max_tokens inputs have their own listeners below.
  document.querySelectorAll("input, textarea").forEach((node) => {
    if (["prompt", "max-tokens", "max-tokens-number"].includes(node.id)) return;
    node.addEventListener("input", syncUI);
    node.addEventListener("change", syncUI);
  });
  fields.endpoint.addEventListener("change", () => {
    switchKey();
    syncPreset();
    syncUI();
  });
  fields.maxTokens.addEventListener("input", () => {
    $("max-tokens").value = Math.min(8192, Math.max(64, Number(fields.maxTokens.value) || 64));
    syncUI();
  });
  $("max-tokens").addEventListener("input", () => {
    fields.maxTokens.value = $("max-tokens").value;
    syncUI();
  });
  $("chat-form").addEventListener("submit", handleSend);
  $("prompt").addEventListener("input", () => {
    $("prompt").style.height = "auto";
    $("prompt").style.height = `${Math.min($("prompt").scrollHeight, 140)}px`;
  });
  $("prompt").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      $("chat-form").requestSubmit();
    }
  });
  $("stop-request").addEventListener("click", () => state.controller?.abort());
  $("mode-toggle").addEventListener("click", () => {
    state.demo = !state.demo;
    syncUI();
    toast(state.demo ? "Đã bật chế độ Mô phỏng" : "Đã chuyển sang gọi API thật");
  });
  $("show-key").addEventListener("click", () => {
    fields.key.type = fields.key.type === "password" ? "text" : "password";
    $("show-key").textContent = fields.key.type === "password" ? "Hiện" : "Ẩn";
  });
  $("reset-params").addEventListener("click", () => {
    fields.temperature.value = "1";
    fields.maxTokens.value = "1024";
    $("max-tokens").value = "1024";
    fields.topP.value = "0.9";
    fields.enableTopK.checked = true;
    fields.topK.value = "40";
    fields.presence.value = "0";
    fields.frequency.value = "0";
    fields.enableStop.checked = false;
    fields.stop.value = "END";
    fields.stream.checked = true;
    syncUI();
    toast("Đã khôi phục tham số mặc định");
  });
  $("clear-chat").addEventListener("click", () => {
    state.controller?.abort();
    state.messages = [];
    state.raw = "";
    state.status = "";
    state.latency = null;
    state.chunks = 0;
    state.chars = 0;
    renderMessages();
    updateInspector();
    syncUI();
    toast("Đã xóa lịch sử hội thoại");
  });
  function applyTheme(dark) {
    document.body.classList.toggle("dark", dark);
    document.querySelector('meta[name="theme-color"]').setAttribute("content", dark ? "#020617" : "#f8fafc");
    try { localStorage.setItem(`${storageKey}_dark`, String(dark)); } catch {}
  }
  $("theme-toggle").addEventListener("click", () => applyTheme(!document.body.classList.contains("dark")));
  function closeSidebar() {
    $("sidebar").classList.remove("open");
    $("backdrop").classList.remove("visible");
  }
  $("open-sidebar").addEventListener("click", () => {
    $("sidebar").classList.add("open");
    $("backdrop").classList.add("visible");
  });
  $("close-sidebar").addEventListener("click", closeSidebar);
  $("backdrop").addEventListener("click", closeSidebar);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeSidebar();
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth > 760) closeSidebar();
  });

  loadConfig();
  loadChat();
  state.keyOrigin = originOf(fields.endpoint.value.trim());
  $("max-tokens").value = fields.maxTokens.value;
  syncPreset();
  try { document.body.classList.toggle("dark", localStorage.getItem(`${storageKey}_dark`) === "true"); } catch {}
  renderMessages();
  syncUI();
  updateInspector();
})();
