import { disableQuickUnlock, protectedCopy, protection } from "./deviceVault.ts"
export { deviceFormat, protectedCopy } from "./deviceVault.ts"

// null means empty. An unreadable store must never be treated as empty.
export const savedWalletsKey = "pledge-wallet.encrypted-collection.v1"
export function readSavedCopy(): string | null | undefined {
  if (location.protocol !== __EXTENSION_PROTOCOL__) return null
  try {
    return localStorage.getItem(savedWalletsKey)
  } catch {
    return undefined
  }
}

export function requireSameCopy(expected: ReturnType<typeof readSavedCopy>) {
  const current = readSavedCopy()
  if (current === undefined || expected === undefined)
    throw Error("Extension storage is unavailable. Try again or use a backup file.")
  if (expected !== current)
    throw Error("The saved copy changed. Reopen this screen to review the latest copy.")
}

export async function updateSavedCopy(
  expected: ReturnType<typeof readSavedCopy>,
  next: string | null,
  stillOpen: () => boolean,
) {
  if (
    next !== null &&
    protectedCopy(expected) &&
    (!protectedCopy(next) ||
      (protection(expected)?.method === "quick" &&
        protection(next)?.method !== "quick"))
  )
    throw Error("Use Update saved wallets to keep credential protection.")
  return writeSavedCopy(expected, next, stillOpen)
}

// The only protected-to-password transition derives the replacement here
// from the authenticated original. Callers cannot supply a replacement file.
export async function disableAndSaveQuick(
  file: string,
  currentPassword: string,
  nextPassword: string | undefined,
  signal: AbortSignal,
  stillOpen: () => boolean,
) {
  const next = await disableQuickUnlock(file, currentPassword, nextPassword, signal)
  return (
    (await writeSavedCopy(file, next, () => !signal.aborted && stillOpen())) && next
  )
}

// Serialize changes across wallet windows. Compare the original encrypted
// snapshot inside the lock, after any confirmation dialog or encryption.
async function writeSavedCopy(
  expected: ReturnType<typeof readSavedCopy>,
  next: string | null,
  stillOpen: () => boolean,
) {
  if (location.protocol !== __EXTENSION_PROTOCOL__ || !navigator.locks)
    throw Error("Extension storage is unavailable. Use a backup file.")
  return navigator.locks.request(savedWalletsKey, () => {
    if (!stillOpen()) return false
    requireSameCopy(expected)
    try {
      if (next === null) localStorage.removeItem(savedWalletsKey)
      else localStorage.setItem(savedWalletsKey, next)
    } catch {
      throw Error(
        "Could not update extension storage. Check available space and try again.",
      )
    }
    if (readSavedCopy() !== next)
      throw Error(
        "Could not verify the change in extension storage. Check the saved copy.",
      )
    return true
  })
}
