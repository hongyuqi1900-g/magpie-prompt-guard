// OpenCode / Magpie plugin host entry.
// Starts the local HTTP + SSE control-plane server consumed by Magpie's
// proxied sidebar page (`page/index.html` -> `window.magpie.service`).
// Registers no provider.

import { serve } from "./service.mjs"

let started = null

function ensureStarted(options = {}) {
  if (!started) {
    const svc = serve(options)
    started = svc
    svc.ready.then((port) => {
      if (port) console.log(`[prompt-guard] console listening on http://127.0.0.1:${port}`)
      // null means the port never became ours: something else holds it, or
      // stop() ran first. serve() keeps retrying on its own for as long as it
      // lives, so the page comes back by itself once the port is free.
      else if (started === svc) console.error(`[prompt-guard] console is not listening on 127.0.0.1:${svc.port}`)
    })
  }
  return started
}

// Close the console server and hand the port back, so a host that is being
// deactivated/unloaded does not keep 3498 while the next host tries to bind it.
function stopStarted() {
  const svc = started
  started = null
  if (svc) return svc.stop()
  return Promise.resolve()
}

export default {
  id: "prompt-guard",
  server: async (_input, options) => {
    ensureStarted(options || {})
    return {}
  },
  // A host that unloads a plugin without exiting the process calls one of
  // these; Magpie's own host retires by exiting, which frees the port anyway.
  deactivate: stopStarted,
  dispose: stopStarted,
  stop: stopStarted,
}
