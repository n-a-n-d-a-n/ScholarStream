import { useState } from 'react'
import { useWallet, Wallet, WalletId } from '@txnlab/use-wallet-react'
import { ellipseAddress } from '../utils/ellipseAddress'

interface Props { openModal: boolean; closeModal: () => void }

export default function ConnectWallet({ openModal, closeModal }: Props) {
  const { wallets, activeAddress } = useWallet()
  const [error, setError] = useState('')
  if (!openModal) return null
  const isKmd = (wallet: Wallet) => wallet.id === WalletId.KMD
  const isMetaMask = (wallet: Wallet) => wallet.id === WalletId.CUSTOM

  const dismiss = () => {
    setError('')
    closeModal()
  }

  const disconnect = async () => {
    const wallet = wallets?.find((item) => item.isActive)
    if (wallet) await wallet.disconnect()
    dismiss()
  }

  const connect = async (wallet: Wallet) => {
    setError('')
    try {
      await wallet.connect()
      dismiss()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The wallet connection was not completed.')
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={dismiss}>
      <section className="wallet-modal" role="dialog" aria-modal="true" aria-labelledby="wallet-title" onMouseDown={(event) => event.stopPropagation()}>
        <button className="modal-close" aria-label="Close" onClick={dismiss}>×</button>
        <span className="eyebrow">Wallet connection</span><h2 id="wallet-title">{activeAddress ? 'Wallet connected' : 'Choose your wallet'}</h2>
        <p>{activeAddress ? ellipseAddress(activeAddress, 8) : 'Connect securely to use your on-chain allowance.'}</p>
        {error ? <p className="wallet-error" role="status">{error}</p> : null}
        {!activeAddress && <div className="wallet-options">{wallets?.map((wallet) => <button key={wallet.id} onClick={() => void connect(wallet)}>{!isKmd(wallet) && <img src={wallet.metadata.icon} alt="" />}<span>{isKmd(wallet) ? 'LocalNet wallet' : wallet.metadata.name}{isMetaMask(wallet) ? <small>Experimental Algorand Snap · TestNet signing</small> : null}</span><b>→</b></button>)}</div>}
        {!activeAddress && <p className="wallet-snap-note">MetaMask requires the Algorand Foundation Snap. It creates a separate Algorand account; your Ethereum address cannot sign Algorand transactions. Use Pera or Defly for allowance contract actions.</p>}
        {activeAddress && <button className="danger-button" onClick={disconnect}>Disconnect wallet</button>}
      </section>
    </div>
  )
}
