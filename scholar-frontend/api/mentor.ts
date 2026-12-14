import { generateText } from 'ai'
import { createGoogle } from '@ai-sdk/google'

interface EventSummary {
  eventCount: number
  fundedWei: string
  withdrawnWei: string
}

interface AllowanceContext {
  totalWei: string
  availableWei: string
  perReleaseWei: string
  unlockedReleases: number
  totalReleases: number
  releaseIntervalSeconds: number
  nextReleaseSeconds: number
  paused: boolean
}

interface MentorRequest { summary?: EventSummary; allowance?: AllowanceContext | null }
const weiPattern = /^(0|[1-9]\d{0,39})$/

function validWei(value: unknown): value is string {
  return typeof value === 'string' && weiPattern.test(value)
}

function validSummary(value: unknown): value is EventSummary {
  if (!value || typeof value !== 'object') return false
  const summary = value as Partial<EventSummary>
  return Number.isSafeInteger(summary.eventCount) && Number(summary.eventCount) >= 0 && Number(summary.eventCount) <= 100
    && validWei(summary.fundedWei) && validWei(summary.withdrawnWei)
}

function validAllowance(value: unknown): value is AllowanceContext | null {
  if (value === null || value === undefined) return true
  if (typeof value !== 'object') return false
  const allowance = value as Partial<AllowanceContext>
  return validWei(allowance.totalWei) && validWei(allowance.availableWei) && validWei(allowance.perReleaseWei)
    && Number.isSafeInteger(allowance.unlockedReleases) && Number(allowance.unlockedReleases) >= 0
    && Number.isSafeInteger(allowance.totalReleases) && Number(allowance.totalReleases) >= 1 && Number(allowance.totalReleases) <= 10_000
    && Number.isSafeInteger(allowance.releaseIntervalSeconds) && Number(allowance.releaseIntervalSeconds) >= 60 && Number(allowance.releaseIntervalSeconds) <= 31_536_000
    && Number.isSafeInteger(allowance.nextReleaseSeconds) && Number(allowance.nextReleaseSeconds) >= 0 && Number(allowance.nextReleaseSeconds) <= Number(allowance.releaseIntervalSeconds)
    && typeof allowance.paused === 'boolean'
}

export function GET() {
  return Response.json({ status: 'ready', service: 'ScholarStream Solidity AI financial mentor' })
}

export async function POST(request: Request) {
  if (Number(request.headers.get('content-length') || 0) > 8_192) return Response.json({ error: 'Request is too large.' }, { status: 413 })
  let body: MentorRequest
  try { body = await request.json() as MentorRequest }
  catch { return Response.json({ error: 'Request must contain valid JSON.' }, { status: 400 }) }
  if (!validSummary(body.summary) || !validAllowance(body.allowance)) return Response.json({ error: 'Financial summary is invalid.' }, { status: 422 })

  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
  if (!apiKey) return Response.json({ error: 'The AI mentor is temporarily unavailable.' }, { status: 503 })
  try {
    const google = createGoogle({ apiKey })
    const { text } = await generateText({
      model: google('gemini-3.6-flash'),
      instructions: 'You are ScholarStream, a careful financial mentor for students. Return exactly three concise numbered insights, one plain-text line each. Values are wei on Ethereum Sepolia; convert useful values to ETH. Be practical and supportive. Never recommend borrowing, leverage, crypto trading, or bypassing the allowance contract. Never invent facts. The final insight must say the guidance is educational, not financial advice.',
      prompt: `Analyze this privacy-minimized ScholarStream Solidity snapshot:\n${JSON.stringify({ eventSummary: body.summary, allowance: body.allowance || 'No active allowance selected' })}`,
      maxOutputTokens: 2_048,
      temperature: 0.25,
      abortSignal: AbortSignal.timeout(20_000),
      providerOptions: { google: { thinkingConfig: { thinkingLevel: 'low' } } },
    })
    const advice = text.split('\n').map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter(Boolean).slice(0, 3)
    if (!advice.length) throw new Error('The model returned an empty response.')
    return Response.json({ advice, model: 'Gemini 3.6 Flash', generatedAt: Date.now() })
  } catch (reason) {
    console.error('AI mentor generation failed', reason)
    return Response.json({ error: 'The AI mentor is temporarily unavailable.' }, { status: 503 })
  }
}
