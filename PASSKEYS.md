# Unlocking saved wallets

Pledge creates a wallet from independent randomness or restores your existing recovery material. The unlock method protects the encrypted copy in this browser extension. A passkey alone cannot reconstruct the wallet, authorize a site or sign a transaction.

## Choose a method

The Firefox build offers password saves while credential support is unverified. In Chromium, select **Save in extension** or **Update saved wallets** on Home. The setting applies to the entire saved collection. Check which wallets are open before replacing a copy.

| Unlock method | What you need |
| --- | --- |
| Wallet password | A long, unique password. This remains the default for new saves. |
| Native passkey | A platform passkey with WebAuthn PRF and user verification. Confirm with your device PIN or biometrics. Your provider may sync this credential. There is no separate password fallback. |
| Password + YubiKey | The wallet password **and** one enrolled PRF-capable FIDO2 security key. Confirm with the key's PIN or biometric verification when prompted. Other compatible security keys can work. The wallet does not certify a brand or model. |

For a password-protected collection, enter the current password to migrate. The security key option keeps that password. The native option replaces password unlock for the new copy. The browser may prompt twice because the wallet tests a new credential before saving. If setup fails, the previous snapshot remains. A cancelled setup may leave an unused credential on the authenticator.

**Keep recovery words and any BIP39 passphrase or a tested encrypted backup offline.** Lock the wallet and verify each method before relying on it. Clearing browser data, replacing the extension, changing its ID or losing access to the authenticator may prevent unlock. A synced passkey does not sync the encrypted collection. Each downloaded backup opens with its own password alone. Use a distinct backup password. Older files and snapshots keep their previous protection.

## Change protection

Choose **Update saved wallets → Save action**. Check the open wallets first. Like other updates, this replaces the saved collection with all open wallets.

- To switch between native passkey and password plus security key, verify the old method and enroll the new one. Switching to a security key starts with one key. Add a backup after saving.
- To change a security-key password, choose **Change wallet password**. Enter the current password and a new one. Verify each enrolled key in turn. If a key is missing, replace it first. The old password still works with older snapshots and their original keys.
- For a password-only copy, enter the current password and confirm the new password on **Update saved wallets**. Replacing an existing copy from **Save all wallets** requires its current password.

New credentials have a UTC creation date and a random six-character suffix. Match the suffix on the passkey unlock screen to your provider before cleaning up unused entries. Forgetting a copy only removes local data. Pledge cannot know whether a synced credential still protects another snapshot, so it does not request deletion from the provider.

**If the saved copy is damaged**, use **Wallets → Save all wallets** while still unlocked. Check the downloaded backup and verify that it covers every wallet you need before locking. If it does not, keep the session open until you have independent recovery material. To start over, lock and choose **Unlock saved wallets → Forget saved wallets**, then **Restore from file**. Forgetting destroys the browser copy. Damage does not authorize a password-only overwrite.

## Add or replace a backup key

1. Save with **Password + YubiKey**. Choose **Update saved wallets → Save action → Add a backup key**.
2. Enter the wallet password and verify the enrolled key. Remove it. Insert a different key and choose **Register backup key**. Each phase has a two-minute deadline. The second phase starts when the wallet asks you to swap keys.
3. Lock, select **Unlock saved wallets**, and test each key separately with the same password. Store the spare separately.
4. If one is lost, choose **Replace the other key**, connect only the key you want to keep, verify it, then register the replacement. The retained key becomes primary. The replacement becomes backup. The removed key cannot open the new copy, but its old copies remain usable with the corresponding password.

Both keys are alternatives. Keeping two only protects against losing one authenticator. If you lose both, verify your independent recovery material before removing the local copy. **Forget saved wallets** removes the local ciphertext and cannot recover funds or remove authenticator entries.

## Bitwarden

For a practical two-factor setup, generate a unique Pledge password in Bitwarden and keep the physical YubiKeys separate. Enter the password only on the wallet's own extension screen. Autofill into another extension is unverified. If copying, consider Bitwarden's [clipboard clearing setting](https://bitwarden.com/help/auto-fill-browser/). Keep the seed and independent recovery backup outside that login.

Bitwarden documents [unlocking Bitwarden with PRF](https://bitwarden.com/help/login-with-passkeys/) and [managing other services' passkeys](https://bitwarden.com/help/storing-passkeys/). Direct Bitwarden passkey use at Pledge's extension origin has not been verified. The native option requires a platform credential and a working PRF result. Pledge never submits the password or wallet to Bitwarden or a remote recovery service.

## Verification and limits

The extension requests ES256 credentials and verifies a fresh [WebAuthn assertion](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion), including origin, relying party hash, challenge, type, identity, signature, presence and user verification. It requires a 32-byte [PRF result](https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/Developers_Guide_to_PRF.html). The security key mode requests cross-platform credentials and rejects backup-eligible or synced credentials. A native passkey may sync. Losing the platform provider account can therefore affect access.

Chromium scopes these credentials to the extension origin. This implementation requires that exact scope. Browser, OS, firmware and authenticator support vary. The feature has been exercised offline in Chrome for Testing with virtual platform and USB authenticators. Real YubiKeys, platform providers, Bitwarden and Firefox ceremonies still need validation. Use disposable wallets for testing. Run `npm run build && node test/passkeys-browser.mjs` from `pledge/` to exercise the virtual devices.
