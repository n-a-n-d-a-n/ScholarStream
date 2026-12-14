import { useState } from 'react'
import type { ChangeEvent } from 'react'
import type { TransactionSigner } from 'algosdk'
import {
  anchorProtocolProof,
  createProtocolProof,
  downloadProtocolProof,
  verifyProtocolProof,
} from '../services/protocolProof'
import type { ProtocolProof, ProtocolProofVerification } from '../services/protocolProof'
import { ellipseAddress } from '../utils/ellipseAddress'

interface Props {
  beneficiary?: string
  activeAddress?: string | null
  signer?: TransactionSigner
  onConnect: () => void
}

const algo = (microalgos: number) => `${(microalgos / 1_000_000).toFixed(3)} ALGO`
const explorer = (txId: string) => `https://testnet.explorer.perawallet.app/tx/${txId}`

const checkLabels: Record<keyof ProtocolProofVerification['checks'], string> = {
  documentIntegrity: 'Document digest',
  configuredNetwork: 'Genesis network',
  configuredApplication: 'Application identity',
  verifiedContract: 'Program bytecode',
  liveState: 'Box-state commitment',
  liveEscrow: 'Escrow balances',
  subjectIntegrity: 'Allowance box digest',
  subjectCurrent: 'Allowance box live match',
  anchor: 'Wallet anchor transaction',
}

export default function ProofLab({ beneficiary, activeAddress, signer, onConnect }: Props) {
  const [subject, setSubject] = useState(beneficiary || '')
  const [proof, setProof] = useState<ProtocolProof | null>(null)
  const [verification, setVerification] = useState<ProtocolProofVerification | null>(null)
  const [busy, setBusy] = useState<'create' | 'verify' | 'anchor' | ''>('')
  const [error, setError] = useState('')

  const create = async () => {
    setBusy('create')
    setError('')
    try {
      const next = await createProtocolProof(subject.trim() || undefined)
      setProof(next)
      setVerification(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create the live proof.')
    } finally {
      setBusy('')
    }
  }

  const verify = async (candidate: unknown = proof) => {
    if (!candidate) return
    setBusy('verify')
    setError('')
    try {
      const result = await verifyProtocolProof(candidate)
      setProof(result.proof)
      setVerification(result.verification)
    } catch (reason) {
      setVerification(null)
      setError(reason instanceof Error ? reason.message : 'Could not verify the proof.')
    } finally {
      setBusy('')
    }
  }

  const importProof = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const candidate = JSON.parse(await file.text()) as unknown
      await verify(candidate)
    } catch (reason) {
      setProof(null)
      setVerification(null)
      setError(reason instanceof Error ? reason.message : 'That file is not valid JSON.')
    }
  }

  const anchor = async () => {
    if (!proof) return
    if (!activeAddress || !signer) return onConnect()
    setBusy('anchor')
    setError('')
    try {
      const anchored = await anchorProtocolProof(proof, activeAddress, signer)
      setProof(anchored)
      setVerification(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not anchor this proof on TestNet.')
    } finally {
      setBusy('')
    }
  }

  const status = verification
    ? verification.proofValid
      ? verification.liveStateMatches ? 'Verified · state current' : 'Verified · state changed'
      : 'Verification failed'
    : proof ? proof.anchor ? 'Anchored · verify when indexed' : 'Live bundle created' : 'Ready to capture'

  return (
    <div className="proof-lab">
      <section className="proof-hero">
        <div><span className="eyebrow">Algorand proof lab</span><h2>Turn live protocol state into portable evidence.</h2><p>Capture the verified application bytecode, escrow solvency, box-state commitment, and an optional allowance box in one tamper-evident JSON bundle. Re-check it against TestNet from any browser.</p></div>
        <div className={`proof-status ${verification?.proofValid ? 'verified' : verification ? 'failed' : ''}`}><i /><span><small>Proof status</small><strong>{status}</strong></span></div>
      </section>

      {error ? <div className="protocol-error"><span>{error}</span><button type="button" onClick={() => setError('')}>Dismiss</button></div> : null}

      <section className="proof-builder">
        <div><span className="eyebrow">01 · Capture</span><h3>Create from live Algod state</h3><p>Leave the beneficiary blank for a protocol-wide proof, or include one active allowance box for a participant-specific verification bundle.</p></div>
        <div className="proof-builder-form"><label><span>Optional beneficiary</span><input value={subject} onChange={(event) => setSubject(event.target.value.trim())} placeholder="Algorand address" /></label><button type="button" className="primary-button" onClick={() => void create()} disabled={Boolean(busy)}>{busy === 'create' ? 'Reading TestNet…' : 'Create live proof'}</button></div>
      </section>

      <section className="proof-actions">
        <article><b>02</b><div><strong>Verify a bundle</strong><p>Import an existing ScholarStream proof and compare every commitment with the configured TestNet application.</p></div><label className="proof-file">Import JSON<input type="file" accept="application/json,.json" onChange={(event) => void importProof(event)} /></label></article>
        <article><b>03</b><div><strong>Anchor with a wallet</strong><p>Sign a zero-ALGO self-payment whose note permanently commits to this proof digest.</p></div><button type="button" onClick={() => void anchor()} disabled={!proof || Boolean(busy) || Boolean(proof?.anchor)}>{busy === 'anchor' ? 'Waiting for wallet…' : proof?.anchor ? 'Anchored on TestNet' : activeAddress ? 'Anchor proof' : 'Connect to anchor'}</button></article>
        <article><b>04</b><div><strong>Share the evidence</strong><p>Download the complete portable bundle. No private key, wallet seed, or off-chain account record is included.</p></div><button type="button" onClick={() => proof && downloadProtocolProof(proof)} disabled={!proof}>Download JSON</button></article>
      </section>

      {proof ? <>
        <section className="proof-commitment">
          <div><span className="eyebrow">Proof commitment</span><h3>SHA-256 document digest</h3><p>The digest covers the canonical proof payload. If any captured bytecode hash, balance, round, or box value changes inside the file, verification fails.</p></div>
          <code>{proof.proofSha256}</code>
          <button type="button" onClick={() => void verify()} disabled={Boolean(busy)}>{busy === 'verify' ? 'Checking TestNet…' : 'Verify against live chain'}</button>
        </section>

        <section className="proof-metrics">
          <article><span>Application</span><strong>#{proof.appId.toLocaleString()}</strong><small>{proof.contract.version === 'arc28-events' ? 'ARC-28 event build' : 'Legacy verified build'}</small></article>
          <article><span>Observed rounds</span><strong>{proof.observedRounds.start.toLocaleString()}–{proof.observedRounds.end.toLocaleString()}</strong><small>{new Date(proof.capturedAt).toLocaleString()}</small></article>
          <article><span>Outstanding liability</span><strong>{algo(proof.state.outstandingLiability)}</strong><small>{proof.state.streamCount} decoded allowance box{proof.state.streamCount === 1 ? '' : 'es'}</small></article>
          <article><span>Spendable escrow</span><strong>{algo(proof.escrow.spendable)}</strong><small>{proof.state.commitmentSha256.slice(0, 12)}… state root</small></article>
        </section>

        {verification ? <section className="proof-checks">
          <div><span className="eyebrow">Independent verification</span><h3>{verification.proofValid ? verification.liveStateMatches ? 'Every live check matches.' : 'The proof is intact; live state has moved.' : 'This bundle cannot be trusted.'}</h3><p>State changes are normal after withdrawals, top-ups, or new allowances. The separate document and wallet-anchor checks reveal whether the saved bundle itself remains intact.</p></div>
          <div>{Object.entries(verification.checks).map(([key, passed]) => <div className={passed ? 'passed' : 'failed'} key={key}><i>{passed ? '✓' : '!'}</i><span><strong>{checkLabels[key as keyof ProtocolProofVerification['checks']]}</strong><small>{passed ? 'Verified' : 'Mismatch'}</small></span></div>)}</div>
          <small>Checked at Algorand round {verification.checkedRound.toLocaleString()}</small>
        </section> : null}

        <section className="proof-details">
          <div><span>Application address</span><code>{proof.appAddress}</code></div>
          <div><span>Approval program SHA-256</span><code>{proof.contract.approvalSha256}</code></div>
          <div><span>Box-state SHA-256</span><code>{proof.state.commitmentSha256}</code></div>
          {proof.subject ? <div><span>Included allowance</span><code>{ellipseAddress(proof.subject.beneficiary, 10)} · {proof.subject.boxValueSha256}</code></div> : null}
          {proof.anchor ? <div><span>Wallet anchor</span><a href={explorer(proof.anchor.txId)} target="_blank" rel="noreferrer">{ellipseAddress(proof.anchor.signer, 8)} · transaction {proof.anchor.txId.slice(0, 12)}… ↗</a></div> : null}
        </section>
      </> : <section className="proof-empty"><span>SHA-256</span><strong>No proof bundle loaded</strong><p>Create one from the live application or import a previously downloaded bundle.</p></section>}

      <p className="proof-disclaimer">A live bundle is a cryptographic snapshot and consistency check, not a legal certificate. A wallet anchor proves that an Algorand address committed to the digest; it does not reveal or verify the owner’s legal identity.</p>
    </div>
  )
}
