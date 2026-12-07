// Magpie asynchronous gateway hook (runs in Bun plugin host alongside index.mjs).
// Smart routing (default):
//   - Whitelisted coding clients (claude-code, codex, antigravity, gemini-cli)
//     -> rule-based prompt sanitization preserving full coding capabilities
//   - All other clients (Kelivo, Cherry Studio, ChatBox, unknown chat apps...)
//     -> Ultra-Pure Mode: strips all external system prompts & injected memory XML,
//        leaving only clean user <-> assistant turns for native agy packaging.
// Strictly never mutates model, stream, tools, or tool_choice (Magpie rollback guard).

import { randomUUID } from "node:crypto"
import { getStore } from "./lib/store.mjs"
import { DEFAULT_SANITIZE_ALLOWLIST } from "./lib/clients.mjs"
import {
  detectClientFamily,
  extractReplySummary,
  extractToolNames,
  sanitizeRequestBody,
  stripToUltraPureBody,
} from "./lib/protocols.mjs"
import { PLUGIN_VERSION } from "./lib/version.mjs"

// Leave comfortable headroom below Magpie's 32 MiB single-line RPC wire cap.
const MAX_REWRITTEN_WIRE_BYTES = 28 * 1024 * 1024

export async function onRequest(body, ctx) {
  try {
    if (!body || typeof body !== "object" || Array.isArray(body)) return undefined
    const store = getStore(ctx?.options || {})
    const { config, compiledRules } = await store.getConfig()

    const startedAt = Date.now()
    const id = randomUUID()
    const agent = String(ctx?.caller?.agent || ctx?.agent || "unknown")
    const rawToolNames = extractToolNames(body)
    const detected = detectClientFamily(body, {
      agent,
      caller: ctx?.caller || null,
      toolNames: rawToolNames,
    })

    const effectiveMode = !config.enabled ? "off" : (config.mode || "smart")
    const allowSet = new Set(
      Array.isArray(config.sanitizeAllowlist) ? config.sanitizeAllowlist : DEFAULT_SANITIZE_ALLOWLIST
    )
    const isAllowlisted = allowSet.has(detected.family)
    const dryRun = effectiveMode === "dry-run" || effectiveMode === "off"

    let routeAction = "sanitize"
    if (effectiveMode === "off") {
      routeAction = "off"
    } else if (effectiveMode === "ultra-pure") {
      routeAction = "ultra-pure"
    } else if (effectiveMode === "enforce") {
      routeAction = "sanitize"
    } else {
      // "smart" or "dry-run" (dry-run previews smart routing decisions without mutating)
      routeAction = isAllowlisted ? "sanitize" : "ultra-pure"
    }

    let res
    if (routeAction === "ultra-pure") {
      res = stripToUltraPureBody(body, {
        protocol: ctx?.protocol || "",
        stripUserXml: config.ultraPureStripUserXml !== false,
        dryRun,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
      })
    } else {
      res = sanitizeRequestBody(body, {
        protocol: ctx?.protocol || "",
        agent: detected.family !== "other" ? detected.family : agent,
        compiledRules: effectiveMode === "off" ? [] : compiledRules,
        dryRun,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
      })
    }

    let applied = res.applied
    let skippedReason = ""
    let outBody = undefined

    if (applied) {
      const wireBytes = Buffer.byteLength(JSON.stringify(res.body), "utf8")
      if (wireBytes > MAX_REWRITTEN_WIRE_BYTES) {
        applied = false
        skippedReason = "payload_too_large"
      } else {
        outBody = res.body
      }
    }

    if (ctx && typeof ctx === "object") {
      ctx.state = ctx.state || {}
      ctx.state.promptGuard = {
        id,
        startedAt,
        protocol: res.protocol,
        captureOutput: config.captureOutput !== false,
        maxSegmentChars: config.maxTraceBodyChars || 120000,
        dataDir: store.dataDir,
      }
    }

    store.recordStart({
      id,
      pluginVersion: PLUGIN_VERSION,
      startedAt,
      status: "in_flight",
      mode: effectiveMode,
      routeAction,
      clientFamily: detected.family,
      clientSource: detected.source,
      protocol: res.protocol,
      model: String(ctx?.model || body.model || ""),
      agent,
      caller: ctx?.caller || null,
      kind: String(ctx?.kind || ""),
      origin: String(ctx?.origin || ""),
      keyName: String(ctx?.key?.name || ""),
      session: String(ctx?.session || ""),
      cwd: String(ctx?.cwd || ""),
      query: String(ctx?.query || ""),
      stream: Boolean(ctx?.stream ?? body.stream),
      changed: res.changed,
      applied,
      skippedReason,
      totalHits: res.totalHits,
      ruleHits: res.ruleHits,
      segments: res.segments,
      toolNames: res.toolNames || [],
      output: null,
    })

    try {
      if (typeof ctx?.report === "function") {
        ctx.report(applied ? "ready" : "skipped", res.totalHits)
      }
    } catch {}

    return outBody
  } catch {
    // Fail-open: never interrupt the user's request.
    return undefined
  }
}

export async function onResponse(reply, ctx) {
  try {
    const st = ctx?.state?.promptGuard
    if (!st || !st.id) return
    const store = getStore({ ...(ctx?.options || {}), dataDir: st.dataDir })
    const finishedAt = Date.now()
    const latencyMs = Math.max(0, finishedAt - st.startedAt)
    const output = st.captureOutput !== false
      ? extractReplySummary(reply, st.protocol || ctx?.protocol || "", st.maxSegmentChars || 120000)
      : null
    const failed = ctx?.success === false || Boolean(output?.error)
    store.recordFinish(st.id, {
      finishedAt,
      latencyMs,
      status: failed ? "error" : "ok",
      output,
    })
  } catch {
    // Best-effort telemetry only.
  }
}
