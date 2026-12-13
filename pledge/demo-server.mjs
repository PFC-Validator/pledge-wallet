import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"

export async function serveDemo(port = 0) {
  const files = new Map([
    ["/", ["text/html", await readFile("demo.html")]],
    ["/demo.js", ["text/javascript", await readFile("dist/rehearsal/demo.js")]],
    ["/wallet.css", ["text/css", await readFile("style.css")]],
  ])
  const server = createServer((req, res) => {
    const file = files.get(req.url)
    if (!file) return res.writeHead(404).end()
    res
      .writeHead(200, {
        "Content-Type": file[0] + "; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      })
      .end(file[1])
  })
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(port, "127.0.0.1", resolve),
  )
  return server
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await serveDemo(4174)
  console.log("Pledge Wallet demo is ready at http://127.0.0.1:4174/")
}
