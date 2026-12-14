import { useState } from 'react'
import { useWallet } from '@txnlab/use-wallet-react'
import { fetchWalletInsights, WalletInsights } from '../services/algorandInsights'
import { requestAiMentor } from '../services/aiMentor'
import type { AiMentorResult } from '../services/aiMentor'
import type { StreamRecord } from '../services/scholarStream'

const algo = (microalgos: number) => `${(microalgos / 1_000_000).toFixed(2)} ALGO`

interface Props {
  stream: StreamRecord | null
}

export default function MentorTab({ stream }: Props) {
  const { activeAddress } = useWallet()
  const [loading, setLoading] = useState(false)
  const [analysis, setAnalysis] = useState<WalletInsights | null>(null)
  const [aiResult, setAiResult] = useState<AiMentorResult | null>(null)
  const [error, setError] = useState('')

  const analyze = async () => {
    if (!activeAddress) return
    setLoading(true)
    setError('')
    setAiResult(null)
    try {
      const insights = await fetchWalletInsights(activeAddress)
      setAnalysis(insights)
      try {
        setAiResult(await requestAiMentor(insights.summary, stream))
      } catch (reason) {
        setError(`${reason instanceof Error ? reason.message : 'The AI mentor is temporarily unavailable.'} Safe rule-based insights are shown instead.`)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Insights are temporarily unavailable.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="mentor-card">
      <div className="mentor-icon" aria-hidden="true">✦</div>
      <div className="mentor-copy">
        <div className="mentor-title-row"><span className="eyebrow">AI financial mentor</span>{aiResult ? <span className="ai-live-badge"><i /> AI generated</span> : null}</div>
        <h2>Ask your money better questions.</h2>
        <p>ScholarStream summarizes real TestNet activity in your browser, then sends only aggregate totals and allowance timing—not wallet addresses or transaction IDs—to Gemini through a protected server endpoint.</p>
        {analysis && (
          <>
            <div className="insight-metrics">
              <div><span>Received</span><strong>{algo(analysis.summary.receivedMicroalgos)}</strong></div>
              <div><span>Sent</span><strong>{algo(analysis.summary.spentMicroalgos)}</strong></div>
              <div><span>Payments reviewed</span><strong>{analysis.summary.transactionCount}</strong></div>
            </div>
            <div className="advice-list">
              {(aiResult?.advice || analysis.advice).map((item) => <p key={item}>{item}</p>)}
            </div>
            {aiResult ? <small className="ai-model-note">Generated securely by {aiResult.model} · {new Date(aiResult.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small> : null}
          </>
        )}
        {error && <p className="error-message" role="alert">{error}</p>}
        <button className="secondary-button" onClick={analyze} disabled={loading || !activeAddress}>
          {loading ? analysis ? 'Generating AI guidance…' : 'Reading TestNet activity…' : analysis ? 'Generate fresh guidance' : activeAddress ? 'Ask AI mentor' : 'Connect wallet to ask'}
        </button>
      </div>
    </section>
  )
}
