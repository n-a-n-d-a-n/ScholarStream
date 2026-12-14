import { useState } from 'react'
import { ellipseAddress } from '../utils/ellipseAddress'

interface Props {
  beneficiary: string
  appId: number
  hasStream: boolean
}

type ShareTarget = 'sponsor' | 'student'

function allowanceUrl(beneficiary: string, appId: number, target: ShareTarget): string {
  const url = new URL(window.location.origin + window.location.pathname)
  url.searchParams.set('beneficiary', beneficiary)
  url.searchParams.set('role', target)
  if (appId) url.searchParams.set('appId', String(appId))
  url.hash = 'dashboard'
  return url.toString()
}

export default function AllowanceShare({ beneficiary, appId, hasStream }: Props) {
  const [copied, setCopied] = useState<ShareTarget | 'address' | null>(null)

  const copy = async (target: ShareTarget | 'address') => {
    const value = target === 'address' ? beneficiary : allowanceUrl(beneficiary, appId, target)
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
    } else {
      const field = document.createElement('textarea')
      field.value = value
      field.style.position = 'fixed'
      field.style.opacity = '0'
      document.body.appendChild(field)
      field.select()
      document.execCommand('copy')
      field.remove()
    }
    setCopied(target)
    window.setTimeout(() => setCopied(null), 1800)
  }

  const share = async (target: ShareTarget) => {
    const url = allowanceUrl(beneficiary, appId, target)
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'ScholarStream TestNet allowance',
          text: target === 'sponsor' ? 'Open this student address in ScholarStream.' : 'Open your ScholarStream allowance dashboard.',
          url,
        })
        return
      } catch (error) {
        if ((error as DOMException).name === 'AbortError') return
      }
    }
    await copy(target)
  }

  return (
    <section className="share-panel" aria-labelledby="share-title">
      <div className="share-copy">
        <span className="eyebrow">Secure handoff</span>
        <h3 id="share-title">{hasStream ? 'Share this allowance, not a setup guide.' : 'Invite a sponsor in one tap.'}</h3>
        <p>{appId ? 'The link opens this exact TestNet allowance and verifies the on-chain contract before any transaction.' : 'The sponsor link pre-fills your wallet address. After funding, a verified allowance link can be shared back.'}</p>
      </div>
      <div className="share-details">
        <div className="share-address"><span>Beneficiary</span><strong>{ellipseAddress(beneficiary, 7)}</strong><button type="button" onClick={() => void copy('address')}>{copied === 'address' ? 'Copied' : 'Copy address'}</button></div>
        <div className="share-actions">
          <button type="button" aria-live="polite" onClick={() => void share('sponsor')}>{copied === 'sponsor' ? 'Sponsor link copied' : 'Share with sponsor'}</button>
          <button type="button" className="share-secondary" disabled={!hasStream || !appId} onClick={() => void share('student')}>{copied === 'student' ? 'Dashboard link copied' : 'Share student dashboard'}</button>
        </div>
      </div>
    </section>
  )
}
