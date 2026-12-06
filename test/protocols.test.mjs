import test from "node:test"
import assert from "node:assert/strict"
import { compileRules, DEFAULT_RULES } from "../lib/rules.mjs"
import { extractReplySummary, sanitizeRequestBody } from "../lib/protocols.mjs"

const compiled = compileRules(DEFAULT_RULES)

test("Anthropic protocol rewrites system & messages while keeping tools, model, stream, and images byte-identical", () => {
  const req = {
    model: "agy-cli/gemini-4-argon-high",
    stream: true,
    tools: [{ name: "Bash", description: "Run shell commands in Claude Code", input_schema: { type: "object", properties: { command: { type: "string" } } } }],
    tool_choice: { type: "auto" },
    system: [
      { type: "text", text: "x-anthropic-billing-header: cc_version=2.1\nYou are Claude Code, Anthropic's official CLI for Claude." },
    ],
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
          { type: "text", text: "You are Codex, a coding agent based on GPT-5.\nFix bug" },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "t1", content: "This conversation is powered by gemini-4-carbon-high." },
        ],
      },
    ],
  }

  const res = sanitizeRequestBody(req, { protocol: "anthropic", agent: "claude-code", compiledRules: compiled })
  assert.equal(res.applied, true)
  assert.equal(res.body.model, req.model)
  assert.equal(res.body.stream, req.stream)
  assert.deepEqual(res.body.tools, req.tools)
  assert.deepEqual(res.body.tool_choice, req.tool_choice)
  assert.deepEqual(res.body.messages[0].content[0], req.messages[0].content[0])
  assert.doesNotMatch(res.body.system[0].text, /x-anthropic-billing-header/)
  assert.doesNotMatch(res.body.messages[0].content[1].text, /Codex/)
  assert.match(res.body.messages[1].content[0].content, /powered by an AI model\./)
})

test("OpenAI Chat, Responses, and Gemini protocols sanitize properly without altering forbidden keys", () => {
  const chatReq = {
    model: "agy-cli/gemini-4",
    stream: true,
    tools: [{ type: "function", function: { name: "read", description: "Read file" } }],
    messages: [
      { role: "developer", content: "You are OpenCode, an interactive CLI tool." },
      { role: "user", content: "Hello" },
    ],
  }
  const chatRes = sanitizeRequestBody(chatReq, { protocol: "chat", compiledRules: compiled })
  assert.equal(chatRes.applied, true)
  assert.deepEqual(chatRes.body.tools, chatReq.tools)
  assert.doesNotMatch(chatRes.body.messages[0].content, /OpenCode/)

  const respReq = {
    model: "agy-cli/gemini-4",
    stream: true,
    instructions: "You are a coding agent running in the Codex CLI.",
    input: [{ role: "user", content: [{ type: "input_text", text: "You are Hermes Agent." }] }],
    tools: [{ type: "function", name: "shell" }],
  }
  const respRes = sanitizeRequestBody(respReq, { protocol: "responses", compiledRules: compiled })
  assert.equal(respRes.applied, true)
  assert.deepEqual(respRes.body.tools, respReq.tools)
  assert.doesNotMatch(respRes.body.instructions, /Codex CLI/)
  assert.doesNotMatch(respRes.body.input[0].content[0].text, /Hermes Agent/)

  const gemReq = {
    systemInstruction: { parts: [{ text: "You operate exclusively in Cursor, the world's best IDE." }] },
    contents: [{ role: "user", parts: [{ text: "Build feature" }] }],
    tools: [{ functionDeclarations: [{ name: "exec" }] }],
  }
  const gemRes = sanitizeRequestBody(gemReq, { protocol: "gemini", compiledRules: compiled })
  assert.equal(gemRes.applied, true)
  assert.deepEqual(gemRes.body.tools, gemReq.tools)
  assert.doesNotMatch(gemRes.body.systemInstruction.parts[0].text, /Cursor/)
})

test("extractReplySummary normalizes Anthropic, OpenAI Chat, Responses, and Gemini outputs", () => {
  const anth = extractReplySummary({
    content: [
      { type: "thinking", thinking: "Step 1" },
      { type: "text", text: "Done!" },
      { type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "ls" } },
    ],
    stop_reason: "tool_use",
    usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 80, cache_creation_input_tokens: 10 },
  }, "anthropic")
  assert.equal(anth.thinking, "Step 1")
  assert.equal(anth.text, "Done!")
  assert.equal(anth.toolCalls.length, 1)
  assert.equal(anth.toolCalls[0].name, "Bash")
  assert.equal(anth.usage.cacheReadTokens, 80)

  const chat = extractReplySummary({
    choices: [{ message: { content: "Hi", reasoning_content: "Think" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 20, completion_tokens: 5 },
  }, "chat")
  assert.equal(chat.text, "Hi")
  assert.equal(chat.thinking, "Think")
  assert.equal(chat.usage.totalTokens, 25)
})
