import assert from "node:assert/strict"
import { test } from "node:test"
import { promptLimits } from "../promptLimits.ts"

const site = "https://one.example"

test("a pause starts at dismissal and denied retries cannot extend it", () => {
  let time = 0
  const limits = promptLimits(() => time)
  limits.start(site, true)
  time += 120_000
  limits.pause(site)
  limits.start("https://two.example", true)
  assert.throws(() => limits.start(site, true), /paused/)
  time += 29_999
  assert.throws(() => limits.start(site, true), /Try again in 1 second/)
  time++
  assert.throws(() => limits.start(site, false), /Interact/)
  limits.start(site, true)
})

test("only displayed reviews count toward the rolling per-site budget", () => {
  let time = 0
  const limits = promptLimits(() => time)
  for (let i = 0; i < 20; i++)
    assert.throws(() => limits.start(site, false), /Interact/)
  for (let i = 0; i < 12; i++) {
    limits.start(site, true)
    time += 1000
  }
  assert.throws(() => limits.start(site, true), /paused/)
  limits.start("https://two.example", true)
  time = 60_000
  limits.start(site, true)
  assert.throws(() => limits.start(site, true), /paused/)
})

test("capacity never evicts an active pause and old records are released", () => {
  let time = 0
  const limits = promptLimits(() => time)
  limits.start(site, true)
  limits.pause(site)
  for (let i = 1; i < 128; i++) limits.start("https://" + i + ".example", true)
  assert.throws(() => limits.start("https://new.example", true), /Too many sites/)
  assert.throws(() => limits.start(site, true), /paused/)
  time += 60_000
  limits.start("https://new.example", true)
})
