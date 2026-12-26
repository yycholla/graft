import {expect, test} from "bun:test"
import {createServer, type ServerResponse} from "node:http"
import type {AddressInfo} from "node:net"
import {download, eachFont} from "./load"

const FILE = "0123456789".repeat(10)

/** Serves FILE through `answer`, which gets the number of the request, from 1. */
async function serving<T>(answer: (reply: ServerResponse, n: number) => void, use: (url: string, asked: () => number) => Promise<T>) {
  let n = 0
  const server = createServer((_, reply) => {
    reply.setHeader("Content-Length", FILE.length)
    answer(reply, ++n)
  })
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done))
  try { return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, () => n) }
  finally {
    server.closeAllConnections()
    server.close()
  }
}
const half = (reply: ServerResponse) => reply.write(FILE.slice(0, 50))
const cut = (reply: ServerResponse) => { reply.write(FILE.slice(0, 50), () => setTimeout(() => reply.destroy(), 20)) }
const text = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes)

test("a download that works is asked for once", () => serving(reply => reply.end(FILE), async (url, asked) => {
  expect(text(await download(url))).toBe(FILE)
  expect(asked()).toBe(1)
}))

test("a download that is cut or refused starts again, whole", () => serving((reply, n) => {
  if (n === 1) cut(reply)
  else if (n === 2) reply.writeHead(503, {"Content-Length": 0}).end()
  else reply.end(FILE)
}, async (url, asked) => {
  expect(text(await download(url, {pause: 1}))).toBe(FILE)
  expect(asked()).toBe(3)
}))

test("a download that is always cut fails after its last try", () => serving(cut, async (url, asked) => {
  await expect(download(url, {pause: 1})).rejects.toThrow()
  expect(asked()).toBe(3)
}))

test("a download that goes silent starts again, before or after its first byte", () => serving((reply, n) => {
  if (n === 2) half(reply)
  else if (n === 3) reply.end(FILE)
}, async (url, asked) => {
  expect(text(await download(url, {pause: 1, stall: 300}))).toBe(FILE)
  expect(asked()).toBe(3)
}))

test("a slow download that keeps moving is left alone", () => serving(async reply => {
  for (let i = 0; i < 10; i++) {
    reply.write(FILE.slice(i * 10, i * 10 + 10))
    await Bun.sleep(200)
  }
  reply.end()
}, async (url, asked) => {
  const start = performance.now()
  expect(text(await download(url, {stall: 1500}))).toBe(FILE)
  expect(performance.now() - start).toBeGreaterThan(1500)
  expect(asked()).toBe(1)
}))

test("each font that arrives is heard, whatever the others do", async () => {
  let heard = 0, arrive = () => {}
  const never = new Promise<FontFace>(() => {}), failed = Promise.reject(new Error("no font"))
  const late = new Promise<FontFace>(done => { arrive = () => done({} as FontFace) })
  eachFont([{loaded: never}, {loaded: failed}, {loaded: late}], () => { heard++ })
  await Bun.sleep(0)
  expect(heard).toBe(0)
  arrive()
  await Bun.sleep(0)
  expect(heard).toBe(1)
})
