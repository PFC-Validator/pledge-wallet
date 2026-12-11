import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
const html = await readFile("dist/pledge-wallet.html")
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
}).listen(4173, "127.0.0.1", () =>
  console.log("Pledge Wallet is ready at http://127.0.0.1:4173/"),
)
