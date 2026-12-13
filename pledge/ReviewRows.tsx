import type { Account } from "./account.ts"

export function SignerRows({ signer }: { signer: Account }) {
  return (
    <>
      <div>
        <dt>Signer</dt>
        <dd>
          <code className="address">{signer.address}</code>
        </dd>
      </div>
      <div>
        <dt>Key type</dt>
        <dd>{signer.label}</dd>
      </div>
      <div>
        <dt>Derivation path</dt>
        <dd>
          {signer.path ? <code>{signer.path}</code> : "Imported key without a path"}
        </dd>
      </div>
    </>
  )
}

export function MemoRow({ memo }: { memo: string }) {
  return (
    <div>
      <dt>Memo</dt>
      <dd>
        {memo === "" ? (
          <em>Empty</em>
        ) : (
          <code className="memo">
            “<bdi>{memo}</bdi>”
          </code>
        )}
      </dd>
    </div>
  )
}
