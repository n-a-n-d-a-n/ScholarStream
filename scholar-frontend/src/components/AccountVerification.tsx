import { useEffect, useState } from 'react'
import { useWallet } from '@txnlab/use-wallet-react'
import { discoverAccountVerification, getAccountVerification, saveAccountVerification, validateAccountVerification } from '../services/accountVerification'
import type { AccountVerificationRecord } from '../services/accountVerification'
import { ellipseAddress } from '../utils/ellipseAddress'

interface Props {
  onConnect: () => void
  onVerify: () => Promise<string>
}

const explorer = (txId: string) => `https://testnet.explorer.perawallet.app/tx/${txId}`

export default function AccountVerification({ onConnect, onVerify }: Props) {
  const { activeAddress, wallets } = useWallet()
  const [record, setRecord] = useState<AccountVerificationRecord | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [checkingProof, setCheckingProof] = useState(false)
  const [proofUnavailable, setProofUnavailable] = useState(false)
  const [copied, setCopied] = useState(false)
  const activeWallet = wallets?.find((wallet) => wallet.isActive)

  useEffect(() => {
    const candidate = getAccountVerification(activeAddress)
    setRecord(null)
    setProofUnavailable(false)
    if (!activeAddress) return
    let cancelled = false
    setCheckingProof(true)
    const cachedProof = candidate
      ? validateAccountVerification(candidate).then((valid) => valid ? candidate : null)
      : Promise.resolve(null)
    void Promise.allSettled([cachedProof, discoverAccountVerification(activeAddress)])
      .then(([cachedResult, discoveryResult]) => {
        if (cancelled) return
        const cached = cachedResult.status === 'fulfilled' ? cachedResult.value : null
        const discovered = discoveryResult.status === 'fulfilled' ? discoveryResult.value : null
        const verified = discovered || cached
        setRecord(verified)
        if (verified) saveAccountVerification(verified.address, verified.txId)
        setProofUnavailable(cachedResult.status === 'rejected' && discoveryResult.status === 'rejected')
      })
      .finally(() => { if (!cancelled) setCheckingProof(false) })
    return () => { cancelled = true }
  }, [activeAddress])

  const verify = async () => {
    if (!activeAddress) return onConnect()
    setVerifying(true)
    try {
      const txId = await onVerify()
      setRecord(saveAccountVerification(activeAddress, txId))
      setProofUnavailable(false)
    } catch {
      // The parent transaction center presents the actionable wallet error.
    } finally {
      setVerifying(false)
    }
  }

  const copyAddress = async () => {
    if (!activeAddress) return
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(activeAddress)
    else {
      const field = document.createElement('textarea')
      field.value = activeAddress
      field.style.position = 'fixed'
      field.style.opacity = '0'
      document.body.appendChild(field)
      field.select()
      document.execCommand('copy')
      field.remove()
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  if (!activeAddress) return (
    <section className="account-login-card">
      <div className="account-lock" aria-hidden="true">S</div>
      <span className="eyebrow">Account access</span>
      <h2>Sign in with your wallet.</h2>
      <p>ScholarStream uses your Algorand wallet as the account. No password, seed phrase, or private key is ever entered into this site.</p>
      <button className="primary-button fit" type="button" onClick={onConnect}>Choose a wallet</button>
    </section>
  )

  return (
    <div className="account-grid">
      <section className="account-identity-card">
        <div className="account-card-heading"><div><span className="eyebrow">Wallet account · Signed in</span><h2>{ellipseAddress(activeAddress, 9)}</h2></div><span className={`verification-badge ${record ? 'verified' : ''}`}><i /> {checkingProof ? 'Checking TestNet proof' : record ? 'Ownership verified' : proofUnavailable ? 'Proof check unavailable' : 'Signed in, not verified'}</span></div>
        <div className="account-session"><i /><span><strong>Authenticated wallet session</strong><small>The connected address is the account identifier. Signing remains inside your wallet.</small></span></div>
        <div className="account-address"><span>{activeAddress}</span><button type="button" onClick={() => void copyAddress()}>{copied ? 'Copied' : 'Copy'}</button></div>
        <div className="account-facts">
          <div><span>Wallet provider</span><strong>{activeWallet?.metadata.name || 'Connected wallet'}</strong></div>
          <div><span>Network</span><strong>Algorand TestNet</strong></div>
          <div><span>Account verification</span><strong>{record ? 'On-chain proof found' : 'Optional proof pending'}</strong></div>
          <div><span>History storage</span><strong>Algorand blockchain</strong></div>
        </div>
        {record ? <div className="verification-proof"><div><span>On-chain ownership proof</span><strong>Verified {new Date(record.verifiedAt).toLocaleString()}</strong></div><a href={explorer(record.txId)} target="_blank" rel="noreferrer">View proof ↗</a></div> : null}
        <div className="account-actions"><button className="primary-button" type="button" disabled={verifying} onClick={() => void verify()}>{verifying ? 'Waiting for wallet…' : record ? 'Renew verification proof' : 'Verify wallet ownership'}</button><button className="secondary-button" type="button" onClick={onConnect}>Manage wallet</button></div>
        <small className="verification-cost">This sends 0 ALGO back to the same wallet with a unique verification note. The proof and account history can be rediscovered from TestNet on another device.</small>
      </section>

      <section className="security-card">
        <span className="eyebrow">Security check</span><h2>What this verifies.</h2>
        <div className="security-list">
          <div><i>1</i><p><strong>Wallet control</strong><span>Your connected wallet signs the proof transaction.</span></p></div>
          <div><i>2</i><p><strong>On-chain confirmation</strong><span>The proof can be independently checked on TestNet.</span></p></div>
          <div><i>3</i><p><strong>No custody</strong><span>ScholarStream never receives your private key or recovery phrase.</span></p></div>
        </div>
        <div className="security-note"><strong>Important</strong><p>Wallet verification proves control of this address. It does not verify a legal name, age, or government identity.</p></div>
      </section>
    </div>
  )
}
