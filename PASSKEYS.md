# Unlocking saved wallets

Pledge creates a wallet from independent randomness or restores your existing recovery material. The unlock method protects the encrypted copy in this browser extension. A passkey alone cannot reconstruct the wallet, authorize a site or sign a transaction.

## Quick unlock for password-protected wallets

In Chromium, save a standard collection with **Wallet password**, then choose **Quick unlock** on Home. Enter the current wallet password and select **Enable quick unlock**. Follow the prompts to create and verify a platform passkey. Check that you can lock and reopen the same addresses with each button under **Unlock saved wallets**.

- **Unlock with passkey** uses your provider’s verification, which can include Windows Hello, Touch ID or a device PIN. The provider must return WebAuthn PRF. If setup fails or you cancel, keep using the original password. An unused passkey may remain with your provider.
- **Unlock with password** works independently, even if the device credential becomes unavailable. Anyone who can use either method can open every wallet in this copy. A provider may sync the passkey. Keep a strong, unique wallet password and a separate, tested backup.

**Update saved wallets** needs the wallet password and keeps both methods. To return to password only, choose **Quick unlock → Disable quick unlock** and enter the password. Changing the wallet password also turns quick unlock off. You can enroll again. These settings affect only the last saved collection. Unsaved edits remain in the current session. Older copies keep their previous protection and your provider manages deletion of unused credentials.

Quick unlock leaves seed generation and signing unchanged. It is unavailable for Easy Wallet, passkey-only and Password + YubiKey collections. Earlier extension versions cannot open a quick unlock copy. Disable it before downgrading.

## Easy Wallet

**For small amounts only. Think coffee or dinner. Keep a house deposit and other significant funds elsewhere.** This is a software wallet. A compromised device or extension update can expose unlocked keys. A synced passkey also depends on the provider’s account recovery security. Use disposable wallets while testing.

### Set up without writing down words

1. Open **Create Easy Wallet** in a Chromium extension profile with no saved collection. Use a separate profile to keep an existing collection intact. Choose a first account. Use a unique recovery file password. **We recommend at least 20 characters. The minimum is 12.** Choose **Generate and show passphrase** to generate ten random words on this device. Save the entire password including hyphens in a password manager or another secure place separate from the file. The preview hides after 30 seconds, on Escape or when the wallet loses focus. The ten words protect the file. Your 24 seed words control the wallet.
2. Download `pledge-easy-recovery-xxxxxxxx.json`. The last eight characters in the name identify the first account’s address. Treat the filename as a hint and compare the full address after recovery. Store a copy outside the browser and keep its password separately. The file is encrypted locally. Pledge does not upload it or reset passwords.
3. Select the same file and re-enter its password. Under **Unlock with**, choose the protection for this device. The wallet saves only after checking the file and verifying the new credential. A compatible credential must supply WebAuthn PRF and user verification.
4. Lock the wallet and test **Unlock saved wallets**. Add an optional backup from **Easy Wallet recovery**. Test it separately.

| Unlock with | What opens the device copy and reveals the seed | Add a spare |
| --- | --- | --- |
| Native passkey | The native passkey or any enrolled security key with its PIN or biometric verification | **Add a security key** after verifying the passkey. Repeat for up to two keys. |
| YubiKey | One enrolled FIDO2 key with PIN or biometric verification | **Add a backup key** for a second key. No Apple Passwords or platform passkey required. |
| Password + YubiKey | Your wallet password and one enrolled FIDO2 key with PIN or biometric verification | **Add a backup key**. The same wallet password is required with either key. |

For **Password + YubiKey**, choose a separate wallet password, at least 12 characters and preferably 20 or more. It must differ from the recovery file password. **Anyone with the recovery file and its password can recover the seed without any key or wallet password.** Keep them separate.

### Manage a YubiKey-first wallet

To add a backup, verify your current key, then wait for **Connect the backup key**. Unplug the verified key and insert a different one. Choose **Register backup key**. The two-minute verification window restarts at the swap. Cancellation leaves the saved copy unchanged.

If you lose a key, select **Replace the other key** or **Remove the other key**. Select and verify the key to keep. It becomes key 1. Replacement also registers a new key 2. The wallet password is required in password mode. These actions update only the last saved collection. Save any unsaved changes separately. Older copies retain their original protection.

If you lose all keys or forget the wallet password, restore from the independent recovery file in a fresh profile. You can choose a different unlock method during restore. Back up any independent wallets separately. Earlier builds cannot open the new hardware-only configurations.

### If Windows Hello reports that PRF is unavailable

When registering a native passkey, [Windows Hello can report PRF as disabled if the request has no input](https://github.com/bitwarden/clients/pull/21998). Starting with 0.9.15, Pledge sends a random input at registration and discards the result. Complete the second Windows Hello prompt. The wallet still requires a verified assertion with a separate PRF input before saving.

If registration failed in 0.9.14, keep your original recovery file and its password. After updating, choose **Restore Easy Wallet** with that file, select **Native passkey**, and verify that the full address matches. Lock and unlock to check it. If PRF remains unavailable, use the same file with a compatible YubiKey. A failed attempt may leave an unused passkey on the PC.

### If setup stops after Touch ID on Mac

Touch ID confirms your identity. Easy Wallet also needs WebAuthn PRF from the provider that stores the passkey. [Chrome’s local Mac profile](https://developers.google.com/identity/passkeys/supported-environments) can handle Touch ID without providing [the PRF output](https://www.corbado.com/blog/passkeys-prf-webauthn). A failed attempt can leave an unused credential. The extension does not save a wallet without a verified PRF result.

Keep your original recovery file. On **Check your recovery file**, change **Unlock with** to **YubiKey** or **Password + YubiKey**, then re-enter the file password. If you left setup, choose **Restore Easy Wallet** with the same file and password. Apple Passwords and Google Password Manager may also work for native passkeys if offered and may sync your credential. Compare the full address after restoring.

### Change credentials for a native passkey wallet

In **Easy Wallet recovery**, changes affect the last saved collection. Unsaved edits stay in the open session and disappear on lock unless you explicitly save them. Keep a separate recovery file. Old copies remain usable with their old credentials. If a seed or signing key was exposed, create a new wallet and move the funds.

- **I lost a security key.** Select **Remove security key 1** or **Remove security key 2**. Verify your native passkey and the remaining key. It becomes security key 1. If both keys are unavailable, choose **Remove both security keys** and verify the native passkey. Removing all keys leaves only native passkey access on this copy.
- **I lost the native passkey.** Unlock with an enrolled security key. Choose **Replace native passkey** and verify the security key you want to keep. Register and verify a new native passkey on an authenticator without the old credential. The selected security key remains enrolled as key 1. This retires the old native passkey and any other security key on this copy. Enroll an additional key again if needed.
- **I opened a separate collection export.** Back up any changes before locking. Unlock the saved extension copy to access Easy Wallet recovery. Ordinary exports have no recovery words.

### Recover or move wallets

- **I have my extension copy.** Choose **Easy Wallet recovery → Reveal seed phrase**. Check the displayed address. If another wallet is selected, recovery still shows the original Easy Wallet’s first account. Verify again with the selected credential and, in password mode, the wallet password. The 24 words hide after 30 seconds, on Escape or when the wallet loses focus. If you press Escape while the wallet is waiting to regain focus, the pending reveal is cancelled. Never enter the words on a website or share them with support. Anyone with the words controls all accounts from that seed.
- **I lost the device or all credentials.** Open **Restore Easy Wallet** in an empty profile. Select the recovery file, enter its password and choose any of the three unlock methods. The file restores the original seed and first account. Recreate additional derived accounts at their original paths. Independent wallets added later require separate backups.
- **I want to move without a working passkey.** Use **Restore Easy Wallet → Reveal from recovery file** and provide the file and password. This works even when the profile already has a saved collection. It leaves that collection unchanged.
- **I have a regular collection or single-account export.** These backups retain their original capabilities. They cannot reconstruct the 24 words. Keep the separate Easy Wallet file. A passkey alone, a forgotten file password or a deleted backup may leave you without a recovery path.

The words follow [BIP39](https://bips.dev/39/) with an empty BIP39 passphrase. Use the key type and full derivation path shown by Pledge and compare the resulting address before transferring funds. A wallet must support the specific algorithm to reproduce that address. Terra and Pledge ML-DSA-65 share the same path, so the key type matters. Other wallets generally cannot derive ML-DSA-65 accounts from BIP39 words. For that preset, expect to restore in Pledge.

| First account | Path |
| --- | --- |
| Terra · secp256k1 | `m/44'/330'/0'/0/0` |
| Cosmos Hub · secp256k1 | `m/44'/118'/0'/0/0` |
| Pledge · ML-DSA-65 | `m/44'/330'/0'/0/0` |

### Check Easy Wallet on Windows and macOS

Use a fresh Chromium profile and a disposable, unfunded Easy Wallet. Run these checks with Windows Hello, macOS Touch ID and an enrolled YubiKey using its PIN. Record only the OS, browser version, verification method and pass or fail. Keep screenshots, recovery files, words, PINs and passwords private.

1. Cancel the verification prompt. Confirm the words stay hidden.
2. Retry and complete verification. The wallet can wait up to two seconds for focus to return. If it takes longer, the wallet must require fresh verification. Words must appear only while the wallet is visible and focused.
3. Press Escape while waiting for focus or switch tabs during verification. Return to the wallet and check that no words appear. Verify again.
4. After a successful reveal, confirm that switching away clears the words immediately. Repeat and check that the words disappear within 30 seconds while the wallet stays focused.

## Choose a method for a standard wallet

The Firefox build offers password saves while credential support is unverified. In Chromium, select **Save in extension** or **Update saved wallets** on Home. The setting applies to the entire saved collection. Check which wallets are open before replacing a copy.

| Unlock method | What you need |
| --- | --- |
| Wallet password | A long, unique password. This remains the default for new saves. |
| Native passkey | A platform passkey with WebAuthn PRF and user verification. Confirm with your device PIN or biometrics. Your provider may sync this credential. There is no separate password fallback. |
| Password + YubiKey | The wallet password **and** one enrolled PRF-capable FIDO2 security key. Confirm with the key's PIN or biometric verification when prompted. Other compatible security keys can work. The wallet does not certify a brand or model. |

For a password-protected collection, enter the current password to migrate. The security key option keeps that password. The native option replaces password unlock for the new copy. The browser may prompt twice because the wallet tests a new credential before saving. If setup fails, the previous snapshot remains. A cancelled setup may leave an unused credential on the authenticator.

**Keep recovery words and any BIP39 passphrase or a tested encrypted backup offline.** Lock the wallet and verify each method before relying on it. Clearing browser data, replacing the extension, changing its ID or losing access to the authenticator may prevent unlock. A synced passkey does not sync the encrypted collection. Each downloaded backup opens with its own password alone. Use a distinct backup password. Older files and snapshots keep their previous protection.

## Change protection

Choose **Change wallet password** on Home for any saved copy that uses a wallet password. Enter the current password and confirm a unique new one. The minimum is 12 characters and we recommend 20 or more. This updates the last saved collection only. Unsaved edits stay in the current session. Files and older copies keep their existing passwords.

In Chromium you can also choose **Unlock method → Native passkey** here. Verify the current password and an enrolled key if required. For Easy Wallet use security key 1. Register and verify a passkey that supports WebAuthn PRF. This replaces password and security key access to the saved copy. Keep a separate backup, then lock and test the new unlock method. Firefox supports password changes only.

- For standard wallets, use **Update saved wallets → Save action** to switch between native passkey and password plus security key. To switch, verify the old method and enroll the new one. Switching to a security key starts with one key. Add a backup after saving.
- To change a security-key password, choose **Change wallet password**. Enter the current password and a new one. Connect one key at a time. Verify each enrolled key in turn. If a key is missing, replace it first. The old password still works with older snapshots and their original keys.
- Use **Update saved wallets** separately to replace the saved collection with the wallets you have open.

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

The extension prefers ES256 (P-256) and also accepts RS256 (RSA with SHA-256, 2048–4096 bits). Existing ES256 credentials retain their original format. Older builds cannot open a collection with an RS256 credential. Keep a tested independent backup before changing unlock methods.

At unlock the extension uses the enrolled key and algorithm to verify a fresh [WebAuthn assertion](https://www.w3.org/TR/webauthn-3/#sctn-verifying-assertion), including origin, relying party hash, challenge, type, identity, signature, presence and user verification. It requires a 32-byte [PRF result](https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/Developers_Guide_to_PRF.html). The security key mode requests cross-platform credentials and rejects backup-eligible or synced credentials. A native passkey may sync. Losing the platform provider account can therefore affect access.

Chromium scopes these credentials to the extension origin. This implementation requires that exact scope. Browser, OS, firmware and authenticator support vary. The feature has been exercised offline in Chrome for Testing with virtual platform and USB authenticators. Real YubiKeys, platform providers, Bitwarden and Firefox ceremonies still need validation. Use disposable wallets for testing. Run `npm run build && node test/passkeys-browser.mjs` from `pledge/` to exercise the virtual devices.

## Check cancellation in Chrome

Use a fresh browser profile, a disposable wallet with no funds and a test password. Follow the [unpacked extension instructions](README.md#chrome-extension) with the build you are testing. Keep the extension directory and profile unchanged during the test. Never share recovery words, PINs, passwords, wallet files or screenshots of secrets.

**One physical key on Windows**

1. Save a test wallet with **Password + YubiKey**. Lock it. Choose **Unlock saved wallets**, enter the wallet password and cancel the Windows security prompt. Check that the wallet stays locked. Immediately retry with the same key and confirm the original address.
2. Choose **Update saved wallets → Save action → Add a backup key**. Verify your existing key. At the prompt to connect another key, choose **Cancel**. Lock and verify that the original password and key still work. Repeat and cancel again if you have only one key.
3. Try a password change with this one key. After a successful change, confirm that the previous password fails and the new password opens the same wallet. Use the correct hardware PIN throughout. Stop if the device warns about remaining attempts.

**Two distinct physical keys**

Enroll both keys, connect one at a time and check each independently. Choose **Change wallet password**, verify key A and cancel before using key B. Immediately restart with key A. When prompted, unplug A, insert B and complete the change. Both keys should work with the new wallet password. Repeat in reverse order.

**Virtual test limits**

Chrome for Testing 153.0.8010.12 also returned `NotAllowedError` in a standalone WebAuthn test with no cancellation. Disabling simulated touches leaves a virtual device connected. Chromium's [virtual CTAP implementation](https://github.com/chromium/chromium/blob/main/device/fido/virtual_ctap2_device.cc) decrements the simulated verification counter before checking for a touch. The browser test verifies the retained key after replacement before testing cancellation. Pledge never retries an authenticator request automatically.

Report only the OS, Chrome version, key model and firmware, which step succeeded or failed, and any non-sensitive error text.
