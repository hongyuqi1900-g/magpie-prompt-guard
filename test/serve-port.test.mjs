import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { serve } from "../service.mjs"
import plugin from "../index.mjs"

// A port nothing else is on right now (the listen is closed again at once).
async function freePort() {
  const s = createServer()
  await new Promise((r) => s.listen(0, "127.0.0.1", r))
  const { port } = s.address()
  await new Promise((r) => s.close(r))
  return port
}

// Stands in for the retiring plugin host: holds the port the next host wants.
async function hold(port, body = { ok: true, service: "something-else" }) {
  const s = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" })
    res.end(JSON.stringify(body))
  })
  await new Promise((r) => s.listen(port, "127.0.0.1", r))
  return () => new Promise((r) => s.close(r))
}

// Collects what the plugin writes to the log while a test runs.
function captureConsole() {
  const lines = []
  const log = console.log
  const error = console.error
  console.log = (...args) => lines.push(["log", args.join(" ")])
  console.error = (...args) => lines.push(["error", args.join(" ")])
  return {
    lines,
    text: () => lines.map(([, l]) => l).join("\n"),
    restore() {
      console.log = log
      console.error = error
    },
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

test("serve() keeps retrying past the old 30-try budget and takes the port back once it is free", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pg-port-"))
  const port = await freePort()
  const release = await hold(port, { ok: true, service: "prompt-guard", version: "0.5.1" })
  const seen = captureConsole()
  const svc = serve({ port, dataDir: dir, retryDelayMs: 20, slowRetryDelayMs: 40 })
  try {
    // The old code gave up here (30 x 2s = its whole budget): ready settled to
    // null, nothing ever listened again. Now the slow retries carry on.
    let settled = "pending"
    svc.ready.then((p) => { settled = p })
    await sleep(1200)
    assert.equal(settled, "pending", `ready must not give up while the port is held, got ${settled}`)
    assert.equal(svc.server.listening, false)

    await release()
    const bound = await svc.ready
    assert.equal(bound, port)
    const health = await fetch(`http://127.0.0.1:${port}/api/health`)
    assert.equal(health.status, 200)
    assert.equal((await health.json()).service, "prompt-guard")

    const log = seen.text()
    assert.doesNotMatch(log, /failed to listen/, "a busy port is not a fatal error")
    assert.match(log, /still held by another prompt-guard instance/)
    assert.equal((log.match(/still waiting for/g) || []).length, 1, "one slow-phase notice, not a stream")
  } finally {
    seen.restore()
    await svc.stop()
    await release()
    await rm(dir, { recursive: true, force: true })
  }
})

test("serve() names a foreign port holder instead of guessing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pg-port-"))
  const port = await freePort()
  const release = await hold(port, { ok: true, service: "someone-else" })
  const seen = captureConsole()
  const svc = serve({ port, dataDir: dir, retryDelayMs: 50, slowRetryDelayMs: 50 })
  try {
    await sleep(300)
    assert.match(seen.text(), /is held by another service \(someone-else\); retrying in the background/)
  } finally {
    seen.restore()
    await svc.stop()
    await release()
    await rm(dir, { recursive: true, force: true })
  }
})

test("serve().stop() gives the port back and stops retrying", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pg-port-"))
  const port = await freePort()
  try {
    // 1. bound instance: stop() must leave the port bindable again
    const svc = serve({ port, dataDir: dir })
    assert.equal(await svc.ready, port)
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200)
    await svc.stop()
    assert.equal(svc.server.listening, false)
    const again = createServer()
    await new Promise((resolve, reject) => {
      again.once("error", reject)
      again.listen(port, "127.0.0.1", resolve)
    })
    await new Promise((r) => again.close(r))

    // 2. instance that was still retrying: stop() ends the retries for good
    const release = await hold(port)
    const retrying = serve({ port, dataDir: dir, retryDelayMs: 20, slowRetryDelayMs: 20 })
    let settled = "pending"
    retrying.ready.then((p) => { settled = p })
    await sleep(200)
    assert.equal(settled, "pending")
    await retrying.stop()
    assert.equal(await retrying.ready, null)
    await release()
    await sleep(200)
    assert.equal(retrying.server.listening, false, "stopped instance must not grab the port later")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("index.mjs deactivate() closes the console server and a later server() binds again", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pg-port-"))
  const port = await freePort()
  try {
    await plugin.server({}, { port, dataDir: dir })
    for (let i = 0; i < 100; i++) {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null))?.ok) break
      await sleep(20)
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200)

    await plugin.deactivate()
    // the port is free again, so another host can bind it straight away
    const taken = createServer()
    await new Promise((resolve, reject) => {
      taken.once("error", reject)
      taken.listen(port, "127.0.0.1", resolve)
    })
    await new Promise((r) => taken.close(r))

    await plugin.server({}, { port, dataDir: dir })
    for (let i = 0; i < 100; i++) {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`).catch(() => null))?.ok) break
      await sleep(20)
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200)
    await plugin.stop()
  } finally {
    await plugin.stop()
    await rm(dir, { recursive: true, force: true })
  }
})
