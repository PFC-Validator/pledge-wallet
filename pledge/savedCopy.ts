export const deviceFormat = "pledge-wallet/device/v3"
export function protectedCopy(file: string | null | undefined) {
  if (file == null) return false
  try {
    return JSON.parse(file)?.format === deviceFormat
  } catch {
    return false
  }
}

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

// Serialize changes across wallet windows. Compare the original encrypted
// snapshot inside the lock, after any confirmation dialog or encryption.
export async function updateSavedCopy(
  expected: ReturnType<typeof readSavedCopy>,
  next: string | null,
  stillOpen: () => boolean,
) {
  if (location.protocol !== __EXTENSION_PROTOCOL__ || !navigator.locks)
    throw Error("Extension storage is unavailable. Use a backup file.")
  return navigator.locks.request(savedWalletsKey, () => {
    if (!stillOpen()) return false
    requireSameCopy(expected)
    if (next !== null && protectedCopy(expected) && !protectedCopy(next))
      throw Error("Use Update saved wallets to keep credential protection.")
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
