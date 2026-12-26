const el = id => document.getElementById(id)
const status = text => { el("status").textContent = text }
const format = value => JSON.stringify(value, null, 2)
let active, last, response = "", details = false

function input() {
  return { query: el("query").value, variables: el("vars").value, role: el("role").value }
}

async function request(action, values, signal) {
  const reply = await fetch("api", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...values }),
  })
  if (!reply.ok) throw new Error("Request failed. Check the document, variables and role.")
  return reply
}

function show(explain = false) {
  details = explain
  el("response").setAttribute("aria-pressed", !details)
  el("explain").setAttribute("aria-pressed", details)
  if (!details) el("result").textContent = response
}

async function events(reply, receive) {
  let buffer = ""
  for await (const chunk of reply.body.pipeThrough(new TextDecoderStream())) {
    buffer = (buffer + chunk).replaceAll("\r\n", "\n")
    let end
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const lines = buffer.slice(0, end).split("\n")
      buffer = buffer.slice(end + 2)
      const event = lines.find(line => line.startsWith("event:"))?.slice(6).trim()
      if (event === "complete") return
      const data = lines.filter(line => line.startsWith("data:")).map(line => line.slice(5)).join("\n")
      if (!data) continue
      if (event === "error") throw new Error(JSON.parse(data).message)
      receive(JSON.parse(data))
    }
  }
  throw new Error("Stream disconnected")
}

function running(controller) {
  active = controller
  el("play").disabled = !!controller
  el("stop").disabled = !controller
}

el("play").onclick = async () => {
  const values = input()
  const stream = /^(?:[\s,\uFEFF]|#[^\n\r]*)*subscription\b/.test(values.query)
  const controller = new AbortController()
  running(controller)
  const { signal } = controller
  const timeline = []
  response = ""
  last = undefined
  show()
  let count = 0
  try {
    JSON.parse(values.variables)
    status("Connecting…")
    if (!stream) {
      const report = await (await request("execute", values, signal)).json()
      if (signal.aborted) return
      response = format(report.response)
      last = { values, batches: report.batches, statements: report.statements }
      if (!details) show()
    } else {
      for (let attempt = 0; ; attempt++) {
        try {
          const reply = await request("subscribe", values, signal)
          if (signal.aborted) return
          status("Connected")
          await events(reply, data => {
            if (signal.aborted) return
            timeline.push(`#${++count}  ${new Date().toISOString()}\n${format(data)}`)
            if (timeline.length > 100) timeline.shift()
            response = timeline.join("\n\n")
            if (!details) {
              show()
              el("result").scrollTop = el("result").scrollHeight
            }
            status(`Live · ${count} events`)
          })
          break
        } catch (error) {
          if (signal.aborted || !el("retry").checked || attempt >= 3) throw error
          status(`Reconnecting · ${attempt + 1} of 3`)
          await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt))
          if (signal.aborted) return
        }
      }
    }
    if (!signal.aborted) status(stream ? `Complete · ${count} events` : "Complete")
  } catch (error) {
    if (!signal.aborted) status(error.message)
  } finally {
    if (active === controller) running()
  }
}

el("stop").onclick = () => {
  active?.abort()
  running()
  status("Cancelled")
}
el("response").onclick = () => show()
el("explain").onclick = async () => {
  show(true)
  const values = input()
  try {
    const plan = await (await request("explain", values)).json()
    if (!details || format(input()) !== format(values)) return
    if (last && format(values) === format(last.values)) {
      plan.batches = last.batches
      plan.sqlStatements = last.statements
    }
    el("result").textContent = format(plan)
  } catch (error) { status(error.message) }
}
el("schema").onclick = async () => {
  try {
    response = await (await request("schema")).json()
    show()
  } catch (error) { status(error.message) }
}
el("example").onclick = async () => {
  try {
    const op = await (await request("example")).json()
    el("query").value = op.query
    el("vars").value = format(op.variables)
  } catch (error) { status(error.message) }
}
el("live").onclick = () => {
  el("query").value = el("query").defaultValue
  el("vars").value = "{}"
}
