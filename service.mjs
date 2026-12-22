// Local HTTP + SSE control-plane server for the Prompt Guard Magpie page.
// Proxied automatically by Magpie web (`pageservice.go`) under the user's
// existing domain & MAGPIE_WEB_KEY authentication.

import { createServer } from "node:http"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { readFile } from "node:fs/promises"
import { dirname, join, normalize, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { getStore } from "./lib/store.mjs"
import { RULE_GROUPS, applyRulesToText, compileRules } from "./lib/rules.mjs"
import { ALLOWLIST_CLIENTS, DEFAULT_SANITIZE_ALLOWLIST } from "./lib/clients.mjs"
import { detectClientFamily, sanitizeRequestBody, stripToUltraPureBody } from "./lib/protocols.mjs"
import { computeLineDiff } from "./lib/diff.mjs"
import { formatTraceMarkdown } from "./lib/export.mjs"
import { PLUGIN_VERSION } from "./lib/version.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const APP_DIR = join(HERE, "app")
const MAX_POST_BYTES = 2 * 1024 * 1024

export const TOKEN_HEADER = "x-prompt-guard-token"

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
}

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:"

export function createHandler(options = {}) {
  const port = Number(options.port) > 0 ? Number(options.port) : 3498
  const token = String(options.token || randomBytes(32).toString("hex"))
  const store = options.store || getStore(options)

  const ownOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])

  function hostOK(req) {
    if (options.allowAnyHost) return true
    const host = String(req.headers.host || "").toLowerCase()
    return allowedHosts.has(host) || /^127\.0\.0\.1:\d+$/.test(host) || /^localhost:\d+$/.test(host)
  }

  function originOK(req) {
    const origin = req.headers.origin
    if (origin === undefined || origin === "null") return true
    if (ownOrigins.has(origin)) return true
    if (/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin)) return true
    return false
  }

  function tokenOK(req, url) {
    const q = url.searchParams.get("k")
    const got = Buffer.from(String(req.headers[TOKEN_HEADER] || q || ""))
    const want = Buffer.from(token)
    return got.length === want.length && timingSafeEqual(got, want)
  }

  function applyCors(req, res) {
    const o = req.headers.origin
    if (o) {
      res.setHeader("Access-Control-Allow-Origin", o === "null" ? "null" : o)
      res.setHeader("Vary", "Origin")
    }
  }

  return async function handle(req, res) {
    const url = new URL(req.url ?? "/", "http://127.0.0.1")
    res.setHeader("Cache-Control", "no-store")
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader("Referrer-Policy", "no-referrer")

    if (!hostOK(req) || !originOK(req)) {
      return text(res, 403, "Prompt Guard only serves its own page inside Magpie")
    }

    if (req.method === "OPTIONS") {
      applyCors(req, res)
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
      res.setHeader("Access-Control-Allow-Headers", `content-type, ${TOKEN_HEADER}`)
      res.setHeader("Access-Control-Allow-Private-Network", "true")
      res.writeHead(204)
      return res.end()
    }

    try {
      // Health check (unauthenticated loopback probe)
      if (url.pathname === "/api/health" && req.method === "GET") {
        applyCors(req, res)
        return json(res, 200, { ok: true, service: "prompt-guard", version: PLUGIN_VERSION })
      }

      // All other /api/* routes require per-process token
      if (url.pathname.startsWith("/api/")) {
        applyCors(req, res)
        if (!tokenOK(req, url)) {
          return json(res, 403, { error: "invalid or stale token", reload: true })
        }

        // GET /api/summary
        if (url.pathname === "/api/summary" && req.method === "GET") {
          const summary = await store.getSummary()
          return json(res, 200, { ...summary, pluginVersion: PLUGIN_VERSION })
        }

        // GET /api/traces
        if (url.pathname === "/api/traces" && req.method === "GET") {
          const traces = await store.listTraces({
            limit: url.searchParams.get("limit"),
            agent: url.searchParams.get("agent"),
            modifiedOnly: url.searchParams.get("modifiedOnly") === "1",
            q: url.searchParams.get("q"),
          })
          return json(res, 200, { traces })
        }

        // DELETE /api/traces or POST /api/traces/clear
        if (
          (url.pathname === "/api/traces" && req.method === "DELETE") ||
          (url.pathname === "/api/traces/clear" && req.method === "POST")
        ) {
          await store.clearTraces()
          return json(res, 200, { ok: true })
        }

        // GET /api/traces/:id
        if (url.pathname.startsWith("/api/traces/") && req.method === "GET") {
          const id = decodeURIComponent(url.pathname.slice("/api/traces/".length))
          const trace = await store.getTrace(id)
          if (!trace) return json(res, 404, { error: "trace not found" })
          const segments = (trace.segments || []).map((seg) => ({
            ...seg,
            diff: computeLineDiff(seg.before, seg.after),
          }))
          const enriched = { ...trace, segments }
          return json(res, 200, { trace: { ...enriched, auditMarkdown: formatTraceMarkdown(enriched) } })
        }

        // GET /api/stream (SSE real-time push)
        if (url.pathname === "/api/stream" && req.method === "GET") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
          })
          res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`)
          const onEvent = (ev) => {
            try {
              res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`)
            } catch {}
          }
          store.on("event", onEvent)
          const heartbeat = setInterval(() => {
            try { res.write(": ping\n\n") } catch {}
          }, 20000)
          if (heartbeat.unref) heartbeat.unref()
          req.on("close", () => {
            clearInterval(heartbeat)
            store.off("event", onEvent)
          })
          return
        }

        // GET /api/rules
        if (url.pathname === "/api/rules" && req.method === "GET") {
          const { config } = await store.getConfig()
          return json(res, 200, { config, groups: RULE_GROUPS, allowlistClients: ALLOWLIST_CLIENTS })
        }

        // POST /api/rules
        if (url.pathname === "/api/rules" && req.method === "POST") {
          const payload = await readJsonBody(req)
          const saved = await store.saveConfig(payload)
          return json(res, 200, { config: saved, groups: RULE_GROUPS, allowlistClients: ALLOWLIST_CLIENTS })
        }

        // POST /api/rules/reset
        if (url.pathname === "/api/rules/reset" && req.method === "POST") {
          const saved = await store.resetConfig()
          return json(res, 200, { config: saved, groups: RULE_GROUPS, allowlistClients: ALLOWLIST_CLIENTS })
        }

        // POST /api/test (live sandbox test bench)
        if (url.pathname === "/api/test" && req.method === "POST") {
          const payload = await readJsonBody(req)
          const { config, compiledRules } = await store.getConfig()
          const customRules = Array.isArray(payload.rules) ? compileRules(payload.rules) : compiledRules
          const allowSet = new Set(Array.isArray(config.sanitizeAllowlist) ? config.sanitizeAllowlist : DEFAULT_SANITIZE_ALLOWLIST)

          if (payload.body && typeof payload.body === "object") {
            const detected = detectClientFamily(payload.body, { agent: String(payload.agent || "") })
            const useUltraPure = payload.forceAction === "ultra-pure" ||
              (payload.forceAction !== "sanitize" && config.mode === "smart" && !allowSet.has(detected.family)) ||
              config.mode === "ultra-pure"
            const resBody = useUltraPure
              ? stripToUltraPureBody(payload.body, {
                  protocol: String(payload.protocol || ""),
                  stripUserXml: config.ultraPureStripUserXml !== false,
                  dryRun: false,
                  maxSegmentChars: config.maxTraceBodyChars || 120000,
                })
              : sanitizeRequestBody(payload.body, {
                  protocol: String(payload.protocol || ""),
                  agent: String(payload.agent || ""),
                  compiledRules: customRules,
                  dryRun: false,
                  maxSegmentChars: config.maxTraceBodyChars || 120000,
                })
            const segments = resBody.segments.map((s) => ({
              ...s,
              diff: computeLineDiff(s.before, s.after),
            }))
            return json(res, 200, {
              clientFamily: detected.family,
              routeAction: useUltraPure ? "ultra-pure" : "sanitize",
              changed: resBody.changed,
              totalHits: resBody.totalHits,
              ruleHits: resBody.ruleHits,
              segments,
            })
          }

          const input = String(payload.text ?? "")
          const scope = String(payload.scope || "system")
          const agent = String(payload.agent || "")
          const mockBody = scope === "system"
            ? { system: input, messages: [{ role: "user", content: "hi" }] }
            : { messages: [{ role: "user", content: input }] }
          const detected = detectClientFamily(mockBody, { agent })
          const useUltraPure = payload.forceAction === "ultra-pure" ||
            (payload.forceAction !== "sanitize" && (config.mode === "ultra-pure" || (config.mode === "smart" && !allowSet.has(detected.family))))

          if (useUltraPure) {
            const stripped = stripToUltraPureBody(mockBody, {
              protocol: "anthropic",
              stripUserXml: config.ultraPureStripUserXml !== false,
              dryRun: false,
            })
            const seg = stripped.segments[0] || { before: input, after: input, changed: false, hits: [] }
            const diff = computeLineDiff(seg.before, seg.after)
            return json(res, 200, {
              clientFamily: detected.family,
              routeAction: "ultra-pure",
              changed: seg.changed,
              totalHits: stripped.totalHits,
              ruleHits: stripped.ruleHits,
              before: seg.before,
              after: seg.after,
              diff,
            })
          }

          const out = applyRulesToText(input, customRules, { scope, agent })
          const diff = computeLineDiff(input, out.text)
          const totalHits = out.hits.reduce((sum, h) => sum + h.count, 0)
          return json(res, 200, {
            clientFamily: detected.family,
            routeAction: "sanitize",
            changed: out.changed,
            totalHits,
            ruleHits: out.hits,
            before: input,
            after: out.text,
            diff,
          })
        }

        return json(res, 404, { error: "not found" })
      }

      // Static files from app/
      if (req.method !== "GET" && req.method !== "HEAD") {
        return text(res, 405, "method not allowed")
      }
      let rel
      try {
        rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1))
      } catch {
        return text(res, 400, "bad path")
      }
      const full = normalize(join(APP_DIR, rel))
      if (!full.startsWith(APP_DIR + sep)) return text(res, 400, "bad path")
      const content = await readFile(full).catch(() => null)
      if (!content) return text(res, 404, "not found")
      const ext = full.slice(full.lastIndexOf("."))

      if (full === join(APP_DIR, "index.html")) {
        // Inject per-process token into HTML; NEVER set CORS headers on HTML.
        const html = content.toString("utf8").replace(
          "<head>",
          `<head>\n  <meta name="prompt-guard-token" content="${token}">`
        )
        res.writeHead(200, {
          "Content-Type": MIME[".html"],
          "Content-Security-Policy": CSP,
        })
        return res.end(html)
      }

      applyCors(req, res)
      res.writeHead(200, {
        "Content-Type": MIME[ext] ?? "application/octet-stream",
        "Content-Security-Policy": CSP,
      })
      res.end(content)
    } catch (e) {
      const code = Number(e?.statusCode) || 500
      return json(res, code, { error: String(e?.message || e) })
    }
  }
}

export function serve(options = {}) {
  const port = options.port === 0 ? 0 : (Number(options.port) > 0 ? Number(options.port) : 3498)
  const host = String(options.host || "127.0.0.1")
  const token = String(options.token || randomBytes(32).toString("hex"))
  const store = options.store || getStore(options)
  const server = createServer(createHandler({ ...options, port, token, store }))
  // Magpie restarts its plugin host on every plugin change, and the retiring
  // host can hold this fixed port for a while: a hundred seconds is normal
  // when a plugin's init hangs, and prompt-guard never got the port back then
  // (the 30 x 2s budget ran out, the feature stayed off for that host's whole
  // life). So: fast retries first, then slower ones for as long as we live.
  const fastDelay = Number(options.retryDelayMs) >= 0 ? Number(options.retryDelayMs) : 2000
  const slowDelay = Number(options.slowRetryDelayMs) >= 0 ? Number(options.slowRetryDelayMs) : 5000
  const FAST_TRIES = 30
  let closing = false
  let retryTimer = null
  let settleReady = () => {}

  const ready = new Promise((resolve) => {
    settleReady = resolve
    let tries = 0
    const attempt = () => {
      retryTimer = null
      if (closing) return
      server.listen(port, host)
    }
    const later = (ms) => {
      retryTimer = setTimeout(attempt, ms)
      if (retryTimer.unref) retryTimer.unref()
    }
    server.on("listening", () => {
      tries = 0
      if (closing) {
        // stop() ran while a listen attempt was in flight: drop it again
        server.close()
        return
      }
      const addr = server.address()
      const actualPort = typeof addr === "object" && addr ? addr.port : port
      resolve(actualPort)
    })
    server.on("error", (e) => {
      if (closing) return resolve(null)
      if (e?.code !== "EADDRINUSE" || port === 0) {
        console.error("[prompt-guard] failed to listen:", e?.message || e)
        return resolve(null)
      }
      tries++
      if (tries === 1) {
        // Say who has the port: during a host handover it is another
        // prompt-guard (still serving the page, and going away), while a
        // foreign program on 3498 means the console will never get it.
        void whoHasPort(port, host).then((holder) => {
          if (closing) return
          if (holder === "prompt-guard") {
            console.log(`[prompt-guard] 127.0.0.1:${port} is still held by another prompt-guard instance (host handover); taking over when it lets go`)
          } else if (holder) {
            console.log(`[prompt-guard] 127.0.0.1:${port} is held by ${holder}; retrying in the background`)
          }
        })
      }
      if (tries === FAST_TRIES + 1) {
        console.log(`[prompt-guard] still waiting for 127.0.0.1:${port} after ${Math.round(((tries - 1) * fastDelay) / 1000)}s; keeping at it every ${slowDelay / 1000}s`)
      }
      later(tries <= FAST_TRIES ? fastDelay : slowDelay)
    })
    attempt()
  })

  // Hand the port back: on plugin deactivate/unload, and on a host that is
  // being replaced while this instance is still retrying.
  const stop = () =>
    new Promise((resolve) => {
      closing = true
      if (retryTimer) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
      settleReady(null) // no-op if it already resolved with the port
      if (!server.listening) return resolve()
      server.close(() => resolve())
      // open SSE streams would otherwise keep the socket and the port alive
      if (typeof server.closeAllConnections === "function") server.closeAllConnections()
    })

  return { server, port, token, store, ready, stop }
}

// whoHasPort says what answers on host:port: "prompt-guard" for one of our own
// instances (version included), a service name for something else we can name,
// or "" when nothing answers - so the log line does not guess.
async function whoHasPort(port, host) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 800)
  if (timer.unref) timer.unref()
  try {
    const res = await fetch(`http://${host}:${port}/api/health`, { signal: ctl.signal })
    const body = await res.json().catch(() => null)
    if (body?.service === "prompt-guard") return "prompt-guard"
    if (body?.service) return `another service (${String(body.service)})`
    return "another service"
  } catch {
    return ""
  } finally {
    clearTimeout(timer)
  }
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_POST_BYTES) {
      const err = new Error("request body too large")
      err.statusCode = 413
      throw err
    }
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    const err = new Error("invalid JSON body")
    err.statusCode = 400
    throw err
  }
}

function json(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" })
  res.end(JSON.stringify(body))
}

function text(res, code, body) {
  res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" })
  res.end(body)
}

// Allow standalone execution: `node service.mjs`
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const p = Number(process.env.PROMPT_GUARD_PORT) || 3498
  const s = serve({ port: p })
  s.ready.then((bound) => {
    if (bound) console.log(`[prompt-guard] standalone console at http://127.0.0.1:${bound}/`)
  })
}
