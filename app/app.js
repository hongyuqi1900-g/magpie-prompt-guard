// Prompt Guard Web Console — Magpie-native UI, sandbox-safe (no inline handlers,
// no window.confirm), strictly relative URLs for Magpie pageservice reverse proxy.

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
    diffView: "split", // "split" | "unified" | "before" | "after"
    onlyChanged: false, // default false so users immediately see BOTH full original & sanitized prompts even when testing!
    compactLines: true,
    config: null,
    groups: [],
    allowlistClients: [],
    activeGroup: "all", // "all" or group id
    traces: [],
    selectedId: null,
    selectedTrace: null,
    summary: null,
    lastBenchAfter: "",
    filters: { q: "", agent: "", modifiedOnly: false },
    rulesSearch: "",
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
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2500)
  }

  async function copyText(str, okMsg = "已复制到剪贴板") {
    try {
      await navigator.clipboard.writeText(str)
      showToast(okMsg)
    } catch {
      const ta = document.createElement("textarea")
      ta.value = str
      ta.style.position = "fixed"
      ta.style.opacity = "0"
      document.body.appendChild(ta)
      ta.select()
      try { document.execCommand("copy"); showToast(okMsg) } catch { showToast("复制失败，请手动选中复制") }
      ta.remove()
    }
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
    return new Date(ts).toLocaleTimeString([], { hour12: false })
  }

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

  // ── Summary & Header ────────────────────────────────────────────────────────
  function renderSummary() {
    const s = state.summary
    if (!s) return
    $("kpi-total").textContent = fmtNum(s.totalRequests)
    $("kpi-inflight").textContent = `进行中 ${s.inFlight}`
    $("kpi-modified").textContent = fmtNum(s.modifiedRequests)
    const rate = s.totalRequests ? Math.round((s.modifiedRequests / s.totalRequests) * 100) : 0
    $("kpi-rate").textContent = `${rate}%`
    $("kpi-hits").textContent = fmtNum(s.totalHits)
    $("kpi-top-rule").textContent = s.topRules?.[0]
      ? `${s.topRules[0].ruleName} (×${s.topRules[0].count})`
      : "暂无命中"
    $("kpi-latency").textContent = `${fmtNum(s.avgLatencyMs)} ms`
    $("kpi-failed").textContent = `断开/失败 ${s.failed}`
    $("kpi-tokens").textContent = fmtNum(s.tokens?.totalTokens || 0)
    $("kpi-cache").textContent = `缓存 ${fmtNum(s.tokens?.cacheReadTokens || 0)}`
    const ver = s.pluginVersion ? `v${s.pluginVersion} · ` : ""
    $("rule-count-label").textContent = `${ver}已启用 ${s.activeRules} / ${s.totalRules} 条规则`

    const activeMode = !s.enabled ? "off" : s.mode
    document.querySelectorAll(".mode-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.mode === activeMode)
    })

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
      listEl.innerHTML = '<div class="empty-state">等待客户端请求进入 Magpie 网关…<br><span class="muted">即使尚未登录上游账号，请求也会先被此处拦截记录。</span></div>'
      return
    }
    listEl.innerHTML = state.traces.map((t) => {
      const sel = t.id === state.selectedId ? " selected" : ""
      let badge = '<span class="badge badge-ok">原样放行</span>'
      const isPure = t.routeAction === "ultra-pure"
      if (t.status === "in_flight") {
        badge = t.applied
          ? (isPure ? `<span class="badge badge-pure">超纯净 ×${t.totalHits} · 请求中</span>` : `<span class="badge badge-mod">改写 ×${t.totalHits} · 请求中</span>`)
          : '<span class="badge badge-dry">进行中…</span>'
      } else if (t.status === "error") {
        badge = t.applied
          ? (isPure ? `<span class="badge badge-pure">超纯净 ×${t.totalHits} · 上游断开</span>` : `<span class="badge badge-mod">已清洗 ×${t.totalHits} · 上游断开</span>`)
          : '<span class="badge badge-err">上游断开/失败</span>'
      } else if (t.applied) {
        badge = isPure
          ? `<span class="badge badge-pure">超纯净剥离 ×${t.totalHits}</span>`
          : `<span class="badge badge-mod">已清洗 ×${t.totalHits}</span>`
      } else if (t.changed) {
        badge = `<span class="badge badge-dry">模拟命中 ×${t.totalHits}</span>`
      }

      const latency = t.latencyMs != null ? `${t.latencyMs}ms` : ""
      const preview = t.queryPreview || t.outputPreview || "(系统提示词 / 无用户摘要)"
      return `
        <button type="button" class="trace-item${sel}" data-trace-id="${esc(t.id)}">
          <div class="trace-row-top">
            <span class="badge badge-agent">${esc(t.agent || "unknown")}</span>
            ${badge}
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
        if (r.kind === "gap") return `<tr class="row-gap"><td colspan="2">⋯ 折叠 ${r.skipped} 行未修改内容 ⋯</td></tr>`
        if (r.kind === "eq") return `<tr><td class="ln">${r.leftNo ?? ""}</td><td>${renderChunks(r.left)}</td></tr>`
        let html = ""
        if (r.left?.length) html += `<tr class="u-del"><td class="ln">-${r.leftNo ?? ""}</td><td>${renderChunks(r.left)}</td></tr>`
        if (r.right?.length) html += `<tr class="u-add"><td class="ln">+${r.rightNo ?? ""}</td><td>${renderChunks(r.right)}</td></tr>`
        return html
      }).join("")
      return `<table class="diff-table"><thead><tr><th style="width:52px">行号</th><th>统一对比（红删 / 绿增）</th></tr></thead><tbody>${body}</tbody></table>`
    }

    const body = rows.map((r) => {
      if (r.kind === "gap") return `<tr class="row-gap"><td colspan="4">⋯ 折叠 ${r.skipped} 行未修改内容 ⋯</td></tr>`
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
            <th>入站原文 (客户端发来)</th>
            <th style="width:42px">#</th>
            <th>处理后提示词 (发往上游)</th>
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

    const agentText = t.clientFamily && t.clientFamily !== t.agent
      ? `${t.agent || "unknown"} → ${t.clientFamily}`
      : (t.agent || "unknown")
    $("det-agent").textContent = agentText
    $("det-model").textContent = t.model || "-"
    $("det-proto").textContent = t.protocol || "-"

    const stEl = $("det-status")
    stEl.className = "badge " + (t.status === "error" ? "badge-err" : t.status === "in_flight" ? "badge-dry" : "badge-ok")
    stEl.textContent = t.status === "error" ? "上游断开/失败" : t.status === "in_flight" ? "进行中" : "上游已完成"

    const modeEl = $("det-mode")
    const isPure = t.routeAction === "ultra-pure"
    modeEl.className = "badge " + (t.applied ? (isPure ? "badge-pure" : "badge-mod") : "badge-dry")
    modeEl.textContent = t.applied
      ? (isPure ? `超纯净剥离 ×${t.totalHits}` : `规则清洗 ×${t.totalHits}`)
      : t.changed
        ? `Dry-Run (${isPure ? "超纯净" : "清洗"}) ×${t.totalHits}`
        : `未命中 (${t.mode})`

    const u = t.output?.usage
    const meta = [
      `时间: ${new Date(t.startedAt).toLocaleString()}`,
      t.latencyMs != null ? `耗时: ${t.latencyMs} ms` : "耗时: 进行中",
      u && u.totalTokens ? `Token: in ${fmtNum(u.inputTokens)} / out ${fmtNum(u.outputTokens)} / cache ${fmtNum(u.cacheReadTokens)}` : "",
      t.origin ? `来源: ${t.origin}` : "",
      t.cwd ? `目录: ${t.cwd}` : "",
      t.toolNames?.length ? `工具声明: ${t.toolNames.length} 个` : "",
      t.skippedReason ? `跳过原因: ${t.skippedReason}` : "",
    ].filter(Boolean)
    $("det-meta").innerHTML = meta.map((m) => `<span>${esc(m)}</span>`).join("")
    $("det-hits-pill").textContent = String(t.totalHits || 0)

    // Subview 1: Prompt Diff / Plain Before / Plain After
    const segs = t.segments || []
    const visibleSegs = state.onlyChanged ? segs.filter((s) => s.changed) : segs
    if (!visibleSegs.length) {
      $("subview-diff").innerHTML = state.onlyChanged && segs.length
        ? '<div class="empty-state">本条请求未触发改写规则。取消勾选右上角「只看改动段」即可查看全部入站原文。</div>'
        : '<div class="empty-state">本条请求没有文本内容。</div>'
    } else {
      $("subview-diff").innerHTML = visibleSegs.map((seg, idx) => {
        const badge = seg.changed
          ? `<span class="badge badge-mod">命中 ×${seg.hitCount}</span>`
          : '<span class="badge">未改动</span>'
        let bodyHtml = ""
        if (state.diffView === "before") {
          bodyHtml = `<pre class="plain-pre">${esc(seg.before)}</pre>`
        } else if (state.diffView === "after") {
          bodyHtml = `<pre class="plain-pre">${esc(seg.after)}</pre>`
        } else {
          bodyHtml = renderDiffTable(seg.diff, state.diffView, state.compactLines)
        }
        return `
          <div class="seg-card">
            <div class="seg-head">
              <div class="seg-head-left">
                <strong>${esc(seg.label)}</strong>
                <span class="badge">${esc(seg.scope)}</span>
                ${badge}
              </div>
              <div class="seg-head-right">
                <span>${seg.beforeChars} → ${seg.afterChars} chars</span>
                <button type="button" class="btn btn-ghost btn-xs btn-copy-seg" data-seg-idx="${idx}" data-which="before">复制原文</button>
                <button type="button" class="btn btn-ghost btn-xs btn-copy-seg" data-seg-idx="${idx}" data-which="after">复制处理后</button>
              </div>
            </div>
            ${bodyHtml}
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
      parts.push(`<div class="out-card"><div class="panel-head"><span class="badge badge-err">上游返回 / 断开原因</span></div><pre class="out-pre">${esc(out.error)}</pre></div>`)
    }
    if (out?.thinking) {
      parts.push(`<div class="out-card"><details><summary class="panel-head" style="cursor:pointer">思考过程 (Thinking · ${out.thinking.length} chars)</summary><pre class="out-pre">${esc(out.thinking)}</pre></details></div>`)
    }
    if (out?.text) {
      parts.push(`<div class="out-card"><div class="panel-head"><span>模型回复正文</span><span class="muted">${esc(out.stopReason || "")}</span></div><pre class="out-pre">${esc(out.text)}</pre></div>`)
    }
    if (out?.toolCalls?.length) {
      const tcHtml = out.toolCalls.map((tc) => `
        <div style="margin-bottom:8px">
          <div style="margin-bottom:4px"><span class="badge badge-agent">${esc(tc.name)}</span> <span class="muted mono">${esc(tc.id)}</span></div>
          <pre class="out-pre">${esc(tc.inputPreview)}</pre>
        </div>
      `).join("")
      parts.push(`<div class="out-card"><div class="panel-head">工具调用 (${out.toolCalls.length})</div>${tcHtml}</div>`)
    }
    if (!parts.length) {
      const hint = t.status === "error"
        ? "请求已在 Magpie 网关处断开（例如上游未登录或测试阻断），未产生模型输出。你可以在「提示词对照」中检查完整入站原文与处理后结果。"
        : t.status === "in_flight"
          ? "请求正在流式进行中，完成后会自动刷新…"
          : "无输出文本记录"
      parts.push(`<div class="out-card"><div class="empty-state">${hint}</div></div>`)
    }

    parts.push(`
      <div class="out-card">
        <div class="panel-head">请求元数据</div>
        <div class="kv-grid">
          <div class="kv-box"><div class="kv-k">Trace ID</div><div class="kv-v">${esc(t.id)}</div></div>
          <div class="kv-box"><div class="kv-k">Session</div><div class="kv-v">${esc(t.session || "-")}</div></div>
          <div class="kv-box"><div class="kv-k">Gateway Key</div><div class="kv-v">${esc(t.keyName || "-")}</div></div>
          <div class="kv-box"><div class="kv-k">Stream</div><div class="kv-v">${t.stream ? "true" : "false"}</div></div>
          <div class="kv-box"><div class="kv-k">Kind</div><div class="kv-v">${esc(t.kind || "main")}</div></div>
          <div class="kv-box"><div class="kv-k">Working Dir</div><div class="kv-v">${esc(t.cwd || "-")}</div></div>
        </div>
        ${t.toolNames?.length ? `<div style="margin-top:10px"><div class="kv-k" style="margin-bottom:6px">客户端声明的工具 (${t.toolNames.length})</div><div style="display:flex;flex-wrap:wrap;gap:5px">${t.toolNames.map((n) => `<span class="badge mono">${esc(n)}</span>`).join("")}</div></div>` : ""}
      </div>
    `)
    $("subview-output").innerHTML = parts.join("")
  }

  // ── Master-Detail Rules Studio ──────────────────────────────────────────────
  async function loadRules() {
    const data = await apiGet("./api/rules")
    if (!data) return
    state.config = data.config
    state.groups = data.groups || []
    state.allowlistClients = data.allowlistClients || []
    populateGroupFormSelect()
    renderAllowlistBox()
    renderRulesStudio()
  }

  function renderAllowlistBox() {
    if (!state.config) return
    const allowed = new Set(state.config.sanitizeAllowlist || [])
    const box = $("allowlist-checks")
    if (box) {
      box.innerHTML = (state.allowlistClients || []).map((c) => `
        <label class="check-label" title="${esc(c.zh || c.label)}">
          <input type="checkbox" class="allowlist-cb" data-client-id="${esc(c.id)}" ${allowed.has(c.id) ? "checked" : ""}>
          <span>${esc(c.label)}</span>
        </label>
      `).join("")
    }
    const xmlCb = $("toggle-strip-user-xml")
    if (xmlCb) xmlCb.checked = state.config.ultraPureStripUserXml !== false
  }

  function populateGroupFormSelect() {
    const formSel = $("rf-group")
    formSel.innerHTML = state.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.zh || g.label)}</option>`).join("")
    formSel.value = "custom"
  }

  function renderRulesStudio() {
    if (!state.config) return
    const allRules = state.config.rules || []
    const byGroup = new Map()
    for (const g of state.groups) byGroup.set(g.id, [])
    for (const r of allRules) {
      const gid = byGroup.has(r.group) ? r.group : "custom"
      byGroup.get(gid).push(r)
    }

    // Left sidebar navigation
    const totalOn = allRules.filter((r) => r.enabled).length
    const navItems = [
      `
        <button type="button" class="group-nav-item${state.activeGroup === "all" ? " active" : ""}" data-nav-group="all">
          <span class="group-nav-name">全部客户端规则</span>
          <span class="group-nav-count">${totalOn}/${allRules.length}</span>
        </button>
      `,
      ...state.groups.map((g) => {
        const list = byGroup.get(g.id) || []
        const on = list.filter((r) => r.enabled).length
        const active = state.activeGroup === g.id ? " active" : ""
        return `
          <button type="button" class="group-nav-item${active}" data-nav-group="${esc(g.id)}" title="${esc(g.zh || g.label)}">
            <span class="group-nav-name">${esc(g.zh || g.label)}</span>
            <span class="group-nav-count">${on}/${list.length}</span>
          </button>
        `
      }),
    ]
    $("group-nav-list").innerHTML = navItems.join("")

    // Right pane header + filtered rules
    const activeGroupObj = state.groups.find((g) => g.id === state.activeGroup)
    const groupRules = state.activeGroup === "all" ? allRules : (byGroup.get(state.activeGroup) || [])
    const groupOn = groupRules.filter((r) => r.enabled).length
    $("active-group-title").textContent = state.activeGroup === "all"
      ? "全部客户端规则"
      : (activeGroupObj?.zh || activeGroupObj?.label || state.activeGroup)
    $("active-group-badge").textContent = `已启用 ${groupOn} / ${groupRules.length}`

    const q = state.rulesSearch.trim().toLowerCase()
    const filtered = q
      ? groupRules.filter((r) => `${r.name} ${r.pattern} ${r.replacement} ${r.id} ${r.group}`.toLowerCase().includes(q))
      : groupRules

    const container = $("rules-list-container")
    if (!filtered.length) {
      container.innerHTML = `<div class="empty-state">${q ? "没有匹配当前搜索词的规则。" : "此分组暂无规则，点击右上角「+ 新建规则」添加。"}</div>`
      return
    }

    const groupLabelMap = new Map(state.groups.map((g) => [g.id, g.zh || g.label]))
    container.innerHTML = filtered.map((r) => `
      <div class="rule-card${r.enabled ? "" : " disabled"}" data-rule-id="${esc(r.id)}">
        <label class="switch" title="启用/停用规则">
          <input type="checkbox" class="rule-toggle" data-rule-id="${esc(r.id)}" ${r.enabled ? "checked" : ""}>
          <span class="slider"></span>
        </label>
        <div class="rule-body">
          <div class="rule-head-line">
            <span class="rule-name">${esc(r.name)}</span>
            ${state.activeGroup === "all" ? `<span class="badge">${esc(groupLabelMap.get(r.group) || r.group)}</span>` : ""}
            <span class="badge">${esc(r.mode)}</span>
            ${(r.scopes || []).map((s) => `<span class="badge badge-agent">${esc(s)}</span>`).join("")}
            ${r.preserveCodeBlocks ? '<span class="badge badge-ok">保护代码</span>' : ""}
            ${r.agents?.length ? `<span class="badge badge-mod">仅限: ${esc(r.agents.join(","))}</span>` : ""}
          </div>
          <div class="rule-transform">
            <div class="rule-from">${esc(r.pattern)}</div>
            <div class="rule-arrow">→</div>
            <div class="rule-to">${r.replacement === "" ? "<em>(整段删除)</em>" : esc(r.replacement)}</div>
          </div>
        </div>
        <div class="rule-ops">
          <button type="button" class="btn btn-ghost btn-xs btn-edit-rule" data-rule-id="${esc(r.id)}">编辑</button>
          <button type="button" class="btn btn-danger btn-xs btn-del-rule" data-rule-id="${esc(r.id)}">删除</button>
        </div>
      </div>
    `).join("")
  }

  async function saveConfig(nextCfg, msg = "配置已保存并立即生效") {
    const data = await apiPost("./api/rules", nextCfg)
    if (!data) return
    state.config = data.config
    if (data.allowlistClients) state.allowlistClients = data.allowlistClients
    renderAllowlistBox()
    renderRulesStudio()
    await refreshSummary()
    showToast(msg)
  }

  function openRuleModal(rule = null) {
    $("editor-title").textContent = rule ? `编辑规则 · ${rule.name}` : "新建自定义规则"
    $("rf-id").value = rule ? rule.id : ""
    $("rf-name").value = rule ? rule.name : ""
    $("rf-group").value = rule ? (rule.group || "custom") : (state.activeGroup !== "all" ? state.activeGroup : "custom")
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
    $("rule-modal-backdrop").classList.remove("hidden")
    $("rf-name").focus()
  }

  function closeRuleModal() {
    $("rule-modal-backdrop").classList.add("hidden")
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
    other: [
      "You are a third-party chat assistant with built-in memory injection.",
      "Custom profile and memory metadata instructions should be completely stripped in Smart / Ultra-Pure mode.",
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
    state.lastBenchAfter = data.after || ""
    $("btn-copy-bench").classList.toggle("hidden", !data.after)
    const routeTag = data.routeAction === "ultra-pure"
      ? `识别: ${data.clientFamily || "other"} → 超纯净剥离`
      : `识别: ${data.clientFamily || "auto"} → 规则清洗`
    $("bench-summary").textContent = data.changed
      ? `${routeTag} · 命中 ${data.totalHits} 处 · ${data.before.length} → ${data.after.length} chars`
      : `${routeTag} · 未命中（原样放行）`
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
      lbl.textContent = "实时已连接"
    })
    es.addEventListener("trace:start", (ev) => {
      try {
        const { trace } = JSON.parse(ev.data)
        upsertTraceItem(trace, true)
        refreshSummary()
      } catch {}
    })
    es.addEventListener("trace:done", (ev) => {
      try {
        const { trace } = JSON.parse(ev.data)
        upsertTraceItem(trace, false)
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
          renderAllowlistBox()
          renderRulesStudio()
        }
      } catch {}
      refreshSummary()
    })
    es.onerror = () => {
      dot.className = "sse-dot err"
      lbl.textContent = "重连中…"
    }
  }

  function upsertTraceItem(item, autoSelectIfEmpty) {
    if (!item || !item.id) return
    if (state.filters.agent && String(item.agent || "").toLowerCase() !== state.filters.agent.toLowerCase()) return
    if (state.filters.modifiedOnly && !item.changed) return
    const idx = state.traces.findIndex((t) => t.id === item.id)
    if (idx >= 0) state.traces[idx] = item
    else state.traces.unshift(item)
    if (state.traces.length > 200) state.traces.length = 200
    renderTraceList()
    if (autoSelectIfEmpty && !state.selectedId) selectTrace(item.id)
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

  $("btn-copy-ai").addEventListener("click", () => {
    const t = state.selectedTrace
    if (!t || !t.auditMarkdown) {
      showToast("当前没有可复制的请求记录")
      return
    }
    copyText(t.auditMarkdown, "已复制 AI 审计报告（Markdown 格式，可直接粘贴分析）")
  })

  $("btn-copy-json").addEventListener("click", () => {
    const t = state.selectedTrace
    if (!t) {
      showToast("当前没有可复制的请求记录")
      return
    }
    const { auditMarkdown, ...raw } = t
    copyText(JSON.stringify(raw, null, 2), "已复制完整请求 JSON")
  })

  $("subview-diff").addEventListener("click", (e) => {
    const btn = e.target.closest(".btn-copy-seg")
    if (!btn || !state.selectedTrace) return
    const segs = state.onlyChanged
      ? (state.selectedTrace.segments || []).filter((s) => s.changed)
      : (state.selectedTrace.segments || [])
    const seg = segs[Number(btn.dataset.segIdx)]
    if (!seg) return
    const which = btn.dataset.which
    copyText(which === "before" ? seg.before : seg.after, which === "before" ? "已复制入站原文" : "已复制处理后提示词")
  })

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        if (!state.config) await loadRules()
        const target = btn.dataset.mode
        const next = { ...state.config }
        if (target === "off") next.enabled = false
        else { next.enabled = true; next.mode = target }
        await saveConfig(
          next,
          target === "smart"
            ? "已切换为「智能分流」（4 大编程客户端清洗，其余超纯净）"
            : target === "enforce"
              ? "已切换为「全量清洗」"
              : target === "dry-run"
                ? "已切换为「仅监控 Dry-Run」"
                : "已暂停处理"
        )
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
  $("btn-clear-traces").addEventListener("click", async (e) => {
    if (!armConfirm(e.currentTarget, "确认清空?")) return
    try {
      await apiPost("./api/traces/clear", {})
      showToast("已清空监控记录")
    } catch (err) {
      showToast(`清空失败: ${err.message}`)
    }
  })

  // Allowlist toggles
  $("allowlist-checks").addEventListener("change", async () => {
    if (!state.config) return
    const nextList = [...document.querySelectorAll(".allowlist-cb:checked")].map((el) => el.dataset.clientId)
    try {
      await saveConfig({ ...state.config, sanitizeAllowlist: nextList }, "白名单已更新并立即生效")
    } catch (err) {
      showToast(`保存失败: ${err.message}`)
      renderAllowlistBox()
    }
  })
  $("toggle-strip-user-xml").addEventListener("change", async (e) => {
    if (!state.config) return
    try {
      await saveConfig({ ...state.config, ultraPureStripUserXml: e.target.checked }, e.target.checked ? "已开启用户轮次记忆 XML 剥离" : "已关闭用户轮次记忆 XML 剥离")
    } catch (err) {
      showToast(`保存失败: ${err.message}`)
      renderAllowlistBox()
    }
  })

  // Master-Detail Rules Studio interactions
  $("group-nav-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-nav-group]")
    if (!btn) return
    state.activeGroup = btn.dataset.navGroup
    renderRulesStudio()
  })
  $("rules-search").addEventListener("input", (e) => {
    state.rulesSearch = e.target.value
    renderRulesStudio()
  })
  $("btn-new-rule").addEventListener("click", () => openRuleModal(null))
  $("btn-close-editor").addEventListener("click", closeRuleModal)
  $("btn-cancel-editor").addEventListener("click", closeRuleModal)
  $("rule-modal-backdrop").addEventListener("click", (e) => {
    if (e.target === $("rule-modal-backdrop")) closeRuleModal()
  })
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeRuleModal()
  })

  $("btn-group-enable-all").addEventListener("click", async () => {
    if (!state.config) return
    const rules = state.config.rules.map((r) => (state.activeGroup === "all" || r.group === state.activeGroup) ? { ...r, enabled: true } : r)
    try { await saveConfig({ ...state.config, rules }, "已启用当前分组全部规则") } catch (err) { showToast(`保存失败: ${err.message}`) }
  })
  $("btn-group-disable-all").addEventListener("click", async () => {
    if (!state.config) return
    const rules = state.config.rules.map((r) => (state.activeGroup === "all" || r.group === state.activeGroup) ? { ...r, enabled: false } : r)
    try { await saveConfig({ ...state.config, rules }, "已停用当前分组全部规则") } catch (err) { showToast(`保存失败: ${err.message}`) }
  })

  $("btn-reset-rules").addEventListener("click", async (e) => {
    if (!armConfirm(e.currentTarget, "确认恢复?")) return
    try {
      const data = await apiPost("./api/rules/reset", {})
      if (data) {
        state.config = data.config
        if (data.allowlistClients) state.allowlistClients = data.allowlistClients
        renderAllowlistBox()
        renderRulesStudio()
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
      closeRuleModal()
    } catch (err) {
      showToast(`保存失败: ${err.message}`)
    }
  })

  $("rules-list-container").addEventListener("change", async (e) => {
    const cb = e.target.closest(".rule-toggle")
    if (!cb || !state.config) return
    const id = cb.dataset.ruleId
    const rules = state.config.rules.map((r) => r.id === id ? { ...r, enabled: cb.checked } : r)
    try {
      await saveConfig({ ...state.config, rules }, cb.checked ? "规则已启用" : "规则已停用")
    } catch (err) {
      showToast(`保存失败: ${err.message}`)
      renderRulesStudio()
    }
  })

  $("rules-list-container").addEventListener("click", async (e) => {
    const editBtn = e.target.closest(".btn-edit-rule")
    if (editBtn && state.config) {
      const r = state.config.rules.find((x) => x.id === editBtn.dataset.ruleId)
      if (r) openRuleModal(r)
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
    }
  })

  // Bench tab
  $("btn-run-bench").addEventListener("click", () => {
    runBench().catch((e) => showToast(`试扫失败: ${e.message}`))
  })
  $("btn-copy-bench").addEventListener("click", () => {
    if (state.lastBenchAfter) copyText(state.lastBenchAfter, "已复制试扫处理后结果")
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
