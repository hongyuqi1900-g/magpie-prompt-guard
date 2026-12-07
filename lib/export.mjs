// Formats a captured trace into a compact, lossless, AI-friendly Markdown audit report:
// - Metadata summary + read-only tool inventory
// - Rule hits table with exact before -> after samples
// - Per-segment unified diff (for changed segments) + final sanitized text (zero side-by-side duplication)
// - Dynamic fence length so embedded ``` code blocks never break Markdown parsing

function fenceFor(text, lang = "text") {
  const s = String(text ?? "")
  let maxRun = 2
  for (const m of s.matchAll(/`+/g)) {
    if (m[0].length > maxRun) maxRun = m[0].length
  }
  const fence = "`".repeat(maxRun + 1)
  return `${fence}${lang}\n${s}\n${fence}`
}

function renderUnifiedDiff(diff) {
  if (!diff || !diff.changed) return ""
  const rows = diff.compactRows || diff.rows || []
  const lines = []
  for (const r of rows) {
    if (r.kind === "gap") {
      lines.push(`@@ ... ${r.skipped} unchanged lines omitted ... @@`)
      continue
    }
    const leftText = (r.left || []).map((c) => c.text).join("")
    const rightText = (r.right || []).map((c) => c.text).join("")
    if (r.kind === "eq") {
      lines.push(`  ${leftText}`)
    } else if (r.kind === "del") {
      lines.push(`- ${leftText}`)
    } else if (r.kind === "add") {
      lines.push(`+ ${rightText}`)
    } else if (r.kind === "mod") {
      lines.push(`- ${leftText}`)
      lines.push(`+ ${rightText}`)
    }
  }
  return lines.join("\n")
}

function escapeCell(s) {
  return String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, "↵")
}

export function formatTraceMarkdown(trace) {
  if (!trace || typeof trace !== "object") return ""
  const out = []
  const segs = Array.isArray(trace.segments) ? trace.segments : []
  const changedSegs = segs.filter((s) => s.changed).length
  const statusLabel = trace.status === "error"
    ? "upstream_error_or_disconnected"
    : trace.status === "in_flight"
      ? "in_flight"
      : "ok"

  out.push("# Prompt Guard Request Audit")
  out.push("")
  out.push(`- **Trace ID**: \`${trace.id || "-"}\`${trace.pluginVersion ? ` | **Plugin**: \`v${trace.pluginVersion}\`` : ""}`)
  out.push(`- **Time**: ${trace.startedAt ? new Date(trace.startedAt).toISOString() : "-"} | **Latency**: ${trace.latencyMs != null ? `${trace.latencyMs} ms` : "in_flight"}`)
  out.push(`- **Client (Agent)**: \`${trace.agent || "unknown"}\`${trace.clientFamily ? ` (detected: \`${trace.clientFamily}\` via \`${trace.clientSource || "default"}\`)` : ""} | **Protocol**: \`${trace.protocol || "unknown"}\` | **Model**: \`${trace.model || "-"}\``)
  out.push(`- **Guard Mode**: \`${trace.mode || "smart"}\`${trace.routeAction ? ` → **Action**: \`${trace.routeAction}\`` : ""} | **Applied**: \`${Boolean(trace.applied)}\` | **Status**: \`${statusLabel}\``)
  out.push(`- **Sanitization**: \`${Number(trace.totalHits) || 0}\` hits across \`${changedSegs} / ${segs.length}\` segments${trace.skippedReason ? ` (skipped: \`${trace.skippedReason}\`)` : ""}`)
  if (trace.cwd) out.push(`- **Working Dir**: \`${trace.cwd}\``)
  if (trace.origin || trace.keyName) {
    out.push(`- **Origin**: \`${trace.origin || "-"}\`${trace.keyName ? ` | **Key**: \`${trace.keyName}\`` : ""}`)
  }
  const u = trace.output?.usage
  if (u && u.totalTokens) {
    out.push(`- **Tokens**: input=\`${u.inputTokens}\`, output=\`${u.outputTokens}\`, cache_read=\`${u.cacheReadTokens}\`, cache_write=\`${u.cacheWriteTokens}\``)
  }
  if (Array.isArray(trace.toolNames) && trace.toolNames.length) {
    const preview = trace.toolNames.slice(0, 60).map((n) => `\`${n}\``).join(", ")
    const extra = trace.toolNames.length > 60 ? ` ... (+${trace.toolNames.length - 60} more)` : ""
    out.push(`- **Declared Tools (${trace.toolNames.length})**: ${preview}${extra}`)
  }

  // Rule hits summary table
  const hits = Array.isArray(trace.ruleHits) ? trace.ruleHits : []
  out.push("")
  out.push("## Rule Hits")
  if (!hits.length) {
    out.push("_No rules matched._")
  } else {
    out.push("| Rule ID | Rule Name | Group | Scopes | Hits | Sample |")
    out.push("|---|---|---|---|---:|---|")
    for (const h of hits) {
      const sample = h.samples?.[0]
        ? `\`${escapeCell(sampleClip(h.samples[0].from))}\` → ${h.samples[0].to === "" ? "*(deleted)*" : `\`${escapeCell(sampleClip(h.samples[0].to))}\``}`
        : "-"
      out.push(`| \`${escapeCell(h.ruleId)}\` | ${escapeCell(h.ruleName)} | \`${escapeCell(h.group)}\` | \`${escapeCell((h.scopes || []).join(","))}\` | ${h.count} | ${sample} |`)
    }
  }

  // Segments: unified diff + full sanitized payload (lossless, no side-by-side duplication)
  out.push("")
  out.push("## Segments (Diff & Outgoing Payload)")
  if (!segs.length) {
    out.push("_No text segments captured._")
  } else {
    segs.forEach((seg, idx) => {
      const emptied = seg.changed && seg.afterChars === 0
      const stateTag = seg.changed
        ? `CHANGED ×${seg.hitCount} (${seg.beforeChars} → ${seg.afterChars} chars${emptied ? ", pruned if system block" : ""})`
        : `UNCHANGED (${seg.beforeChars} chars)`
      out.push("")
      out.push(`### ${idx + 1}. ${seg.label} [\`${seg.scope}\`] — ${stateTag}`)
      if (seg.changed) {
        const diffText = renderUnifiedDiff(seg.diff)
        if (diffText) {
          out.push("**Diff (`-` original / `+` sanitized):**")
          out.push(fenceFor(diffText, "diff"))
        }
        if (emptied) {
          out.push("**Outgoing text:** *(empty — removed)*")
        } else {
          out.push("**Outgoing text (after sanitization):**")
          out.push(fenceFor(seg.after, "text"))
        }
      } else {
        out.push(fenceFor(seg.before, "text"))
      }
    })
  }

  // Upstream reply / error
  const reply = trace.output
  if (reply && (reply.error || reply.text || reply.thinking || (reply.toolCalls && reply.toolCalls.length))) {
    out.push("")
    out.push("## Upstream Output / Status")
    if (reply.error) {
      out.push("**Error:**")
      out.push(fenceFor(reply.error, "text"))
    }
    if (reply.thinking) {
      out.push("**Thinking:**")
      out.push(fenceFor(reply.thinking, "text"))
    }
    if (reply.text) {
      out.push("**Assistant Text:**")
      out.push(fenceFor(reply.text, "text"))
    }
    if (Array.isArray(reply.toolCalls) && reply.toolCalls.length) {
      out.push("**Tool Calls:**")
      for (const tc of reply.toolCalls) {
        out.push(`- \`${tc.name}\` (\`${tc.id || "-"}\`)`)
        if (tc.inputPreview) out.push(fenceFor(tc.inputPreview, "json"))
      }
    }
  }

  return out.join("\n")
}

function sampleClip(s) {
  const str = String(s ?? "")
  return str.length > 80 ? str.slice(0, 80) + "…" : str
}
