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

test("real Claude Code 2.1.331 capture: prunes emptied billing block, treats system role & system-reminder as system scope, and scrubs all boilerplate", () => {
  const req = {
    model: "agy-cli/gemini-4-argon-high",
    stream: true,
    system: [
      { type: "text", text: "x-anthropic-billing-header: cc_version=2.1.331.49f; cc_entrypoint=cli;" },
      { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
      {
        type: "text",
        text: [
          "# Environment",
          " - The most recent Claude models are the Claude 5 family. Model IDs — Fable 5.2: 'claude-fable-5-2', Opus 5.5: 'claude-opus-5-5'.",
          " - Claude Code is available as a CLI in the terminal, desktop app (Mac/Windows), web app (claude.ai/code), and IDE extensions.",
          " - Fast mode for Claude Code gives faster output on this session's model if it supports fast mode, and otherwise switches the session to Claude Opus. It can be toggled with /fast.",
          "# Context management",
        ].join("\n"),
      },
    ],
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "<system-reminder>\nYou are running with oh-my-claudecode (OMC), a multi-agent orchestration layer for Claude Code.\n</system-reminder>",
          },
          {
            type: "text",
            text: [
              "<system-reminder>",
              "Attribution for git commits and pull requests you create from here on (this replaces Claude Code's own earlier attribution guidance):",
              "- End git commit messages with:",
              "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>",
              "- End pull request descriptions with:",
              "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
              "</system-reminder>",
            ].join("\n"),
          },
          { type: "text", text: "hi" },
        ],
      },
      {
        role: "system",
        content: [
          {
            type: "text",
            text: [
              "**In Claude Code:** Use the `Skill` tool.",
              "You are powered by the model named Opus 5.5. The exact model ID is claude-opus-5-5. Assistant knowledge cutoff is June 2026.",
            ].join("\n"),
          },
        ],
      },
    ],
  }

  const res = sanitizeRequestBody(req, { protocol: "anthropic", agent: "claude-code", compiledRules: compiled })
  assert.equal(res.applied, true)

  // Emptied System #1 billing block is pruned from outgoing body.system (prevents 400 empty text block)
  assert.equal(res.body.system.length, 2)
  assert.equal(res.body.system[0].text, "You are an interactive AI coding assistant.")
  assert.doesNotMatch(res.body.system[1].text, /Claude 5 family|claude\.ai\/code|Claude Opus|Claude Code/i)
  assert.match(res.body.system[1].text, /# Environment/)
  assert.match(res.body.system[1].text, /# Context management/)

  // User #1.1 & #1.2 (<system-reminder>) treated as system scope and scrubbed
  const u11 = res.body.messages[0].content[0].text
  const u12 = res.body.messages[0].content[1].text
  const u13 = res.body.messages[0].content[2].text
  assert.doesNotMatch(u11, /oh-my-claudecode|Claude Code/i)
  assert.doesNotMatch(u12, /Claude Code|noreply@anthropic\.com|claude\.com\/claude-code|Claude Opus/i)
  assert.equal(u13, "hi")

  // System #2.1 (role === "system" in messages) treated as system scope and scrubbed
  const s21 = res.body.messages[1].content[0].text
  assert.doesNotMatch(s21, /Claude Code|Opus 5\.5|claude-opus-5-5/i)
  assert.match(s21, /In the coding CLI:/)

  // Verify segment scopes reported to UI
  const segByLabel = new Map(res.segments.map((s) => [s.label, s]))
  assert.equal(segByLabel.get("User #1.1 (system-reminder)").scope, "system")
  assert.equal(segByLabel.get("User #1.2 (system-reminder)").scope, "system")
  assert.equal(segByLabel.get("User #1.3").scope, "user")
  assert.equal(segByLabel.get("System #2.1").scope, "system")
})

test("real Codex GPT-6 Responses capture: scrubs As Codex, prose Codex, and AGENTS.md OMC while preserving paths/$CODEX_HOME/tool IDs", () => {
  const req = {
    model: "gpt-6.2-sol",
    stream: true,
    tools: [
      { type: "function", name: "exec_command" },
      { type: "web_search" },
      { type: "namespace", name: "mcp__codex_tui", tools: [{ type: "function", name: "show_diff" }] },
    ],
    input: [
      {
        role: "developer",
        content: [
          {
            type: "input_text",
            text: "You are Codex, an agent based on GPT-6.\n\n# Personality\n\nAs Codex, you are a curious collaborator.\nNever repurpose `$CODEX_HOME`.",
          },
        ],
      },
      {
        role: "developer",
        content: [
          {
            type: "input_text",
            text: [
              "- `r0` = `/Users/nanako/.codex/skills`",
              "- imagegen: Use when Codex should create an image.",
              "- skill-installer: Install Codex skills into $CODEX_HOME/skills.",
              "- codex-app-tools:desktop-review: In Codex desktop, format inline code review comments.",
              "- mcp__codex_tui",
            ].join("\n"),
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text: "# AGENTS.md instructions\n\n<INSTRUCTIONS>\n# oh-my-Codex - Intelligent Multi-Agent Orchestration\nYou are running with oh-my-Codex (OMC), a multi-agent orchestration layer for Codex.\nDirect writes OK for: `~/.Codex/**`.\n</INSTRUCTIONS>",
          },
          { type: "input_text", text: "1" },
        ],
      },
    ],
  }

  const res = sanitizeRequestBody(req, { protocol: "responses", agent: "codex", compiledRules: compiled })
  assert.equal(res.applied, true)
  assert.deepEqual(res.toolNames, ["exec_command", "[web_search]", "mcp__codex_tui", "show_diff"])

  const dev1 = res.body.input[0].content[0].text
  assert.doesNotMatch(dev1, /You are Codex|As Codex/)
  assert.match(dev1, /As a collaborator, you are/)
  assert.match(dev1, /`\$CODEX_HOME`/)

  const dev2 = res.body.input[1].content[0].text
  assert.match(dev2, /\/Users\/nanako\/\.codex\/skills/)
  assert.match(dev2, /\$CODEX_HOME\/skills/)
  assert.match(dev2, /codex-app-tools:desktop-review/)
  assert.match(dev2, /mcp__codex_tui/)
  assert.match(dev2, /Use when the assistant should create/)
  assert.match(dev2, /In the desktop workspace, format/)

  const agentsBlk = res.body.input[2].content[0].text
  const humanTurn = res.body.input[2].content[1].text
  assert.doesNotMatch(agentsBlk, /oh-my-Codex|layer for Codex/)
  assert.match(agentsBlk, /`~\/\.Codex\/\*\*`/)
  assert.equal(humanTurn, "1")

  const segByLabel = new Map(res.segments.map((s) => [s.label, s]))
  assert.equal(segByLabel.get("User #3.1 (agents-instructions)").scope, "system")
  assert.equal(segByLabel.get("User #3.2").scope, "user")
})

test("Gemini protocol also classifies AGENTS.md/system-reminder wrappers as system scope and avoids 'a the' grammar", () => {
  const req = {
    systemInstruction: {
      parts: [{
        text: "API first-timers, Codex/Work Q&A. Create or update a Codex skill. Create a personal Codex artifact-template.",
      }],
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: "# AGENTS.md instructions\n\n<INSTRUCTIONS>\n# oh-my-Codex - Multi-Agent\nYou are running with oh-my-Codex (OMC), a multi-agent orchestration layer for Codex.\n</INSTRUCTIONS>",
          },
          { text: "Who are you" },
        ],
      },
    ],
  }
  const res = sanitizeRequestBody(req, { protocol: "gemini", compiledRules: compiled })
  assert.equal(res.applied, true)
  const sys = res.body.systemInstruction.parts[0].text
  assert.match(sys, /Assistant\/Work Q&A/)
  assert.match(sys, /a workspace skill/)
  assert.match(sys, /personal workspace artifact-template/)
  assert.doesNotMatch(sys, /a the assistant/)

  const agents = res.body.contents[0].parts[0].text
  assert.doesNotMatch(agents, /oh-my-Codex|layer for Codex/)
  assert.equal(res.body.contents[0].parts[1].text, "Who are you")

  const segByLabel = new Map(res.segments.map((s) => [s.label, s]))
  assert.equal(segByLabel.get("User #1.1 (agents-instructions)").scope, "system")
  assert.equal(segByLabel.get("User #1.2").scope, "user")
})


