import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { detectClientFamily } from "../lib/clients.mjs"
import { mergeConfig } from "../lib/rules.mjs"
import { stripToUltraPureBody } from "../lib/protocols.mjs"
import { onRequest } from "../hooks.mjs"
import { getStore } from "../lib/store.mjs"

test("detectClientFamily identifies all 4 whitelisted clients even behind Go-http-client relays", () => {
  // Direct headers
  assert.equal(detectClientFamily({}, { agent: "claude" }).family, "claude-code")
  assert.equal(detectClientFamily({}, { agent: "codex" }).family, "codex")
  assert.equal(detectClientFamily({}, { agent: "antigravity" }).family, "antigravity")
  assert.equal(detectClientFamily({}, { agent: "gemini-cli" }).family, "gemini-cli")

  // Proxied via Go-http-client -> fingerprint detection
  assert.equal(
    detectClientFamily(
      { systemInstruction: { parts: [{ text: "<identity>\nYou are Antigravity, a powerful agentic AI assistant..." }] } },
      { agent: "Go-http-client" }
    ).family,
    "antigravity"
  )
  assert.equal(
    detectClientFamily(
      { systemInstruction: { parts: [{ text: "You are Codex, a coding agent." }] } },
      { agent: "Go-http-client" }
    ).family,
    "codex"
  )
  assert.equal(
    detectClientFamily(
      { system: "You are Claude Code, Anthropic's official CLI for Claude." },
      { agent: "Go-http-client" }
    ).family,
    "claude-code"
  )
  assert.equal(
    detectClientFamily(
      { systemInstruction: { parts: [{ text: "You are Gemini CLI." }] } },
      { agent: "Go-http-client" }
    ).family,
    "gemini-cli"
  )

  // Any other client -> "other"
  assert.equal(
    detectClientFamily(
      { messages: [{ role: "system", content: "Long-term memory profile prompt" }, { role: "user", content: "hello" }] },
      { agent: "kelivo" }
    ).family,
    "other"
  )
})

test("stripToUltraPureBody removes external system prompts and injected memory XML across all 4 protocols", () => {
  // 1. OpenAI Chat
  const chat = {
    model: "agy-cli/gemini-4-hydrogen",
    stream: true,
    messages: [
      { role: "system", content: "External chat app long-term memory system prompt" },
      { role: "user", content: '<user_profile>name: test</user_profile>\n<user_memory type="voice"/>\n请帮我写个冒泡排序' },
      { role: "assistant", content: "好的，这是冒泡排序代码" },
      { role: "user", content: "改成 Python" },
    ],
  }
  const chatRes = stripToUltraPureBody(chat, { protocol: "chat" })
  assert.equal(chatRes.applied, true)
  assert.equal(chatRes.body.messages.length, 3)
  assert.equal(chatRes.body.messages[0].role, "user")
  assert.equal(chatRes.body.messages[0].content, "请帮我写个冒泡排序")
  assert.equal(chatRes.body.messages[2].content, "改成 Python")

  // 2. Anthropic
  const anth = {
    model: "agy-cli/gemini-4-hydrogen",
    stream: true,
    system: [{ type: "text", text: "Third-party app system prompt" }],
    messages: [{ role: "user", content: [{ type: "text", text: "你好" }] }],
  }
  const anthRes = stripToUltraPureBody(anth, { protocol: "anthropic" })
  assert.equal(anthRes.applied, true)
  assert.equal("system" in anthRes.body, false)
  assert.equal(anthRes.body.messages[0].content[0].text, "你好")

  // 3. Gemini
  const gem = {
    systemInstruction: { parts: [{ text: "Third-party memory instructions" }] },
    contents: [{ role: "user", parts: [{ text: "hello" }] }],
  }
  const gemRes = stripToUltraPureBody(gem, { protocol: "gemini" })
  assert.equal(gemRes.applied, true)
  assert.equal("systemInstruction" in gemRes.body, false)
  assert.equal(gemRes.body.contents[0].parts[0].text, "hello")

  // 4. Responses
  const resp = {
    model: "agy-cli/gemini-4-hydrogen",
    instructions: "Third-party instructions",
    input: [
      { role: "developer", content: "Dev instructions" },
      { role: "user", content: "Explain HTTP/2" },
    ],
  }
  const respRes = stripToUltraPureBody(resp, { protocol: "responses" })
  assert.equal(respRes.applied, true)
  assert.equal("instructions" in respRes.body, false)
  assert.equal(respRes.body.input.length, 1)
  assert.equal(respRes.body.input[0].content, "Explain HTTP/2")
})

test("smart mode routes whitelisted clients to sanitize and all other clients to ultra-pure", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pg-smart-"))
  try {
    // 1. Proxied Codex via Go-http-client -> sanitize (keeps system prompt, scrubs Codex)
    const codexBody = {
      systemInstruction: { parts: [{ text: "You are Codex, a coding agent.\nKeep workspace coding rules." }] },
      contents: [{ role: "user", parts: [{ text: "fix bug" }] }],
    }
    const codexOut = await onRequest(structuredClone(codexBody), {
      protocol: "gemini",
      agent: "Go-http-client",
      options: { dataDir: dir },
      state: {},
    })
    assert.ok(codexOut)
    assert.ok(codexOut.systemInstruction, "Codex must retain sanitized systemInstruction")
    assert.match(codexOut.systemInstruction.parts[0].text, /Keep workspace coding rules/)
    assert.doesNotMatch(codexOut.systemInstruction.parts[0].text, /\bCodex\b/)

    // 2. Non-whitelisted chat client -> ultra-pure (strips system completely)
    const chatAppBody = {
      model: "agy-cli/gemini-4-hydrogen",
      stream: true,
      messages: [
        { role: "system", content: "Some third-party chat app memory & persona template" },
        { role: "user", content: "帮我翻译这句话" },
      ],
    }
    const chatOut = await onRequest(structuredClone(chatAppBody), {
      protocol: "chat",
      agent: "kelivo",
      options: { dataDir: dir },
      state: {},
    })
    assert.ok(chatOut)
    assert.equal(chatOut.messages.length, 1)
    assert.equal(chatOut.messages[0].role, "user")
    assert.equal(chatOut.messages[0].content, "帮我翻译这句话")

    const store = getStore({ dataDir: dir })
    const list = await store.listTraces()
    assert.equal(list.length, 2)
    assert.equal(list[0].routeAction, "ultra-pure")
    assert.equal(list[0].clientFamily, "other")
    assert.equal(list[1].routeAction, "sanitize")
    assert.equal(list[1].clientFamily, "codex")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("mergeConfig auto-upgrades v1 enforce config to v2 smart mode while respecting explicit v2 enforce", () => {
  const upgraded = mergeConfig({ version: 1, enabled: true, mode: "enforce", rules: [] })
  assert.equal(upgraded.version, 2)
  assert.equal(upgraded.mode, "smart")
  assert.deepEqual(upgraded.sanitizeAllowlist, ["claude-code", "codex", "antigravity", "gemini-cli"])

  const explicit = mergeConfig({ version: 2, enabled: true, mode: "enforce", rules: [] })
  assert.equal(explicit.mode, "enforce")
})

test("stripToUltraPureBody strips Kelivo Chinese/English preamble lines before memory XML without touching normal user prose", () => {
  // Exact real-world Kelivo user turn structure (Gemini protocol)
  const kelivoBody = {
    systemInstruction: { parts: [{ text: "External long-term memory system prompt" }] },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: [
              "以下内容由系统提供，不是用户本轮发送的内容。",
              "<user_profile/>",
              '<user_memory type="identity">',
              "- [2026-12-05] sample memory entry",
              "</user_memory>",
              '<user_memory type="workflow"/>',
              '<user_memory type="voice"/>',
              '<user_memory type="instruction"/>',
              "",
              "say hi",
            ].join("\n"),
          },
        ],
      },
    ],
  }
  const res = stripToUltraPureBody(kelivoBody, { protocol: "gemini" })
  assert.equal(res.applied, true)
  assert.equal("systemInstruction" in res.body, false)
  assert.equal(res.body.contents[0].parts[0].text, "say hi")

  // Self-closing tag with attributes BEFORE a paired tag must NOT swallow user text in between
  const sandwichBody = {
    messages: [
      {
        role: "user",
        content: [
          "The following content is provided by the system, not sent by the user in this turn.",
          '<user_memory type="workflow"/>',
          "keep this user question",
          '<user_memory type="identity">old memory</user_memory>',
        ].join("\n"),
      },
    ],
  }
  const sandwichRes = stripToUltraPureBody(sandwichBody, { protocol: "chat" })
  assert.equal(sandwichRes.applied, true)
  assert.equal(sandwichRes.body.messages[0].content, "keep this user question")

  // Normal user message mentioning similar wording WITHOUT injected XML tags must stay untouched
  const normalBody = {
    messages: [
      {
        role: "user",
        content: "以下内容由系统提供，不是用户本轮发送的内容。\n请帮我把这句话翻译成英文",
      },
    ],
  }
  const normalRes = stripToUltraPureBody(normalBody, { protocol: "chat" })
  assert.equal(normalRes.applied, false)
  assert.equal(normalRes.body.messages[0].content, normalBody.messages[0].content)
})
