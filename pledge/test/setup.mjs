import assert from "node:assert/strict"

// Exercise a visibility change without depending on headless window management.
async function hideDocument(page) {
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true })
    try {
      document.dispatchEvent(new Event("visibilitychange"))
    } finally {
      delete document.hidden
    }
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

// Only used in disposable Playwright profiles. Keep the generated test words inside
// the test page, out of test logs, screenshots, locator selectors and downloaded files.
export async function sessionOnly(page) {
  await page.locator(".tx.setup").waitFor({ state: "hidden" })
  const skip = page.getByRole("button", { name: "Use this session only", exact: true })
  if (await skip.isVisible()) await skip.click()
}

export async function createTestWallet(page, legacy = false, checkRecovery = false) {
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  await click("Create test account")
  const path = page.getByLabel("Address path")
  if (await path.locator("option[value=hub]").isEnabled()) {
    await path.selectOption({ label: "Cosmos Hub · 118" })
    assert.equal(await page.getByLabel("Key type").inputValue(), "secp256k1")
    await path.selectOption("330")
    await page.getByLabel("Key type").selectOption("ml_dsa_65")
  }
  if (legacy) {
    await page.getByLabel("Key type").selectOption("secp256k1")
    await page.getByLabel("Address path").selectOption("118")
    await click("12 words")
  }
  if (process.env.SETUP_PREVIEW)
    await page.screenshot({ path: process.env.SETUP_PREVIEW, fullPage: true })
  await click("Generate and show seed phrase")
  const count = legacy ? 12 : 24
  await page.locator("ol.wordGrid").waitFor()
  assert.equal(await page.locator("ol.wordGrid li").count(), count)
  assert.ok(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll("ol.wordGrid li")).every(
        (el) => el.scrollWidth <= el.clientWidth,
      ),
    ),
  )
  // This handle lives in the test context only and is explicitly disposed after the quiz.
  const answers = await page.evaluateHandle(() =>
    Array.from(document.querySelectorAll("ol.wordGrid span"), (el) => el.textContent),
  )
  try {
    await click("Hide words")
    assert.equal(await page.locator("ol.wordGrid").count(), 0)
    await click("Show words")
    await hideDocument(page)
    await page.locator("ol.wordGrid").waitFor({ state: "detached" })
    await click("Show words")
    await click("I’ve written down the words")
    assert.equal(await page.locator("ol.wordGrid").count(), 0)
    await page.evaluate((words) => {
      for (const field of document.querySelectorAll("fieldset")) {
        const answer = words[Number(field.dataset.position) - 1]
        Array.from(field.querySelectorAll("button"))
          .find((button) => button.textContent === answer)
          .click()
      }
    }, answers)
    await page.evaluate(() => window.dispatchEvent(new Event("blur")))
    await page.getByRole("heading", { name: "Word check paused" }).waitFor()
    assert.equal(await page.locator(".setup .wordGrid").count(), 0)
    await click("Resume word check")
    assert.equal(await page.locator('fieldset button[aria-pressed="true"]').count(), 2)
    await click("Open wallet")
    await page.locator(".wallet .address").waitFor({ state: "attached" })
    await sessionOnly(page)
    if (checkRecovery) {
      const address = await page.locator(".wallet .address").textContent()
      await click("Lock wallet")
      await click("Recover from seed phrase")
      await page.getByLabel("Seed phrase", { exact: true }).evaluate((input, words) => {
        input.value = words.join(" ")
        input.dispatchEvent(new Event("input", { bubbles: true }))
      }, answers)
      await click("Find addresses")
      await page.locator(".candidate").filter({ hasText: address }).click()
      await page.locator(".wallet .address").waitFor({ state: "attached" })
      await sessionOnly(page)
      assert.equal(await page.locator(".wallet .address").textContent(), address)
    }
  } finally {
    await answers.dispose()
  }
}

export async function recoverTestWallet(
  page,
  connecting = false,
  protect = false,
  candidate = "secp256k1 · Terra legacy 118",
) {
  const click = (name) => page.getByRole("button", { name, exact: true }).click()
  await click("Recover from seed phrase")
  const phrase = page.getByLabel("Seed phrase", { exact: true })
  assert.equal(await phrase.getAttribute("type"), "password")
  await phrase.fill("too few words")
  await click("Show words")
  assert.equal(await phrase.getAttribute("type"), "password")
  assert.equal(await page.locator(".phrasePreview").textContent(), "too few words")
  await phrase.fill("too few words again")
  await page.locator(".phrasePreview").waitFor({ state: "detached" })
  await click("Show words")
  await hideDocument(page)
  await page.getByRole("button", { name: "Show words", exact: true }).waitFor()
  assert.equal(await page.locator(".phrasePreview").count(), 0)
  assert.equal(await phrase.getAttribute("type"), "password")
  await click("Find addresses")
  await page.getByText("Enter 12 or 24 words.").waitFor()
  assert.equal(await phrase.inputValue(), "")
  const { entropyToMnemonic } = await import("@scure/bip39")
  const { wordlist } = await import("@scure/bip39/wordlists/english.js")
  await phrase.fill(entropyToMnemonic(new Uint8Array(16), wordlist))
  if (protect) {
    const name = page.getByLabel("Wallet name (optional)")
    await name.fill("Test\u200b")
    await click("Find addresses")
    await page.getByText(/Use a wallet name of 1 to 36/).waitFor()
    assert.ok(await phrase.evaluate((el) => el.value.length > 0))
    await name.fill("")
  }
  await click("Find addresses")
  await page.getByText("Choose your address").waitFor()
  assert.equal(await page.locator(".candidate").count(), 5)
  const hub = page.locator(".candidate").filter({ hasText: "Cosmos Hub 118" })
  assert.match(await hub.locator("code").innerText(), /^cosmos1/)
  assert.equal(await hub.isDisabled(), connecting)
  assert.equal(await phrase.count(), 0)
  await page.locator(".candidate").filter({ hasText: candidate }).click()
  await page.locator(".wallet .address").waitFor({ state: "attached" })
  if (!protect) await sessionOnly(page)
}
