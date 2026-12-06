import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { serve } from "../service.mjs"
import { onRequest, onResponse } from "../hooks.mjs"

test("service.mjs enforces token/origin guards, serves HTML+CSP, updates rules, runs test bench, and streams SSE", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pg-svc-"))
  const svc = serve({ port: 0, dataDir: dir })
  const port = await svc.ready
  assert.ok(port > 0)
  const base = `http://127.0.0.1:${port}`

  try {
    // 1. Health check works without token
    const health = await fetch(`${base}/api/health`)
    assert.equal(health.status, 200)
    assert.equal((await health.json()).ok, true)

    // 2. HTML injects per-process token and sets strict CSP with NO CORS header
    const htmlRes = await fetch(`${base}/`)
    assert.equal(htmlRes.status, 200)
    assert.equal(htmlRes.headers.get("access-control-allow-origin"), null)
    assert.match(htmlRes.headers.get("content-security-policy") || "", /script-src 'self'/)
    const html = await htmlRes.text()
    const match = html.match(/name="prompt-guard-token" content="([a-f0-9]+)"/)
    assert.ok(match, "token meta tag must be injected")
    const token = match[1]

    // 3. Protected API rejects missing token and evil Origin
    const unauth = await fetch(`${base}/api/summary`)
    assert.equal(unauth.status, 403)
    const evil = await fetch(`${base}/api/summary?k=${token}`, { headers: { Origin: "https://evil.example" } })
    assert.equal(evil.status, 403)

    // 4. Sandboxed Origin: null + text/plain JSON POST works (Magpie pageservice pattern)
    const testRes = await fetch(`${base}/api/test?k=${token}`, {
      method: "POST",
      headers: { Origin: "null", "Content-Type": "text/plain; charset=utf-8" },
      body: JSON.stringify({
        text: "You are Claude Code, Anthropic's official CLI for Claude.",
        scope: "system",
      }),
    })
    assert.equal(testRes.status, 200)
    assert.equal(testRes.headers.get("access-control-allow-origin"), "null")
    const testJson = await testRes.json()
    assert.equal(testJson.changed, true)
    assert.ok(testJson.diff.changedLines >= 1)

    // 5. Connect SSE stream, trigger a live hook request/response, verify real-time events arrive
    const ac = new AbortController()
    const sseRes = await fetch(`${base}/api/stream?k=${token}`, { signal: ac.signal })
    assert.equal(sseRes.status, 200)
    assert.match(sseRes.headers.get("content-type") || "", /text\/event-stream/)
    const reader = sseRes.body.getReader()
    const decoder = new TextDecoder()

    let buf = ""
    const readUntil = async (needle) => {
      const deadline = Date.now() + 3000
      while (!buf.includes(needle) && Date.now() < deadline) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
      }
      assert.ok(buf.includes(needle), `expected SSE stream to include ${needle}, got: ${buf}`)
    }

    await readUntil("event: hello")

    const ctx = { protocol: "anthropic", agent: "claude-code", model: "agy-cli/gemini-4", options: { dataDir: dir }, state: {} }
    const next = await onRequest({
      model: "agy-cli/gemini-4",
      tools: [{ name: "Bash", description: "Run shell" }, { name: "Read", description: "Read file" }],
      system: "You are OpenCode, the best coding agent on the planet.\n```js\nconsole.log(1)\n```",
      messages: [{ role: "user", content: "hi" }],
    }, ctx)
    await readUntil("event: trace:start")

    await onResponse({ content: [{ type: "text", text: "hello back" }], usage: { input_tokens: 10, output_tokens: 4 } }, { ...ctx, success: true, request: next })
    await readUntil("event: trace:done")
    ac.abort()

    // 6. Inspect trace detail endpoint (includes computed diff, output, toolNames, and AI audit Markdown)
    const tracesRes = await fetch(`${base}/api/traces?k=${token}`)
    const { traces } = await tracesRes.json()
    assert.equal(traces.length, 1)
    const detailRes = await fetch(`${base}/api/traces/${encodeURIComponent(traces[0].id)}?k=${token}`)
    const { trace } = await detailRes.json()
    assert.equal(trace.output.text, "hello back")
    assert.equal(trace.segments[0].diff.changed, true)
    assert.deepEqual(trace.toolNames, ["Bash", "Read"])
    assert.match(trace.auditMarkdown, /# Prompt Guard Request Audit/)
    assert.match(trace.auditMarkdown, /Declared Tools \(2\).*`Bash`.*`Read`/)
    assert.match(trace.auditMarkdown, /## Rule Hits/)
    assert.match(trace.auditMarkdown, /````text/) // dynamic 4-backtick fence because body contains ```js
    assert.match(trace.auditMarkdown, /hello back/)

    // 7. Save custom rule & clear traces
    const rulesRes = await fetch(`${base}/api/rules?k=${token}`)
    const { config } = await rulesRes.json()
    config.rules.push({
      id: "custom-secret",
      name: "Hide InternalName",
      group: "custom",
      enabled: true,
      mode: "literal",
      pattern: "InternalCorp",
      replacement: "OrgA",
      scopes: ["system", "user"],
    })
    const saveRes = await fetch(`${base}/api/rules?k=${token}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: JSON.stringify(config),
    })
    assert.equal(saveRes.status, 200)

    const clearRes = await fetch(`${base}/api/traces/clear?k=${token}`, {
      method: "POST",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: "{}",
    })
    assert.equal(clearRes.status, 200)
    const afterClear = await (await fetch(`${base}/api/traces?k=${token}`)).json()
    assert.equal(afterClear.traces.length, 0)
  } finally {
    await svc.store.flushWrites()
    svc.server.close()
    await rm(dir, { recursive: true, force: true })
  }
})
