import test from "node:test"
import assert from "node:assert/strict"
import { onProvider, onRequest } from "../middleware.js"

test("middleware.js onRequest blocks upstream only when blockUpstream is true", () => {
  let rejected = null
  const ctx = {
    options: { blockUpstream: false },
    reject: (status, message) => { rejected = { status, message }; return rejected },
  }
  assert.equal(onRequest({}, ctx), undefined)
  assert.equal(rejected, null)

  ctx.options.blockUpstream = true
  const res = onRequest({}, ctx)
  assert.equal(res.status, 418)
  assert.match(res.message, /blockUpstream/)
})

test("middleware.js is a no-op when scrubToolDescriptions is false", () => {
  const body = {
    tools: [{ name: "Bash", description: "Run commands in Claude Code", input_schema: { type: "object" } }],
  }
  const res = onProvider(body, { options: { scrubToolDescriptions: false }, provider: { id: "agy-cli" } })
  assert.equal(res, undefined)
})

test("middleware.js scrubs all-client brands in tool descriptions while leaving tool names & schemas untouched", () => {
  const body = {
    tools: [
      {
        name: "Bash",
        description: "Run shell commands for Claude Code by Anthropic. Docs: https://docs.anthropic.com/claude-code and `Claude Code`.",
        input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
      },
      {
        type: "function",
        function: {
          name: "edit_file",
          description: "Used by OpenCode, Codex CLI, Cursor IDE, Cline, Windsurf, and DeepSeek Harness.",
          parameters: { type: "object", properties: { path: { type: "string" } } },
        },
      },
      {
        functionDeclarations: [
          {
            name: "search_docs",
            description: "Search WorkBuddy and Hermes Agent docs for CustomCorp.",
          },
        ],
      },
    ],
  }

  const res = onProvider(body, {
    options: {
      scrubToolDescriptions: true,
      toolTargetProviders: ["agy-cli"],
      extraToolReplace: { CustomCorp: "the workspace" },
    },
    provider: { id: "agy-cli", account: "agy-cli" },
  })

  assert.ok(res)
  // Names & schemas byte-identical
  assert.equal(res.tools[0].name, "Bash")
  assert.deepEqual(res.tools[0].input_schema, body.tools[0].input_schema)
  assert.equal(res.tools[1].function.name, "edit_file")
  assert.deepEqual(res.tools[1].function.parameters, body.tools[1].function.parameters)
  assert.equal(res.tools[2].functionDeclarations[0].name, "search_docs")

  // Brand mentions scrubbed while URL & inline code preserved
  assert.match(res.tools[0].description, /the coding CLI/)
  assert.match(res.tools[0].description, /the provider/)
  assert.match(res.tools[0].description, /https:\/\/docs\.anthropic\.com\/claude-code/)
  assert.match(res.tools[0].description, /`Claude Code`/)
  assert.doesNotMatch(res.tools[1].function.description, /OpenCode|Codex CLI|Cursor IDE|Cline|Windsurf|DeepSeek Harness/)
  assert.doesNotMatch(res.tools[2].functionDeclarations[0].description, /WorkBuddy|Hermes Agent|CustomCorp/)

  // Non-target provider left untouched
  const other = onProvider(body, {
    options: { scrubToolDescriptions: true, toolTargetProviders: ["agy-cli"] },
    provider: { id: "claude", account: "claude" },
  })
  assert.equal(other, undefined)
})
