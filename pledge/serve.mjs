import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
// Keep the networked dashboard on a separate origin from the offline wallet.
const dashboard = process.argv.includes("--portfolio")
const port = dashboard ? 4174 : 4173
const html = await readFile(
  dashboard ? "dist/portfolio.html" : "dist/pledge-wallet.html",
)
createServer((req, res) => {
  if (req.url !== "/") {
    res.writeHead(404).end()
    return
  }
  res
    .writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
    })
    .end(html)
}).listen(port, "127.0.0.1", () =>
  console.log(
    (dashboard ? "Portfolio" : "Pledge Wallet") +
      " is ready at http://127.0.0.1:" +
      port +
      "/",
  ),
)
