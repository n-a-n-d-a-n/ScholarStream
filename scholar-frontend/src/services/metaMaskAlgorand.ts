import algosdk from 'algosdk'
import type { CustomProvider, WalletAccount } from '@txnlab/use-wallet-react'

export const ALGORAND_SNAP_ID = 'npm:@algorandfoundation/algorand-metamask-snap'
export const METAMASK_ICON = 'https://raw.githubusercontent.com/MetaMask/metamask-extension/main/app/images/icon-128.png'

interface EthereumRequest {
  method: string
  params?: unknown
}

interface EthereumProvider {
  request(request: EthereumRequest): Promise<unknown>
}

interface SnapAccount {
  addr?: string
  address?: string
  name?: string
}

function ethereumProvider(): EthereumProvider {
  const provider = (window as Window & { ethereum?: EthereumProvider }).ethereum
  if (!provider) throw new Error('MetaMask was not detected. Install the MetaMask browser extension, then try again.')
  return provider
}

function asAccount(value: unknown): WalletAccount {
  if (!value || typeof value !== 'object') throw new Error('The Algorand Snap did not return an account.')
  const candidate = value as SnapAccount
  const address = candidate.addr || candidate.address || ''
  if (!algosdk.isValidAddress(address)) throw new Error('The Algorand Snap returned an invalid Algorand address.')
  return { address, name: candidate.name || 'MetaMask Algorand account' }
}

function bytesToBase64(value: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < value.length; index += 1) binary += String.fromCharCode(value[index])
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
}

async function currentSnapAccount(provider: EthereumProvider): Promise<WalletAccount> {
  const account = await provider.request({
    method: 'wallet_invokeSnap',
    params: {
      snapId: ALGORAND_SNAP_ID,
      request: { method: 'getCurrentAccount', params: { testnet: true } },
    },
  })
  return asAccount(account)
}

function normalizeError(reason: unknown): Error {
  if (reason instanceof Error) return reason
  if (reason && typeof reason === 'object' && 'message' in reason) return new Error(String((reason as { message: unknown }).message))
  return new Error('MetaMask could not complete the Algorand Snap request.')
}

export class MetaMaskAlgorandProvider implements CustomProvider {
  private account: WalletAccount | null = null

  async connect(): Promise<WalletAccount[]> {
    try {
      const provider = ethereumProvider()
      await provider.request({ method: 'wallet_requestSnaps', params: { [ALGORAND_SNAP_ID]: {} } })
      this.account = await currentSnapAccount(provider)
      return [this.account]
    } catch (reason) {
      throw normalizeError(reason)
    }
  }

  async resumeSession(): Promise<WalletAccount[] | void> {
    try {
      const provider = ethereumProvider()
      const installed = await provider.request({ method: 'wallet_getSnaps' }) as Record<string, unknown>
      if (!installed?.[ALGORAND_SNAP_ID]) return
      this.account = await currentSnapAccount(provider)
      return [this.account]
    } catch {
      return
    }
  }

  async disconnect(): Promise<void> {
    this.account = null
  }

  async signTransactions<T extends algosdk.Transaction[] | Uint8Array[]>(
    transactionGroup: T | T[],
    indexesToSign?: number[],
  ): Promise<(Uint8Array | null)[]> {
    try {
      const provider = ethereumProvider()
      const group = Array.isArray(transactionGroup[0])
        ? transactionGroup[0] as algosdk.Transaction[] | Uint8Array[]
        : transactionGroup as algosdk.Transaction[] | Uint8Array[]
      const indexes = new Set(indexesToSign || group.map((_, index) => index))
      const account = this.account || await currentSnapAccount(provider)
      this.account = account
      const signedGroup: (Uint8Array | null)[] = group.map(() => null)

      // The Foundation Snap's grouped-request validator predates current ARC-1
      // wallet flows. Signing each already-grouped transaction separately keeps
      // its immutable group ID intact and avoids asking it to mutate the group.
      for (let index = 0; index < group.length; index += 1) {
        if (!indexes.has(index)) continue
        const transaction = group[index]
        const encoded = transaction instanceof Uint8Array ? transaction : algosdk.encodeUnsignedTransaction(transaction)
        const response = await provider.request({
          method: 'wallet_invokeSnap',
          params: {
            snapId: ALGORAND_SNAP_ID,
            request: { method: 'signTxns', params: { txns: [{ txn: bytesToBase64(encoded) }], testnet: true } },
          },
        })
        if (!Array.isArray(response) || response.length !== 1 || typeof response[0] !== 'string') {
          throw new Error('The Algorand Snap returned an incomplete signature.')
        }
        signedGroup[index] = base64ToBytes(response[0])
      }
      return signedGroup
    } catch (reason) {
      throw normalizeError(reason)
    }
  }

  async transactionSigner(transactionGroup: algosdk.Transaction[], indexesToSign: number[]): Promise<Uint8Array[]> {
    const signed = await this.signTransactions(transactionGroup, indexesToSign)
    return indexesToSign.map((index) => {
      const blob = signed[index]
      if (!blob) throw new Error(`The Algorand Snap did not sign transaction ${index + 1}.`)
      return blob
    })
  }
}
