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

  async function send(config, body) {
    const response = await config.fetch(config.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.key}` },
      body: JSON.stringify(body),
      signal: config.signal,
    });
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
      }, { signal: config.signal });
      if (failure) throw fail(failure);
      return { ...reply, done };
    }
    const json = await response.json();
    if (json?.error) throw fail(errorText(json.error));
    const choice = json?.choices?.[0];
    if (!choice) throw fail("Phản hồi không có choices");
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
    const basic = () => send(config, body(ask("Reply with the single word: OK")));
    const report = (name, outcome) => onResult({ name, ...outcome });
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
        : result("unknown", "Phản hồi hợp lệ nhưng không có text"));
    } catch (error) {
      if (config.signal?.aborted) return;
      report("chat cơ bản", error.http ? result("fail", error.message) : describeError(error));
      for (const check of checks) report(check.name, result("skip", "Chat cơ bản chưa chạy được"));
      return;
    }
    for (const check of checks) {
      if (config.signal?.aborted) return;
      try {
        report(check.name, check.verify(await send(config, body(check.request, check.limit))));
      } catch (error) {
        if (config.signal?.aborted) return;
        report(check.name, describeError(error));
      }
    }
  }

  globalThis.runCompatChecks = runCompatChecks;
  if (typeof document === "undefined") return;

  const $ = (id) => document.getElementById(id);
  let controller = null;

  function addRow({ name, status, note }) {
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
    $("compat-results").append(row);
  }

  $("compat-run").addEventListener("click", async () => {
    if (controller) return controller.abort();
    const endpoint = $("endpoint").value.trim();
    const key = $("api-key").value.trim();
    const model = $("model").value.trim();
    const summary = $("compat-summary");
    $("compat-results").replaceChildren();
    if (!endpoint.startsWith("https://") || !key || !model) {
      summary.textContent = "Cần endpoint https://, API key và tên model.";
      return;
    }
    controller = new AbortController();
    $("compat-run").textContent = "Dừng";
    summary.textContent = `Đang kiểm tra ${model} · ${endpoint}`;
    await runCompatChecks({ endpoint, key, model, signal: controller.signal, fetch: (...args) => fetch(...args) }, addRow);
    summary.textContent = `${controller.signal.aborted ? "Đã dừng" : "Đã kiểm tra"}: ${model} · ${endpoint}`;
    $("compat-run").textContent = "Chạy kiểm tra";
    controller = null;
  });
})();
