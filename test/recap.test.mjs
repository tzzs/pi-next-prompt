import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { answer, assistant, harness } from "./harness.mjs";

const blur = "\x1b[O", focus = "\x1b[I";
const summary = "解析函数已经完成。接下来补测试。";
const model = { provider: "local", id: "stub", api: "anthropic-messages", baseUrl: "https://example.invalid" };
const entry = message => ({ type: "message", message });
const user = content => entry({ role: "user", content });
const payload = {
  model: "stub", system: [{ type: "text", text: "System" }],
  tools: [{ name: "read", input_schema: { type: "object" } }],
  messages: [{ role: "user", content: [{ type: "text", text: "补一个解析函数", cache_control: { type: "ephemeral" } }] }],
  thinking: { type: "adaptive" }, output_config: { effort: "high" },
  max_tokens: 9000,
};

function setup(t, config = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const calls = [];
  const state = { leaf: "leaf", session: "session", branch: [] };
  const sessionManager = {
    getBranch: () => state.branch,
    getLeafId: () => state.leaf,
    getSessionId: () => state.session,
  };
  const modelRegistry = {
    find: (provider, id) => ({ provider, id }),
    streamSimple(model, context, options) {
      const deferred = Promise.withResolvers();
      calls.push({ model, context, options, ...deferred });
      return { result: () => deferred.promise };
    },
  };
  const h = harness({ sessionManager, modelRegistry, preset: "off", ...config });
  h.ctx.model = { ...model };
  function complete({ body = payload, count = 3, result = assistant(answer), cached = 100, aborted = false } = {}) {
    h.begin();
    assert.equal(h.emit("before_provider_request", { payload: body }), undefined);
    state.branch = Array.from({ length: count - 1 }, (_, i) => [user("任务" + i), entry(assistant(answer))]).flat();
    result.usage.cacheWrite = cached;
    state.branch.push(user("添加解析函数"), entry(h.finish(result)));
    h.settle(aborted);
  }
  return {
    ...h, state, complete, calls, tick: ms => t.mock.timers.tick(ms),
    text: () => [...h.widgets.values()].flat().join(""),
  };
}

const draft = "给解析函数增加空值测试。";
const combined = (overrides = {}) => assistant(JSON.stringify({
  reply: "result", user: draft, recap: summary, ...overrides,
}));

test("instant mode shows a widget and editable suggestion together on the first turn with one request", async t => {
  const h = setup(t, { preset: "smart" });
  await h.recap("instant");
  assert.match(h.notifications.at(-1), /即时回顾已开启/);
  h.complete({ count: 1, cached: 0 });
  const original = structuredClone(h.state.branch);
  h.tick(200);
  await flush();
  assert.equal(h.calls.length, 1);
  const [call] = h.calls;
  assert.match(call.context.systemPrompt, /"recap"/);
  assert.match(call.context.systemPrompt, /"reply":"decision","user":null/);
  assert.equal(call.options.maxTokens, 512);
  assert.equal(call.options.onPayload, undefined);
  assert.equal(call.options.maxRetries, 0);
  assert.equal(call.context.tools, undefined);
  assert.equal(h.text(), "");
  assert.equal(h.visible(), false);
  const result = combined();
  result.usage.cacheRead = 12;
  call.resolve(result);
  await flush();
  assert.ok(h.text().includes(summary));
  assert.ok(h.visible());
  assert.equal(h.editor.getText(), "");
  assert.deepEqual(h.state.branch, original);
  await h.recap("status");
  assert.match(h.notifications.at(-1), /即时回顾.*缓存读取 12/);
  await h.command("");
  assert.match(h.notifications.at(-1), /额外请求 1 次/);
  h.terminal(blur);
  h.tick(300_000);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.writes, []);
  h.editor.handleInput("\t");
  assert.equal(h.editor.getText(), draft);
  assert.equal(h.text(), "");
  assert.deepEqual(h.submissions, []);
});

test("instant mode independently validates each field without retries or accidental approvals", async t => {
  const h = setup(t, { preset: "smart" });
  await h.recap("instant");
  for (const [response, showRecap, showDraft] of [
    [combined({ reply: "decision", user: "确认发布" }), true, false],
    [combined({ reply: "done", user: null }), true, false],
    [combined({ reply: "offer", user: "发布正式版" }), true, false],
    [combined({ user: answer }), true, false],
    [combined({ user: "/quit" }), true, false],
    [combined({ recap: "password=sensitive" }), false, true],
    [combined({ recap: "x\u001b[31m" }), false, true],
    [combined({ recap: undefined }), false, true],
    [combined({ recap: { text: "unknown" } }), false, true],
    [combined({ other: true }), true, false],
    [assistant("invalid JSON"), false, false],
    [{ ...combined(), stopReason: "length" }, false, false],
    [{ ...combined(), content: [...combined().content, { type: "toolCall", name: "read" }] }, false, false],
  ]) {
    const n = h.calls.length;
    h.complete();
    h.tick(200);
    await flush();
    h.calls.at(-1).resolve(response);
    await flush();
    assert.equal(!!h.text(), showRecap, JSON.stringify(response));
    assert.equal(h.visible(), showDraft, JSON.stringify(response));
    assert.equal(h.editor.getText(), "");
    assert.equal(h.calls.length, n + 1);
  }
});

test("instant follows Smart cache and model choices without also scheduling an away recap", async t => {
  const h = setup(t, { preset: "smart" });
  await h.recap("on");
  await h.command("cache on");
  h.complete();
  await h.recap("instant");
  assert.equal(h.terminal(blur), undefined);
  h.complete();
  h.tick(200);
  await flush();
  assert.equal(h.calls.length, 1);
  const call = h.calls[0];
  const fork = call.options.onPayload({}, model);
  assert.deepEqual(fork.messages.slice(0, -2), payload.messages);
  assert.match(fork.messages.at(-1).content, /"recap"/);
  assert.equal(fork.max_tokens, 512);
  call.resolve(combined());
  await flush();
  h.terminal(blur);
  h.tick(180_000);
  assert.equal(h.calls.length, 1);
  await h.command("model other/small");
  h.complete();
  h.tick(200);
  await flush();
  const second = h.calls[1];
  assert.equal(second.model.provider, "other");
  assert.equal(second.options.onPayload, undefined);
  assert.match(second.context.systemPrompt, /"recap"/);
  assert.equal(second.context.tools, undefined);
  second.resolve(combined());
  await flush();
  assert.ok(h.visible() && h.text().includes(summary));
});

test("instant respects input, model changes and mode switches even when the provider responds late", async t => {
  const h = setup(t, { preset: "smart" });
  for (const event of ["typing", "model_select", "off", "on", "session_tree", "agent_start"]) {
    await h.recap("instant");
    h.complete();
    h.tick(200);
    await flush();
    const call = h.calls.at(-1);
    if (event === "typing") h.editor.setText("draft");
    else if (event === "off" || event === "on") await h.recap(event);
    else h.emit(event);
    assert.ok(call.options.signal.aborted, event);
    call.resolve(combined());
    await flush();
    assert.equal(h.text(), "");
    assert.equal(h.visible(), false);
    h.editor.setText("");
  }
  await h.recap("off");
  h.complete();
  h.tick(200);
  await flush();
  const plain = h.calls.at(-1);
  assert.equal(plain.options.maxTokens, 192);
  assert.doesNotMatch(plain.context.systemPrompt, /"recap"/);
  plain.resolve(combined());
  await flush();
  assert.equal(h.text(), "");
  assert.equal(h.visible(), false);
});

test("instant status replaces stale cache reads on failures, cancellation and timeout", async t => {
  const h = setup(t, { preset: "smart" });
  await h.recap("instant");
  const checkStatus = async pattern => {
    await h.recap("status");
    assert.match(h.notifications.at(-1), pattern);
    assert.doesNotMatch(h.notifications.at(-1), /缓存读取|internal error/);
  };
  for (const [event, expected] of [["error", /预测失败/], ["typing", /已取消/], ["timeout", /超时/]]) {
    h.complete();
    h.tick(200);
    await flush();
    h.calls.at(-1).resolve(combined());
    await flush();
    await h.recap("status");
    assert.match(h.notifications.at(-1), /缓存读取/);
    h.complete();
    h.tick(200);
    await flush();
    await checkStatus(/预测中/);
    const call = h.calls.at(-1);
    if (event === "error") call.reject(new Error("internal error"));
    else if (event === "typing") h.editor.setText("draft");
    else h.tick(15_000);
    await flush();
    await checkStatus(expected);
    call.resolve(combined());
    await flush();
    await checkStatus(expected);
    assert.equal(h.text(), "");
    h.editor.setText("");
  }
});

test("startup instant mode pauses outside Smart and never changes the prediction mode", async t => {
  process.env.PI_NEXT_PROMPT_RECAP = "instant";
  const h = setup(t);
  delete process.env.PI_NEXT_PROMPT_RECAP;
  for (const mode of ["off", "inline", "strong"]) {
    await h.command(mode);
    await h.recap("status");
    assert.match(h.notifications.at(-1), /已暂停/);
    h.complete();
    h.tick(300_000);
    await flush();
    assert.equal(h.calls.length, 0);
  }
  await h.command("smart");
  h.complete();
  h.tick(200);
  await flush();
  assert.equal(h.calls.length, 1);
  h.calls[0].resolve(combined());
  await flush();
  assert.ok(h.text().includes(summary));
  assert.ok(h.visible());
});

test("smart cache opt-in shares the main input without enabling recap or writing the prediction prompt", async t => {
  const h = setup(t, { preset: "smart" });
  await h.recap("status");
  assert.match(h.notifications.at(-1), /已关闭/);
  await h.command("cache on");
  const before = structuredClone(payload);
  h.complete();
  h.tick(200);
  await flush();
  assert.equal(h.calls.length, 1);
  const [call] = h.calls;
  assert.equal(call.options.sessionId, h.state.session);
  assert.equal(call.options.disableContinuation, true);
  assert.equal(call.options.maxRetries, 0);
  const fork = call.options.onPayload({}, model);
  assert.deepEqual(fork.messages.slice(0, -2), payload.messages);
  for (const key of ["model", "system", "tools", "thinking", "output_config"]) assert.deepEqual(fork[key], payload[key]);
  assert.equal(fork.messages.at(-2).content, answer);
  assert.match(fork.messages.at(-1).content, /"reply":"decision"/);
  assert.doesNotMatch(JSON.stringify(fork.messages.slice(-2)), /cache_control/);
  assert.equal(fork.max_tokens, 192);
  assert.deepEqual(payload, before);
  assert.throws(() => call.options.onPayload({}, { ...model, provider: "different" }));
  const result = assistant(JSON.stringify({ reply: "result", user: "检查一下空值" }));
  result.usage.cacheRead = 21;
  call.resolve(result);
  await flush();
  assert.ok(h.visible());
  await h.command("");
  assert.match(h.notifications.at(-1), /主会话前缀.*缓存读取 21/);
  h.terminal(blur);
  h.tick(180_000);
  assert.equal(h.calls.length, 1);
  assert.equal(h.writes.length, 0);
});

test("smart keeps a separate short context for explicit models, non-cacheable inputs and disabled sharing", async t => {
  const h = setup(t, { preset: "smart" });
  await h.recap("on"); // enabling recap alone never opts predictions into the long context
  async function isolated(options = {}) {
    const n = h.calls.length;
    h.complete(options);
    h.tick(200);
    await flush();
    assert.equal(h.calls.length, n + 1);
    const call = h.calls.at(-1);
    assert.notEqual(call.options.sessionId, h.state.session);
    assert.equal(call.options.onPayload, undefined);
    assert.equal(call.context.tools, undefined);
    assert.equal(call.context.messages.length, 1);
    assert.doesNotMatch(JSON.stringify(call.context), /not-for-recap/);
    call.resolve(assistant('{"reply":"done","user":null}'));
    await flush();
    return call;
  }
  await isolated();
  await h.command("cache on");
  await h.command("model cheap/small");
  assert.equal((await isolated()).model.provider, "cheap");
  await h.command("model local/stub");
  await isolated();
  await h.command("model current");
  await isolated({ cached: 0 });
  await isolated({ body: { ...payload, system: "password=not-for-recap" } });
  h.ctx.model.api = "openai-completions";
  await isolated();
  h.ctx.model.api = model.api;
  await h.command("cache off");
  await isolated();
});

test("JSON credentials embedded in prior tool text suppress both kinds of prefix reuse", async t => {
  const h = setup(t, { preset: "smart" });
  await h.command("cache on");
  await h.recap("on");
  const previous = { role: "user", content: [
    { type: "tool_result", tool_use_id: "tool_1", content: '{"password":"not-for-recap"}' },
  ] };
  h.complete({ body: { ...payload, messages: [previous, ...payload.messages] } });
  h.tick(200);
  await flush();
  const [call] = h.calls;
  assert.equal(call.options.onPayload, undefined);
  assert.doesNotMatch(JSON.stringify(call.context), /not-for-recap/);
  call.resolve(assistant('{"reply":"done","user":null}'));
  await flush();
  h.terminal(blur);
  h.tick(180_000);
  assert.equal(h.calls.length, 1);
});

test("a shared prediction never retries or executes a tool, and a disabled cache cancels in-flight work", async t => {
  const h = setup(t, { preset: "smart" });
  await h.command("cache on");
  for (const cancel of [false, true]) {
    h.complete();
    h.tick(200);
    await flush();
    const call = h.calls.at(-1);
    if (cancel) {
      await h.command("cache off");
      assert.ok(call.options.signal.aborted);
      call.resolve(assistant('{"reply":"result","user":"stale"}'));
    } else {
      call.resolve({ ...assistant("ignored"), content: [{ type: "toolCall", name: "read" }] });
    }
    await flush();
    assert.equal(h.visible(), false);
  }
  assert.equal(h.calls.length, 2);
});

test("automatic recap is opt-in, waits for both blur and the three-minute deadline, runs only once", async t => {
  const h = setup(t);
  h.complete();
  assert.equal(h.terminal(blur), undefined);
  h.tick(180_000);
  assert.equal(h.calls.length, 0);
  await h.recap("on");
  h.complete();
  h.tick(180_000);
  assert.equal(h.calls.length, 0); // still focused
  h.terminal(blur);
  h.terminal(blur);
  assert.equal(h.calls.length, 1);
  const call = h.calls[0];
  assert.deepEqual(call.model, model);
  assert.equal(call.options.sessionId, h.state.session);
  assert.equal(call.options.disableContinuation, true);
  assert.equal(call.options.maxRetries, 0);
  const body = call.options.onPayload({}, model);
  assert.deepEqual(body.system, payload.system);
  assert.deepEqual(body.tools, payload.tools);
  assert.deepEqual(body.messages.slice(0, -2), payload.messages);
  assert.deepEqual(body.thinking, payload.thinking);
  assert.deepEqual(body.output_config, payload.output_config);
  assert.deepEqual(body.messages.at(-2), { role: "assistant", content: answer });
  assert.match(body.messages.at(-1).content, /one next step/);
  assert.doesNotMatch(JSON.stringify(body.messages.slice(-2)), /cache_control/);
  assert.throws(() => call.options.onPayload({}, { ...model, baseUrl: "https://other.invalid" }));
  const response = assistant(summary);
  response.usage.cacheRead = 712;
  call.resolve(response);
  await flush();
  h.terminal(focus);
  h.terminal(blur);
  h.tick(500_000);
  assert.equal(h.calls.length, 1);
  assert.match(h.text(), /解析函数已经完成/);
  assert.doesNotMatch(JSON.stringify(h.state.branch), /解析函数已经完成/);
  assert.equal(h.editor.getText(), "");
  assert.equal(h.visible(), false);
  await h.recap("status");
  assert.match(h.notifications.at(-1), /缓存读取 712/);
  h.editor.handleInput("a");
  assert.equal(h.widgets.size, 0);
  assert.equal(h.editor.getText(), "a");
  await h.recap("off");
  assert.equal(h.terminal(blur), undefined);
  assert.deepEqual(h.writes, ["\x1b[?1004h", "\x1b[?1004l"]);
});

test("blur before the deadline supports early return and cancels a pending recap on focus", async t => {
  const h = setup(t);
  await h.recap("on");
  h.complete();
  h.terminal(blur);
  h.tick(179_999);
  assert.equal(h.calls.length, 0);
  h.terminal(focus);
  h.tick(1);
  assert.equal(h.calls.length, 0);
  h.terminal(blur);
  const [call] = h.calls;
  h.terminal(focus);
  assert.ok(call.options.signal.aborted);
  call.resolve(assistant(summary));
  await flush();
  h.terminal(blur);
  assert.equal(h.calls.length, 1);
  assert.equal(h.text(), "");
});

test("skip automatic requests without a fresh usable prefix, three exchanges and a clean completion", async t => {
  const h = setup(t);
  await h.recap("on");
  h.terminal(blur);
  for (const options of [
    { count: 2 }, { cached: 0 }, { aborted: true }, { result: assistant(answer, "error") },
    { result: assistant("password=not-for-recap") }, { body: { ...payload, model: "other" } },
    { body: { ...payload, thinking: { type: "enabled", budget_tokens: 8000 } } },
    { body: { ...payload, system: "api_key=not-for-recap" } },
    { body: { ...payload, tools: [{ type: "web_search" }] } },
    { body: { ...payload, messages: [{ role: "user", content: "uncached" }] } },
  ]) {
    h.complete(options);
    h.tick(180_000);
    assert.equal(h.calls.length, 0, JSON.stringify(options));
  }
  h.complete();
  h.tick(300_000); // event loop wakes after the cache window
  assert.equal(h.calls.length, 0);
  h.complete();
  h.editor.setText("draft");
  h.editor.setText("");
  h.tick(180_000);
  assert.equal(h.calls.length, 0);
  h.complete();
  h.ctx.hasPendingMessages = () => true;
  h.tick(180_000);
  assert.equal(h.calls.length, 0);
});

test("pending recaps are cancelled by input, timeout, state changes and disabling the feature", async t => {
  const h = setup(t);
  await h.recap("on");
  for (const action of ["draft", "timeout", "model_select", "thinking_level_select", "session_tree",
    "session_compact", "agent_start", "off", "session_shutdown"]) {
    h.complete();
    h.terminal(blur);
    const n = h.calls.length;
    h.tick(180_000);
    assert.equal(h.calls.length, n + 1, action);
    const call = h.calls.at(-1);
    if (action === "draft") h.editor.setText("draft");
    else if (action === "timeout") h.tick(15_000);
    else if (action === "off") await h.recap("off");
    else h.emit(action);
    assert.ok(call.options.signal.aborted, action);
    call.resolve(assistant(summary));
    await flush();
    assert.equal(h.text(), "");
    if (action === "draft") h.editor.setText("");
    if (action === "off") await h.recap("on");
  }
  assert.equal(h.terminal(focus), undefined);
});

test("manual recap uses current model and bounded visible text without automatic capture", async t => {
  const h = setup(t);
  h.ctx.model.api = "openai-completions";
  await h.recap();
  assert.equal(h.calls.length, 0);
  h.complete({ count: 1 });
  h.state.branch.unshift(user("api_key=private"), entry(assistant("old secret")));
  h.state.branch.at(-1).message.content.unshift({ type: "thinking", thinking: "private reasoning" });
  await h.command("model other/small");
  const p = h.recap();
  const [call] = h.calls;
  assert.equal(call.model, h.ctx.model);
  assert.equal(call.options.onPayload, undefined);
  assert.equal(call.context.tools, undefined);
  assert.match(call.context.messages[0].content, /添加解析函数/);
  assert.doesNotMatch(JSON.stringify(call.context), /private|old secret/);
  call.resolve(assistant("🙂".repeat(420)));
  await p;
  assert.ok(h.text().endsWith("🙂".repeat(399) + "…"));
  assert.equal(h.editor.getText(), "");
  assert.equal(h.submissions.length, 0);
});

test("recaps never execute tools, expose errors, show unsafe output or overwrite newer work", async t => {
  const h = setup(t);
  h.complete();
  for (const response of [
    assistant("\x1b[31mbad"), assistant("api_key=example"), assistant("bad\u202Etext"),
    assistant("<!--pi-next:bad-->"), assistant("truncated", "length"),
    { ...assistant(summary), content: [{ type: "toolCall", name: "read" }] },
    new Error("sensitive error contents"),
  ]) {
    const p = h.recap();
    const call = h.calls.at(-1);
    if (response instanceof Error) call.reject(response);
    else call.resolve(response);
    await p;
    assert.equal(h.text(), "");
    assert.doesNotMatch(h.notifications.join(""), /sensitive error contents/);
  }
  const p = h.recap();
  h.state.leaf = "new";
  h.calls.at(-1).resolve(assistant(summary));
  await p;
  assert.equal(h.text(), "");
});
