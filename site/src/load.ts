// Waiting for files on bad connections.

/** Downloads a file. Tries again when the connection drops, or when nothing arrives for `stall` ms. */
export async function download(url: string, {tries = 3, stall = 15_000, pause = 1000} = {}): Promise<ArrayBuffer> {
  for (let n = 1; ; n++) {
    try { return await attempt(url, stall) }
    catch (error) {
      if (n >= tries) throw error
      console.warn(`Download ${n} of ${tries} failed.`, error)
      await new Promise(done => setTimeout(done, pause * n))
    }
  }
}

/** A slow download may take as long as it needs, so only silence ends it. */
async function attempt(url: string, stall: number) {
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const heard = () => {
    clearTimeout(timer)
    timer = setTimeout(() => abort.abort(new Error(`Nothing arrived for ${stall} ms`)), stall)
  }
  try {
    heard()
    const reply = await fetch(url, {signal: abort.signal})
    if (!reply.ok) throw new Error(`The server answered ${reply.status}`)
    const reader = reply.body!.getReader(), chunks: Uint8Array<ArrayBuffer>[] = []
    for (;;) {
      heard()
      const {done, value} = await reader.read()
      if (done) return await new Blob(chunks).arrayBuffer()
      chunks.push(value)
    }
  } finally { clearTimeout(timer) }
}

/** Calls `then` as each font arrives. A font that stalls or fails holds up nothing. */
export function eachFont(fonts: Iterable<Pick<FontFace, "loaded">>, then: () => void) {
  for (const font of fonts) font.loaded.then(then, () => {})
}
