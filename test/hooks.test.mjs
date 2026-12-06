import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { onRequest, onResponse } from "../hooks.mjs"
import { getStore } from "../lib/store.mjs"

// Mirrors Magpie internal/plugin/host.js rollback guard verbatim.
function assertNoMagpieRollback(orig, next) {
  for (const key of ["tools", "tool_choice", "function_call", "functions", "toolConfig", "model", "stream"]) {
    assert.equal(JSON.stringify(next[key]), JSON.stringify(orig[key]), `host.js rollback guard: key "${key}" changed`)
  }
  assert.equal(JSON.stringify(next.config?.tools), JSON.stringify(orig.config?.tools))
  assert.equal(JSON.stringify(next.config?.toolConfig), JSON.stringify(orig.config?.toolConfig))
}

test("hooks.mjs enforces sanitization, passes Magpie rollback check, records output, and persists to disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pg-hooks-"))
  try {
    const body = {
      model: "agy-cli/gemini-4-argon-high",
      stream: true,
      tools: [{ name: "Edit", description: "Edit files", input_schema: { type: "object" } }],
      tool_choice: { type: "auto" },
      system: "x-anthropic-billing-header: cc_version=2.1\nYou are Claude Code, Anthropic's official CLI for Claude.",
      messages: [{ role: "user", content: "Inspect main.go" }],
    }
    const ctx = {
      protocol: "anthropic",
      model: body.model,
      stream: true,
      agent: "claude-code",
      caller: { agent: "claude-code", name: "Claude Code", via: [] },
      origin: "gateway-key",
      key: { id: "k1", name: "Laptop" },
      session: "sess-1",
      cwd: "/tmp/proj",
      query: "Inspect main.go",
      options: { dataDir: dir },
      state: {},
      report: () => {},
    }

    const next = await onRequest(structuredClone(body), ctx)
    assert.ok(next, "expected modified request body")
    assertNoMagpieRollback(body, next)
    assert.doesNotMatch(next.system, /Claude Code/)

    const store = getStore({ dataDir: dir })
    const inFlight = await store.listTraces()
    assert.equal(inFlight.length, 1)
    assert.equal(inFlight[0].status, "in_flight")
    assert.equal(inFlight[0].applied, true)

    await onResponse(
      {
        content: [{ type: "text", text: "Inspected main.go." }],
        stop_reason: "end_turn",
        usage: { input_tokens: 150, output_tokens: 20, cache_read_input_tokens: 100 },
      },
      { ...ctx, success: true, request: next }
    )
    await store.flushWrites()

    const trace = await store.getTrace(inFlight[0].id)
    assert.equal(trace.status, "ok")
    assert.equal(trace.output.text, "Inspected main.go.")
    assert.equal(trace.output.usage.cacheReadTokens, 100)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("hooks.mjs returns undefined (unchanged fast-path) in dry-run mode while still recording hits", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pg-dry-"))
  try {
    const store = getStore({ dataDir: dir })
    const { config } = await store.getConfig()
    await store.saveConfig({ ...config, mode: "dry-run" })

    const body = {
      model: "agy-cli/gemini-4",
      stream: false,
      messages: [{ role: "system", content: "You are OpenCode, the best coding agent on the planet." }],
    }
    const ctx = { protocol: "chat", agent: "opencode", options: { dataDir: dir }, state: {} }

    const next = await onRequest(structuredClone(body), ctx)
    assert.equal(next, undefined, "dry-run must return undefined to keep Magpie zero-overhead unchanged path")

    const list = await store.listTraces()
    assert.equal(list.length, 1)
    assert.equal(list[0].changed, true)
    assert.equal(list[0].applied, false)
    assert.ok(list[0].totalHits >= 1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
