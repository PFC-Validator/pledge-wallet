import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  cp,
  glob,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import metadata from "../package.json" with { type: "json" }

const source = join(import.meta.dirname, "..")
const inputs = [
  "*.ts",
  "*.tsx",
  "*.mjs",
  "style.css",
  "UR-NOTICE.txt",
  "package.json",
  "tsconfig.json",
  "extension",
  "portfolio",
]

async function buildRelease() {
  // build.mjs writes relative to cwd and reads shared sources and LICENSE one level up.
  const root = await mkdtemp(join(tmpdir(), "pledge-release-"))
  try {
    const cwd = join(root, "pledge")
    await mkdir(cwd)
    await cp(join(source, "../LICENSE"), join(root, "LICENSE"))
    for (const dir of ["../src", "node_modules"]) {
      await symlink(join(source, dir), join(cwd, dir), "junction")
    }
    for await (const file of glob(inputs, { cwd: source })) {
      await cp(join(source, file), join(cwd, file), { recursive: true })
    }
    execFileSync(process.execPath, ["build.mjs"], { cwd, stdio: ["ignore", 2, 2] })

    execFileSync(process.execPath, ["build.mjs", "--firefox"], {
      cwd,
      stdio: ["ignore", 2, 2],
    })

    const dist = join(cwd, "dist")
    const files = (await readdir(join(dist, "extension"))).map(
      (name) => "extension/" + name,
    )
    for (const name of await readdir(join(dist, "firefox")))
      files.push("firefox/" + name)
    files.push("pledge-wallet.html", "portfolio.html")
    const sha256 = {}
    for (const file of files.sort()) {
      const bytes = await readFile(join(dist, file))
      assert.ok(bytes.length, "Empty release file: " + file)
      sha256[file] = createHash("sha256").update(bytes).digest("hex")
    }
    return sha256
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const sha256 = await buildRelease()
assert.deepEqual(await buildRelease(), sha256, "Release builds differ")
const evidence = {
  version: metadata.version,
  pledgeChainId: process.env.PLEDGE_CHAIN_ID || null,
  sha256,
}
console.log(JSON.stringify(evidence, null, 2))
