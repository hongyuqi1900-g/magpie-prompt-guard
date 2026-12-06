// Prompt Guard Web Console — zero dependencies, strictly relative URLs,
// sandbox-safe (no inline scripts/handlers, works through Magpie's reverse proxy).

(() => {
  const token = document.querySelector('meta[name="prompt-guard-token"]')?.getAttribute("content") || ""
  const params = new URLSearchParams(location.search)
  const initTheme = params.get("theme")
  if (initTheme === "light" || initTheme === "dark") {
    document.documentElement.dataset.theme = initTheme
  } else if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    document.documentElement.dataset.theme = "light"
  }

  const state = {
    tab: "monitor",
    subtab: "diff",
    diffView: "split",
    onlyChanged: true,
    compactLines: true,
    config: null,
    groups: [],
    traces: [],
    selectedId: null,
    selectedTrace: null,
    summary: null,
    filters: { q: "", agent: "", modifiedOnly: false },
    rulesFilter: { q: "", group: "" },
    reloadedOnce: false,
  }

  const $ = (id) => document.getElementById(id)

  function apiUrl(path, query = {}) {
    const u = new URL(path, location.href)
    if (token) u.searchParams.set("k", token)
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v))
    }
    return u.toString()
  }

  async function apiGet(path, query = {}) {
    const res = await fetch(apiUrl(path, query))
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}))
      if (data.reload && !state.reloadedOnce) {
        state.reloadedOnce = true
        location.reload()
        return null
      }
      throw new Error(data.error || "Forbidden")
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    return res.json()
  }

  async function apiPost(path, payload = {}) {
    // Use text/plain carrying JSON so Origin: null sandboxed frames avoid PNA/CORS preflight issues.
    const res = await fetch(apiUrl(path), {
      method: "POST",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: JSON.stringify(payload),
    })
    if (res.status === 403) {
      const data = await res.json().catch(() => ({}))
      if (data.reload && !state.reloadedOnce) {
        state.reloadedOnce = true
        location.reload()
        return null
      }
      throw new Error(data.error || "Forbidden")
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.error || `HTTP ${res.status}`)
    }
    return res.json()
  }

  let toastTimer = null
  function showToast(msg) {
    const el = $("toast")
    el.textContent = msg
    el.classList.remove("hidden")
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600)
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  }

  function fmtNum(n) {
    const v = Number(n) || 0
    if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`
    if (v >= 10_000) return `${(v / 1_000).toFixed(1)}k`
    return v.toLocaleString()
  }

  function fmtTime(ts) {
    if (!ts) return "-"
    const d = new Date(ts)
    return d.toLocaleTimeString([], { hour12: false })
  }

  // ── Summary & Header ────────────────────────────────────────────────────────
  function renderSummary() {
    const s = state.summary
    if (!s) return
    $("kpi-total").textContent = fmtNum(s.totalRequests)
    $("kpi-inflight").textContent = `进行中 ${s.inFlight}`
    $("kpi-modified").textContent = fmtNum(s.modifiedRequests)
    const rate = s.totalRequests ? Math.round((s.modifiedRequests / s.totalRequests) * 100) : 0
    $("kpi-rate").textContent = `命中率 ${rate}%`
    $("kpi-hits").textContent = fmtNum(s.totalHits)
    $("kpi-top-rule").textContent = s.topRules?.[0]
      ? `最高频: ${s.topRules[0].ruleName} (×${s.topRules[0].count})`
      : "暂无命中"
    $("kpi-latency").textContent = `${fmtNum(s.avgLatencyMs)} ms`
    $("kpi-failed").textContent = `失败 ${s.failed}`
    $("kpi-tokens").textContent = fmtNum(s.tokens?.totalTokens || 0)
    $("kpi-cache").textContent = `缓存命中 ${fmtNum(s.tokens?.cacheReadTokens || 0)}`
    $("rule-count-label").textContent = `已启用 ${s.activeRules} / ${s.totalRules} 条规则`

    const activeMode = !s.enabled ? "off" : s.mode
    document.querySelectorAll(".mode-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === activeMode)
    })

    // Populate agent dropdown
    const sel = $("filter-agent")
    const cur = sel.value
    const opts = ['<option value="">全部客户端</option>']
    for (const a of s.agents || []) {
      opts.push(`<option value="${esc(a.name)}">${esc(a.name)} (${a.count})</option>`)
    }
    sel.innerHTML = opts.join("")
    sel.value = cur
  }

  async function refreshSummary() {
    const data = await apiGet("./api/summary")
    if (data) {
      state.summary = data
      renderSummary()
    }
  }

  // ── Traces List & Detail ────────────────────────────────────────────────────
  function renderTraceList() {
    const listEl = $("trace-list")
    if (!state.traces.length) {
      listEl.innerHTML = '<div class="empty-state">暂无符合条件的请求记录</div>'
      return
    }
    listEl.innerHTML = state.traces.map((t) => {
      const sel = t.id === state.selectedId ? " selected" : ""
      let statusBadge = '<span class="badge">放行</span>'
      if (t.status === "in_flight") statusBadge = '<span class="badge badge-dry">进行中…</span>'
      else if (t.status === "error") statusBadge = '<span class="badge badge-err">失败</span>'
      else if (t.applied) statusBadge = `<span class="badge badge-mod">改写 ×${t.totalHits}</span>`
      else if (t.changed) statusBadge = `<span class="badge badge-dry">模拟 ×${t.totalHits}</span>`
      else statusBadge = '<span class="badge badge-ok">原样放行</span>'

      const latency = t.latencyMs != null ? `${t.latencyMs}ms` : ""
      const preview = t.queryPreview || t.outputPreview || "(无文本摘要)"
      return `
        <button type="button" class="trace-item${sel}" data-trace-id="${esc(t.id)}">
          <div class="trace-row-top">
            <span class="badge badge-agent">${esc(t.agent || "unknown")}</span>
            ${statusBadge}
            <span class="trace-time">${esc(fmtTime(t.startedAt))}</span>
          </div>
          <div class="trace-row-mid">
            <span class="trace-model">${esc(t.model || "-")}</span>
            <span class="trace-time">${esc(latency)}</span>
          </div>
          <div class="trace-query">${esc(preview)}</div>
        </button>
      `
    }).join("")
  }

  async function refreshTraces() {
    const data = await apiGet("./api/traces", {
      limit: 120,
      agent: state.filters.agent,
      modifiedOnly: state.filters.modifiedOnly ? "1" : "",
      q: state.filters.q,
    })
    if (!data) return
    state.traces = data.traces || []
    renderTraceList()
    if (!state.selectedId && state.traces.length) {
      selectTrace(state.traces[0].id)
    }
  }

  async function selectTrace(id) {
    state.selectedId = id
    renderTraceList()
    const data = await apiGet(`./api/traces/${encodeURIComponent(id)}`)
    if (!data || !data.trace) return
    state.selectedTrace = data.trace
    renderTraceDetail()
  }

  function renderChunks(chunks) {
    return (chunks || []).map((c) => {
      if (c.type === "del") return `<span class="hl-del">${esc(c.text)}</span>`
      if (c.type === "add") return `<span class="hl-add">${esc(c.text)}</span>`
      return esc(c.text)
    }).join("")
  }

  function renderDiffTable(diff, viewMode, compact) {
    if (!diff) return '<div class="empty-state">无差异数据</div>'
    const rows = compact && diff.compactRows ? diff.compactRows : (diff.rows || [])
    if (!rows.length) return '<div class="empty-state">内容未变化</div>'

    if (viewMode === "unified") {
      const body = rows.map((r) => {
        if (r.kind === "gap") {
          return `<tr class="row-gap"><td colspan="2">⋯ 折叠 ${r.skipped} 行未修改内容 ⋯</td></tr>`
        }
        if (r.kind === "eq") {
          return `<tr><td class="ln">${r.leftNo ?? ""}</td><td>${renderChunks(r.left)}</td></tr>`
        }
        let html = ""
        if (r.left && r.left.length) {
          html += `<tr class="u-del"><td class="ln">-${r.leftNo ?? ""}</td><td>${renderChunks(r.left)}</td></tr>`
        }
        if (r.right && r.right.length) {
          html += `<tr class="u-add"><td class="ln">+${r.rightNo ?? ""}</td><td>${renderChunks(r.right)}</td></tr>`
        }
        return html
      }).join("")
      return `<table class="diff-table"><thead><tr><th style="width:52px">行号</th><th>统一对比（红删 / 绿增）</th></tr></thead><tbody>${body}</tbody></table>`
    }

    const body = rows.map((r) => {
      if (r.kind === "gap") {
        return `<tr class="row-gap"><td colspan="4">⋯ 折叠 ${r.skipped} 行未修改内容 ⋯</td></tr>`
      }
      return `
        <tr class="row-${r.kind}">
          <td class="ln">${r.leftNo ?? ""}</td>
          <td class="left-cell">${renderChunks(r.left)}</td>
          <td class="ln">${r.rightNo ?? ""}</td>
          <td class="right-cell">${renderChunks(r.right)}</td>
        </tr>
      `
    }).join("")
    return `
      <table class="diff-table">
        <thead>
          <tr>
            <th style="width:42px">#</th>
            <th>入站原文 (Client)</th>
            <th style="width:42px">#</th>
            <th>实际出站 (Sanitized)</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    `
  }

  function renderTraceDetail() {
    const t = state.selectedTrace
    if (!t) {
      $("detail-empty").classList.remove("hidden")
      $("detail-content").classList.add("hidden")
      return
    }
    $("detail-empty").classList.add("hidden")
    $("detail-content").classList.remove("hidden")

    $("det-agent").textContent = t.agent || "unknown"
    $("det-model").textContent = t.model || "-"
    $("det-proto").textContent = t.protocol || "-"

    const stEl = $("det-status")
    stEl.className = "badge " + (t.status === "error" ? "badge-err" : t.status === "in_flight" ? "badge-dry" : "badge-ok")
    stEl.textContent = t.status === "error" ? "失败" : t.status === "in_flight" ? "进行中" : "完成"

    const modeEl = $("det-mode")
    modeEl.className = "badge " + (t.applied ? "badge-mod" : "badge-dry")
    modeEl.textContent = t.applied ? `已改写 ×${t.totalHits}` : t.changed ? `Dry-Run 命中 ×${t.totalHits}` : `未命中 (${t.mode})`

    const u = t.output?.usage
    const meta = [
      `时间: ${new Date(t.startedAt).toLocaleString()}`,
      t.latencyMs != null ? `耗时: ${t.latencyMs} ms` : "耗时: 进行中",
      u ? `Token: in ${fmtNum(u.inputTokens)} / out ${fmtNum(u.outputTokens)} / cache ${fmtNum(u.cacheReadTokens)}` : "",
      t.origin ? `来源: ${t.origin}` : "",
      t.cwd ? `目录: ${t.cwd}` : "",
      t.skippedReason ? `跳过原因: ${t.skippedReason}` : "",
    ].filter(Boolean)
    $("det-meta").innerHTML = meta.map((m) => `<span>${esc(m)}</span>`).join("")
    $("det-hits-pill").textContent = String(t.totalHits || 0)

    // Subview 1: Diff
    const segs = t.segments || []
    const visibleSegs = state.onlyChanged ? segs.filter((s) => s.changed) : segs
    if (!visibleSegs.length) {
      $("subview-diff").innerHTML = state.onlyChanged && segs.length
        ? '<div class="empty-state">本条请求未触发任何改写规则。取消勾选「仅看改动段」可查看完整入站原文。</div>'
        : '<div class="empty-state">本条请求没有可解析的文本段。</div>'
    } else {
      $("subview-diff").innerHTML = visibleSegs.map((seg) => {
        const badge = seg.changed
          ? `<span class="badge badge-mod">命中 ×${seg.hitCount}</span>`
          : '<span class="badge">未改写</span>'
        return `
          <div class="seg-card">
            <div class="seg-head">
              <div class="seg-head-left">
                <strong>${esc(seg.label)}</strong>
                <span class="badge">${esc(seg.scope)}</span>
                ${badge}
              </div>
              <div class="seg-head-right">${seg.beforeChars} → ${seg.afterChars} chars</div>
            </div>
            ${renderDiffTable(seg.diff, state.diffView, state.compactLines)}
          </div>
        `
      }).join("")
    }

    // Subview 2: Hits
    const hits = t.ruleHits || []
    if (!hits.length) {
      $("subview-hits").innerHTML = '<div class="empty-state">本条请求没有命中任何清洗规则。</div>'
    } else {
      $("subview-hits").innerHTML = hits.map((h) => {
        const samples = (h.samples || []).map((s) => `
          <div class="sample-pair">
            <div class="sample-from">${esc(s.from)}</div>
            <div class="muted">→</div>
            <div class="sample-to">${s.to === "" ? "<em>(已删除)</em>" : esc(s.to)}</div>
          </div>
        `).join("")
        return `
          <div class="hit-card">
            <div class="hit-head">
              <div>
                <strong>${esc(h.ruleName)}</strong>
                <span class="badge">${esc(h.group)}</span>
                <span class="badge">${esc((h.scopes || []).join(", "))}</span>
              </div>
              <span class="badge badge-mod">×${h.count}</span>
            </div>
            ${samples}
          </div>
        `
      }).join("")
    }

    // Subview 3: Output & Metadata
    const out = t.output
    const parts = []
    if (out?.error) {
      parts.push(`<div class="out-card"><div class="card-title"><span class="badge badge-err">上游错误</span></div><pre class="out-pre">${esc(out.error)}</pre></div>`)
    }
    if (out?.thinking) {
      parts.push(`<div class="out-card"><details><summary class="card-title" style="cursor:pointer">思考过程 (Thinking · ${out.thinking.length} chars)</summary><pre class="out-pre">${esc(out.thinking)}</pre></details></div>`)
    }
    if (out?.text) {
      parts.push(`<div class="out-card"><div class="card-title"><span>模型回复正文</span><span class="muted">${esc(out.stopReason || "")}</span></div><pre class="out-pre">${esc(out.text)}</pre></div>`)
    }
    if (out?.toolCalls?.length) {
      const tcHtml = out.toolCalls.map((tc) => `
        <div style="margin-bottom:8px">
          <div style="margin-bottom:4px"><span class="badge badge-agent">${esc(tc.name)}</span> <span class="muted mono">${esc(tc.id)}</span></div>
          <pre class="out-pre">${esc(tc.inputPreview)}</pre>
        </div>
      `).join("")
      parts.push(`<div class="out-card"><div class="card-title">工具调用 (${out.toolCalls.length})</div>${tcHtml}</div>`)
    }
    if (!parts.length) {
      parts.push(`<div class="out-card"><div class="empty-state">${t.status === "in_flight" ? "模型正在流式生成中，完成后将自动刷新…" : "无输出文本记录"}</div></div>`)
    }

    parts.push(`
      <div class="out-card">
        <div class="card-title">请求元数据</div>
        <div class="kv-grid">
          <div class="kv-box"><div class="kv-k">Trace ID</div><div class="kv-v">${esc(t.id)}</div></div>
          <div class="kv-box"><div class="kv-k">Session</div><div class="kv-v">${esc(t.session || "-")}</div></div>
          <div class="kv-box"><div class="kv-k">Gateway Key</div><div class="kv-v">${esc(t.keyName || "-")}</div></div>
          <div class="kv-box"><div class="kv-k">Stream</div><div class="kv-v">${t.stream ? "true" : "false"}</div></div>
          <div class="kv-box"><div class="kv-k">Kind</div><div class="kv-v">${esc(t.kind || "main")}</div></div>
          <div class="kv-box"><div class="kv-k">Working Dir</div><div class="kv-v">${esc(t.cwd || "-")}</div></div>
        </div>
      </div>
    `)
    $("subview-output").innerHTML = parts.join("")
  }

  // ── Rules Manager ───────────────────────────────────────────────────────────
  async function loadRules() {
    const data = await apiGet("./api/rules")
    if (!data) return
    state.config = data.config
    state.groups = data.groups || []
    populateGroupSelects()
    renderRules()
  }

  function populateGroupSelects() {
    const filterSel = $("rules-group-filter")
    const formSel = $("rf-group")
    const curFilter = filterSel.value
    filterSel.innerHTML = '<option value="">全部 12 组客户端</option>' +
      state.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.zh || g.label)}</option>`).join("")
    filterSel.value = curFilter

    formSel.innerHTML = state.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.zh || g.label)}</option>`).join("")
    formSel.value = "custom"
  }

  function renderRules() {
    if (!state.config) return
    const q = state.rulesFilter.q.trim().toLowerCase()
    const groupFilter = state.rulesFilter.group
    const container = $("rules-groups-container")

    const byGroup = new Map()
    for (const g of state.groups) byGroup.set(g.id, [])
    for (const r of state.config.rules || []) {
      const gid = byGroup.has(r.group) ? r.group : "custom"
      if (groupFilter && gid !== groupFilter) continue
      if (q) {
        const hay = `${r.name} ${r.pattern} ${r.replacement} ${r.id}`.toLowerCase()
        if (!hay.includes(q)) continue
      }
      byGroup.get(gid).push(r)
    }

    const cards = []
    for (const g of state.groups) {
      if (groupFilter && g.id !== groupFilter) continue
      const list = byGroup.get(g.id) || []
      if (!list.length && g.id !== "custom") continue
      const onCount = list.filter((r) => r.enabled).length
      const rows = list.length ? list.map((r) => `
        <div class="rule-row${r.enabled ? "" : " disabled"}" data-rule-id="${esc(r.id)}">
          <input type="checkbox" class="rule-toggle" data-rule-id="${esc(r.id)}" ${r.enabled ? "checked" : ""}>
          <div class="rule-main">
            <div class="rule-title-line">
              <span class="rule-name">${esc(r.name)}</span>
              <span class="badge">${esc(r.mode)}</span>
              ${(r.scopes || []).map((s) => `<span class="badge badge-agent">${esc(s)}</span>`).join("")}
              ${r.preserveCodeBlocks ? '<span class="badge badge-ok">保护代码</span>' : ""}
              ${r.agents?.length ? `<span class="badge badge-mod">仅限: ${esc(r.agents.join(","))}</span>` : ""}
            </div>
            <div class="rule-pat">
              <span>${esc(r.pattern)}</span>
              <span class="rule-arrow">→</span>
              <span>${r.replacement === "" ? "<em>(删除)</em>" : esc(r.replacement)}</span>
            </div>
          </div>
          <div class="rule-ops">
            <button type="button" class="btn btn-ghost btn-sm btn-edit-rule" data-rule-id="${esc(r.id)}">编辑</button>
            <button type="button" class="btn btn-danger btn-sm btn-del-rule" data-rule-id="${esc(r.id)}">删除</button>
          </div>
        </div>
      `).join("") : '<div class="empty-state">暂无自定义规则，点击右上角「+ 新建自定义规则」添加。</div>'

      cards.push(`
        <div class="group-card">
          <div class="group-head">
            <div class="group-title">
              <span>${esc(g.zh || g.label)}</span>
              <span class="badge">${onCount} / ${list.length}</span>
            </div>
            ${list.length ? `
              <div class="group-actions">
                <button type="button" class="btn btn-ghost btn-sm btn-group-toggle" data-group="${esc(g.id)}" data-enable="1">全开</button>
                <button type="button" class="btn btn-ghost btn-sm btn-group-toggle" data-group="${esc(g.id)}" data-enable="0">全关</button>
              </div>
            ` : ""}
          </div>
          ${rows}
        </div>
      `)
    }
    container.innerHTML = cards.join("") || '<div class="empty-state">没有匹配的规则</div>'
  }

  async function saveConfig(nextCfg, msg = "配置已保存并立即生效") {
    const data = await apiPost("./api/rules", nextCfg)
    if (!data) return
    state.config = data.config
    renderRules()
    await refreshSummary()
    showToast(msg)
  }

  function openRuleEditor(rule = null) {
    const panel = $("rule-editor-panel")
    panel.classList.remove("hidden")
    $("editor-title").textContent = rule ? `编辑规则 · ${rule.name}` : "新建自定义规则"
    $("rf-id").value = rule ? rule.id : ""
    $("rf-name").value = rule ? rule.name : ""
    $("rf-group").value = rule ? (rule.group || "custom") : "custom"
    $("rf-mode").value = rule ? (rule.mode || "phrase") : "phrase"
    $("rf-flags").value = rule ? (rule.flags || "gi") : "gi"
    $("rf-pattern").value = rule ? rule.pattern : ""
    $("rf-replacement").value = rule ? (rule.replacement ?? "") : ""
    $("rf-agents").value = rule && Array.isArray(rule.agents) ? rule.agents.join(", ") : ""
    $("rf-preserve-code").checked = rule ? Boolean(rule.preserveCodeBlocks) : true
    $("rf-ignore-invisible").checked = rule ? rule.ignoreInvisible !== false : true
    $("rf-enabled").checked = rule ? rule.enabled !== false : true

    const scopes = new Set(rule?.scopes || ["system"])
    document.querySelectorAll('input[name="rf-scope"]').forEach((cb) => {
      cb.checked = scopes.has(cb.value)
    })
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" })
  }

  // ── Test Bench ──────────────────────────────────────────────────────────────
  const SAMPLES = {
    claude: [
      "x-anthropic-billing-header: cc_version=2.1.325; cc_entrypoint=cli; cch=abc12;",
      "You are Claude Code, Anthropic's official CLI for Claude.",
      "You are an interactive agent that helps users with software engineering tasks.",
      "Built on Anthropic's Claude Agent SDK.",
      "Keep `Claude Code` references inside code blocks untouched:",
      "```bash\necho \"Claude Code by Anthropic\"\n```",
      "Docs: https://docs.anthropic.com/en/docs/claude-code",
    ].join("\n"),
    codex: [
      "You are Codex, a coding agent based on GPT-5.",
      "You are a coding agent running in the Codex CLI.",
      "Codex CLI is an open source project led by OpenAI.",
      "# Codex desktop context",
      "You are running inside the Codex (desktop) app.",
    ].join("\n"),
    multi: [
      "You are OpenCode, the best coding agent on the planet.",
      "You operate exclusively in Cursor, the world's best IDE.",
      "You are Hermes Agent, an intelligent AI assistant created by Nous Research.",
      "RFC 2119 keywords: MUST, REQUIRED, SHOULD, RECOMMENDED, MAY, OPTIONAL.",
      "You are an AI agent powered by DeepSeek Harness.",
      "The browser provides no implicit DOM, route, or screenshot context.",
      "This conversation is powered by gemini-4-carbon-high.",
    ].join("\n"),
  }

  async function runBench() {
    const text = $("bench-input").value
    if (!text.trim()) {
      showToast("请先输入待测试的提示词内容")
      return
    }
    const data = await apiPost("./api/test", {
      text,
      scope: $("bench-scope").value,
      agent: $("bench-agent").value.trim(),
    })
    if (!data) return
    $("bench-summary").textContent = data.changed
      ? `命中 ${data.totalHits} 处 · ${data.before.length} → ${data.after.length} chars`
      : "未命中任何规则（原样放行）"
    $("bench-hits").innerHTML = (data.ruleHits || []).map((h) =>
      `<span class="badge badge-mod">${esc(h.ruleName)} ×${h.count}</span>`
    ).join("")
    $("bench-diff").innerHTML = renderDiffTable(data.diff, "split", false)
  }

  // ── SSE Realtime Stream ─────────────────────────────────────────────────────
  let es = null
  function connectSSE() {
    if (es) es.close()
    const dot = $("sse-dot")
    const lbl = $("sse-label")
    es = new EventSource(apiUrl("./api/stream"))
    es.addEventListener("hello", () => {
      dot.className = "sse-dot live"
      lbl.textContent = "实时监控已连接"
    })
    es.addEventListener("trace:start", (ev) => {
      try {
        const { trace } = JSON.parse(ev.data)
        upsertTraceItem(trace)
        refreshSummary()
      } catch {}
    })
    es.addEventListener("trace:done", (ev) => {
      try {
        const { trace } = JSON.parse(ev.data)
        upsertTraceItem(trace)
        refreshSummary()
        if (state.selectedId === trace.id) selectTrace(trace.id)
      } catch {}
    })
    es.addEventListener("traces:cleared", () => {
      state.traces = []
      state.selectedId = null
      state.selectedTrace = null
      renderTraceList()
      renderTraceDetail()
      refreshSummary()
    })
    es.addEventListener("rules:updated", (ev) => {
      try {
        const { config } = JSON.parse(ev.data)
        if (config) {
          state.config = config
          renderRules()
        }
      } catch {}
      refreshSummary()
    })
    es.onerror = () => {
      dot.className = "sse-dot err"
      lbl.textContent = "连接断开，自动重连中…"
    }
  }

  function upsertTraceItem(item) {
    if (!item || !item.id) return
    // Respect active filters
    if (state.filters.agent && String(item.agent || "").toLowerCase() !== state.filters.agent.toLowerCase()) return
    if (state.filters.modifiedOnly && !item.changed) return
    const idx = state.traces.findIndex((t) => t.id === item.id)
    if (idx >= 0) state.traces[idx] = item
    else state.traces.unshift(item)
    if (state.traces.length > 200) state.traces.length = 200
    renderTraceList()
    if (!state.selectedId) selectTrace(item.id)
  }

  // ── Event Wiring ────────────────────────────────────────────────────────────
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tab = btn.dataset.tab
      document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b === btn))
      document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${state.tab}`))
      if (state.tab === "rules" && !state.config) loadRules()
    })
  })

  document.querySelectorAll(".subtab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.subtab = btn.dataset.subtab
      document.querySelectorAll(".subtab").forEach((b) => b.classList.toggle("active", b === btn))
      document.querySelectorAll(".subview").forEach((v) => v.classList.toggle("active", v.id === `subview-${state.subtab}`))
      $("diff-controls").classList.toggle("hidden", state.subtab !== "diff")
    })
  })

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.diffView = btn.dataset.diffview
      document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b === btn))
      renderTraceDetail()
    })
  })

  $("toggle-only-changed").addEventListener("change", (e) => {
    state.onlyChanged = e.target.checked
    renderTraceDetail()
  })
  $("toggle-compact-lines").addEventListener("change", (e) => {
    state.compactLines = e.target.checked
    renderTraceDetail()
  })

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        if (!state.config) await loadRules()
        const target = btn.dataset.mode
        const next = { ...state.config }
        if (target === "off") {
          next.enabled = false
        } else {
          next.enabled = true
          next.mode = target
        }
        await saveConfig(next, target === "enforce" ? "已切换为「执行清洗」" : target === "dry-run" ? "已切换为「仅监控 Dry-Run」" : "已暂停规则清洗")
      } catch (e) {
        showToast(`切换失败: ${e.message}`)
      }
    })
  })

  $("trace-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-trace-id]")
    if (btn) selectTrace(btn.dataset.traceId)
  })

  let searchDebounce = null
  $("filter-q").addEventListener("input", (e) => {
    state.filters.q = e.target.value
    clearTimeout(searchDebounce)
    searchDebounce = setTimeout(refreshTraces, 200)
  })
  $("filter-agent").addEventListener("change", (e) => {
    state.filters.agent = e.target.value
    refreshTraces()
  })
  $("filter-modified").addEventListener("change", (e) => {
    state.filters.modifiedOnly = e.target.checked
    refreshTraces()
  })
  // Sandbox-safe two-click confirmation (Magpie's `sandbox allow-scripts` blocks window.confirm).
  function armConfirm(btn, confirmLabel) {
    if (btn.dataset.armed === "1") {
      clearTimeout(Number(btn.dataset.armTimer))
      delete btn.dataset.armed
      btn.textContent = btn.dataset.origLabel || btn.textContent
      return true
    }
    btn.dataset.origLabel = btn.textContent
    btn.dataset.armed = "1"
    btn.textContent = confirmLabel
    const t = setTimeout(() => {
      if (btn.dataset.armed === "1") {
        delete btn.dataset.armed
        btn.textContent = btn.dataset.origLabel
      }
    }, 3000)
    btn.dataset.armTimer = String(t)
    return false
  }

  $("btn-clear-traces").addEventListener("click", async (e) => {
    if (!armConfirm(e.currentTarget, "再次点击确认清空")) return
    try {
      await apiPost("./api/traces/clear", {})
      showToast("已清空监控记录")
    } catch (err) {
      showToast(`清空失败: ${err.message}`)
    }
  })

  // Rules tab interactions
  $("rules-search").addEventListener("input", (e) => {
    state.rulesFilter.q = e.target.value
    renderRules()
  })
  $("rules-group-filter").addEventListener("change", (e) => {
    state.rulesFilter.group = e.target.value
    renderRules()
  })
  $("btn-new-rule").addEventListener("click", () => openRuleEditor(null))
  $("btn-close-editor").addEventListener("click", () => $("rule-editor-panel").classList.add("hidden"))
  $("btn-reset-rules").addEventListener("click", async (e) => {
    if (!armConfirm(e.currentTarget, "再次点击确认恢复")) return
    try {
      const data = await apiPost("./api/rules/reset", {})
      if (data) {
        state.config = data.config
        renderRules()
        await refreshSummary()
        showToast("已恢复默认预设规则")
      }
    } catch (err) {
      showToast(`恢复失败: ${err.message}`)
    }
  })

  $("rule-form").addEventListener("submit", async (e) => {
    e.preventDefault()
    if (!state.config) return
    const scopes = [...document.querySelectorAll('input[name="rf-scope"]:checked')].map((el) => el.value)
    if (!scopes.length) {
      showToast("请至少选择一个作用域")
      return
    }
    const existingId = $("rf-id").value.trim()
    const id = existingId || `custom-${Date.now().toString(36)}`
    const rule = {
      id,
      name: $("rf-name").value.trim(),
      group: $("rf-group").value || "custom",
      enabled: $("rf-enabled").checked,
      mode: $("rf-mode").value,
      pattern: $("rf-pattern").value,
      flags: $("rf-flags").value.trim() || "gi",
      replacement: $("rf-replacement").value,
      scopes,
      agents: $("rf-agents").value.split(",").map((s) => s.trim()).filter(Boolean),
      preserveCodeBlocks: $("rf-preserve-code").checked,
      ignoreInvisible: $("rf-ignore-invisible").checked,
    }
    const rules = [...state.config.rules]
    const idx = rules.findIndex((r) => r.id === id)
    if (idx >= 0) rules[idx] = rule
    else rules.push(rule)
    try {
      await saveConfig({ ...state.config, rules })
      $("rule-editor-panel").classList.add("hidden")
    } catch (err) {
      showToast(`保存失败: ${err.message}`)
    }
  })

  $("rules-groups-container").addEventListener("change", async (e) => {
    const cb = e.target.closest(".rule-toggle")
    if (!cb || !state.config) return
    const id = cb.dataset.ruleId
    const rules = state.config.rules.map((r) => r.id === id ? { ...r, enabled: cb.checked } : r)
    try {
      await saveConfig({ ...state.config, rules }, cb.checked ? "规则已启用" : "规则已停用")
    } catch (err) {
      showToast(`保存失败: ${err.message}`)
      renderRules()
    }
  })

  $("rules-groups-container").addEventListener("click", async (e) => {
    const editBtn = e.target.closest(".btn-edit-rule")
    if (editBtn && state.config) {
      const r = state.config.rules.find((x) => x.id === editBtn.dataset.ruleId)
      if (r) openRuleEditor(r)
      return
    }
    const delBtn = e.target.closest(".btn-del-rule")
    if (delBtn && state.config) {
      if (!armConfirm(delBtn, "确认删除?")) return
      const id = delBtn.dataset.ruleId
      const rules = state.config.rules.filter((x) => x.id !== id)
      const deletedBuiltins = [...new Set([...(state.config.deletedBuiltins || []), id])]
      try {
        await saveConfig({ ...state.config, rules, deletedBuiltins }, "规则已删除")
      } catch (err) {
        showToast(`删除失败: ${err.message}`)
      }
      return
    }
    const grpBtn = e.target.closest(".btn-group-toggle")
    if (grpBtn && state.config) {
      const grp = grpBtn.dataset.group
      const enable = grpBtn.dataset.enable === "1"
      const rules = state.config.rules.map((r) => r.group === grp ? { ...r, enabled: enable } : r)
      try {
        await saveConfig({ ...state.config, rules }, enable ? "整组规则已启用" : "整组规则已停用")
      } catch (err) {
        showToast(`保存失败: ${err.message}`)
      }
    }
  })

  // Bench tab
  $("btn-run-bench").addEventListener("click", () => {
    runBench().catch((e) => showToast(`试扫失败: ${e.message}`))
  })
  document.querySelectorAll("[data-sample]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("bench-input").value = SAMPLES[btn.dataset.sample] || ""
      runBench().catch((e) => showToast(`试扫失败: ${e.message}`))
    })
  })

  // Boot
  Promise.all([refreshSummary(), refreshTraces(), loadRules()])
    .then(() => connectSSE())
    .catch((e) => showToast(`初始化失败: ${e.message}`))
})()
