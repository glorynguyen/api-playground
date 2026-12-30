// Compatibility checks for OpenAI-style chat APIs. Never logs headers or keys.
(() => {
  "use strict";

  const LABELS = { ok: "✓ Đạt", fail: "✗ Lỗi", unknown: "? Không xác định", skip: "– Bỏ qua" };
  const result = (status, note = "") => ({ status, note });
  const ask = (content, extra = {}) => ({ messages: [{ role: "user", content }], ...extra });
  const textOf = (reply) => reply.message?.content ?? "";

  const checks = [
    { name: "stream", request: ask("Reply with the single word: OK", { stream: true }),
      verify: (r) => r.streamed && r.text ? result("ok", r.done ? "" : "Thiếu [DONE]")
        : result("fail", r.streamed ? "Stream không có nội dung" : "Trả JSON thay vì stream") },
    { name: "system prompt",
      request: { messages: [{ role: "system", content: "Always answer with the single word PINEAPPLE." }, { role: "user", content: "Say hello." }] },
      verify: (r) => /pineapple/i.test(textOf(r)) ? result("ok") : result("unknown", "Model không làm theo system prompt") },
    { name: "stop", request: ask("Repeat exactly: alpha STOPHERE omega", { stop: "STOPHERE" }),
      verify: (r) => /STOPHERE/.test(textOf(r)) ? result("fail", "Tham số bị bỏ qua")
        : /alpha/i.test(textOf(r)) && !/omega/i.test(textOf(r)) ? result("ok") : result("unknown", "Câu trả lời không đủ để kết luận") },
    { name: "max_tokens", limit: 5, request: ask("Count from 1 to 100."),
      verify: (r) => r.usage?.completion_tokens > 5 ? result("fail", "Trả nhiều token hơn giới hạn")
        : r.finish === "length" ? result("ok") : result("unknown", `finish_reason: ${r.finish ?? "không có"}`) },
    { name: "top_k", request: ask("Reply with the single word: OK", { top_k: 1 }),
      verify: () => result("unknown", "API không báo lỗi, nhưng không kiểm chứng được tham số có tác dụng") },
    { name: "JSON mode", request: ask('Return a JSON object with the key "ok" set to true.', { response_format: { type: "json_object" } }),
      verify: (r) => {
        try { if (typeof JSON.parse(textOf(r)) === "object") return result("ok"); } catch {}
        return result("fail", "Nội dung trả về không phải JSON");
      } },
    { name: "tool calling",
      request: ask("What is the weather in Hanoi? Use the tool.", { tools: [{ type: "function", function: {
        name: "get_weather", description: "Get the weather of a city",
        parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } }] }),
      verify: (r) => r.message?.tool_calls?.length ? result("ok") : result("unknown", "Model không gọi tool") },
  ];

  const errorText = (error) => (typeof error === "string" ? error : error?.message || JSON.stringify(error));

  // Some servers echo the key back in error messages.
  const redact = (text, key) => (key ? String(text).split(key).join("***") : String(text));
  const clip = (text) => (text.length > 500 ? `${text.slice(0, 500)}…` : text);

  async function send(config, body, trace = {}) {
    // A retry reuses the trace, so drop what the previous attempt recorded.
    Object.assign(trace, { request: body, http: undefined, finish: undefined, answer: undefined, ms: undefined });
    const started = Date.now();
    try {
      return await exchange(config, body, trace);
    } finally {
      trace.ms = Date.now() - started;
    }
  }

  async function exchange(config, body, trace) {
    const response = await config.fetch(config.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.key}` },
      body: JSON.stringify(body),
      signal: config.signal,
    });
    trace.http = response.status;
    const fail = (message) => Object.assign(new Error(message), { http: response.status });
    if (!response.ok) throw fail(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
    const isJson = response.headers.get("content-type")?.includes("application/json");
    if (body.stream && !isJson) {
      const reply = { streamed: true, text: "" };
      let failure = "";
      const { done } = await globalThis.consumeSse(response.body, (data) => {
        let event;
        try { event = JSON.parse(data); } catch { return; }
        if (event?.error) failure ||= errorText(event.error);
        reply.text += event?.choices?.[0]?.delta?.content ?? "";
        trace.finish = event?.choices?.[0]?.finish_reason ?? trace.finish;
      }, { signal: config.signal });
      trace.answer = clip(redact(reply.text, config.key));
      if (failure) throw fail(failure);
      return { ...reply, done };
    }
    const json = await response.json();
    if (json?.error) throw fail(errorText(json.error));
    const choice = json?.choices?.[0];
    if (!choice) throw fail("Phản hồi không có choices");
    trace.finish = choice.finish_reason;
    const tools = choice.message?.tool_calls;
    trace.answer = clip(redact(tools?.length ? JSON.stringify(tools) : choice.message?.content ?? "", config.key));
    return { streamed: false, message: choice.message, finish: choice.finish_reason, usage: json.usage };
  }

  // Rate limits, server errors and network errors say nothing about support.
  function describeError(error) {
    if (!error.http) return result("unknown", `Không kết nối được (mạng hoặc CORS): ${error.message}`);
    return result(error.http === 429 || error.http >= 500 ? "unknown" : "fail", error.message);
  }

  async function runCompatChecks(config, onResult) {
    let tokenField = "max_tokens";
    const body = (request, limit = 200) => ({ model: config.model, [tokenField]: limit, ...request });
    const report = (name, outcome, evidence) =>
      onResult({ name, status: outcome.status, note: redact(outcome.note, config.key), evidence });
    const first = {};
    const basic = () => send(config, body(ask("Reply with the single word: OK")), first);
    try {
      let reply;
      try {
        reply = await basic();
      } catch (error) {
        if (!/max_completion_tokens/.test(error.message)) throw error;
        tokenField = "max_completion_tokens";
        reply = await basic();
      }
      report("chat cơ bản", textOf(reply)
        ? result("ok", tokenField === "max_tokens" ? "" : "Chỉ nhận max_completion_tokens, không nhận max_tokens")
        : result("unknown", "Phản hồi hợp lệ nhưng không có text"), first);
    } catch (error) {
      if (config.signal?.aborted) return;
      report("chat cơ bản", error.http ? result("fail", error.message) : describeError(error), first);
      for (const check of checks) report(check.name, result("skip", "Chat cơ bản chưa chạy được"));
      return;
    }
    for (const check of checks) {
      if (config.signal?.aborted) return;
      const trace = {};
      try {
        report(check.name, check.verify(await send(config, body(check.request, check.limit), trace)), trace);
      } catch (error) {
        if (config.signal?.aborted) return;
        report(check.name, describeError(error), trace);
      }
    }
  }

  // Markdown report for sharing. Holds no key, and drops the URL's query string.
  function buildCompatReport({ model, endpoint, date, rows }) {
    let target = endpoint;
    try { const url = new URL(endpoint); target = url.origin + url.pathname; } catch {}
    const cell = (value) => String(value ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ");
    const lines = rows.map(({ name, status, note, evidence = {} }) =>
      `| ${[name, LABELS[status], note, evidence.http, evidence.finish, evidence.ms].map(cell).join(" | ")} |`);
    return [
      `# Kiểm tra tương thích: ${model}`, "", `- Endpoint: ${target}`, `- Thời điểm: ${date}`, "",
      "| Mục | Kết quả | Ghi chú | HTTP | finish_reason | ms |", "|---|---|---|---|---|---|", ...lines, "",
    ].join("\n");
  }

  // OpenAI-style APIs list their models next to the chat endpoint.
  async function fetchModels({ endpoint, key, fetch }) {
    const url = new URL(endpoint);
    const path = url.pathname.replace(/\/chat\/completions\/?$/, "/models");
    if (url.protocol !== "https:" || path === url.pathname) throw new Error("Endpoint cần là https:// và kết thúc bằng /chat/completions.");
    url.pathname = path;
    const response = await fetch(url.href, { headers: { Authorization: `Bearer ${key}` } });
    if (!response.ok) throw new Error(redact(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`, key));
    const json = await response.json();
    const list = Array.isArray(json) ? json : json?.data;
    const ids = Array.isArray(list) ? list.map((item) => item?.id).filter((id) => typeof id === "string" && id) : [];
    if (!ids.length) throw new Error("API không trả về danh sách model.");
    return [...new Set(ids)].sort();
  }

  globalThis.fetchModels = fetchModels;
  globalThis.buildCompatReport = buildCompatReport;
  globalThis.runCompatChecks = runCompatChecks;
  if (typeof document === "undefined") return;

  const $ = (id) => document.getElementById(id);
  let controller = null;
  let rows = [];
  let tested = null;

  const copyButton = document.createElement("button");
  copyButton.type = "button";
  copyButton.className = "copy-button hidden";
  copyButton.textContent = "Sao chép báo cáo";
  $("compat-summary").after(copyButton);
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(buildCompatReport({ ...tested, rows }));
      copyButton.textContent = "Đã sao chép";
    } catch {
      copyButton.textContent = "Không sao chép được";
    }
  });

  function evidenceBlock({ request, http, finish, answer, ms }) {
    const details = document.createElement("details");
    const label = document.createElement("summary");
    label.className = "muted small";
    label.textContent = "Chi tiết";
    const pre = document.createElement("pre");
    pre.style.whiteSpace = "pre-wrap";
    pre.style.overflowWrap = "anywhere";
    pre.textContent = [
      `HTTP: ${http ?? "không có phản hồi"} · ${ms} ms`,
      `finish_reason: ${finish ?? "không có"}`,
      `Trả lời: ${answer || "(trống)"}`,
      `Request: ${JSON.stringify(request, null, 2)}`,
    ].join("\n");
    details.append(label, pre);
    return details;
  }

  function addRow(entry) {
    const { name, status, note, evidence } = entry;
    rows.push(entry);
    const row = document.createElement("div");
    const heading = document.createElement("div");
    heading.className = "field-heading";
    const title = document.createElement("strong");
    title.textContent = name;
    const badge = document.createElement("span");
    badge.className = status === "ok" ? "success-text" : status === "skip" ? "muted" : "warning-text";
    badge.textContent = LABELS[status];
    heading.append(title, badge);
    row.append(heading);
    if (note) {
      const detail = document.createElement("p");
      detail.className = "muted small";
      detail.style.overflowWrap = "anywhere";
      detail.textContent = note;
      row.append(detail);
    }
    if (evidence) row.append(evidenceBlock(evidence));
    $("compat-results").append(row);
  }

  $("compat-run").addEventListener("click", async () => {
    if (controller) return controller.abort();
    const endpoint = $("endpoint").value.trim();
    const key = $("api-key").value.trim();
    const model = $("model").value.trim();
    const summary = $("compat-summary");
    $("compat-results").replaceChildren();
    copyButton.classList.add("hidden");
    rows = [];
    if (!endpoint.startsWith("https://") || !key || !model) {
      summary.textContent = "Cần endpoint https://, API key và tên model.";
      return;
    }
    controller = new AbortController();
    $("compat-run").textContent = "Dừng";
    summary.textContent = `Đang kiểm tra ${model} · ${endpoint}`;
    tested = { model, endpoint, date: new Date().toISOString() };
    await runCompatChecks({ endpoint, key, model, signal: controller.signal, fetch: (...args) => fetch(...args) }, addRow);
    summary.textContent = `${controller.signal.aborted ? "Đã dừng" : "Đã kiểm tra"}: ${model} · ${endpoint}`;
    $("compat-run").textContent = "Chạy kiểm tra";
    copyButton.textContent = "Sao chép báo cáo";
    copyButton.classList.toggle("hidden", rows.length === 0);
    controller = null;
  });

  const listButton = document.createElement("button");
  listButton.type = "button";
  listButton.className = "text-button";
  listButton.textContent = "Lấy danh sách model";
  const picker = document.createElement("select");
  picker.className = "hidden";
  picker.style.width = "100%";
  picker.style.fontSize = "16px"; // Smaller text makes iOS zoom in on focus.
  picker.setAttribute("aria-label", "Chọn model");
  const listStatus = document.createElement("p");
  listStatus.className = "muted small";
  listStatus.setAttribute("role", "status");
  $("model").after(listButton, picker, listStatus);

  // A list belongs to one endpoint and key, so drop it when either changes.
  let listVersion = 0;
  function clearModels() {
    listVersion++;
    picker.classList.add("hidden");
    picker.replaceChildren();
    listStatus.textContent = "";
    listButton.disabled = false;
  }
  for (const id of ["endpoint", "api-key"]) $(id).addEventListener("input", clearModels);
  document.querySelectorAll(".preset").forEach((button) => button.addEventListener("click", clearModels));

  listButton.addEventListener("click", async () => {
    clearModels();
    const version = listVersion;
    const endpoint = $("endpoint").value.trim();
    const key = $("api-key").value.trim();
    if (!key) {
      listStatus.textContent = "Cần nhập API key trước.";
      return;
    }
    listButton.disabled = true;
    listStatus.textContent = "Đang tải…";
    try {
      const ids = await fetchModels({ endpoint, key, fetch: (...args) => fetch(...args) });
      if (version !== listVersion) return;
      picker.append(new Option(`Chọn trong ${ids.length} model…`, ""), ...ids.map((id) => new Option(id, id)));
      picker.classList.remove("hidden");
      listStatus.textContent = "";
    } catch (error) {
      if (version === listVersion) listStatus.textContent = error.message;
    }
    if (version === listVersion) listButton.disabled = false;
  });

  picker.addEventListener("change", () => {
    if (!picker.value) return;
    $("model").value = picker.value;
    $("model").dispatchEvent(new Event("input", { bubbles: true }));
  });
})();
