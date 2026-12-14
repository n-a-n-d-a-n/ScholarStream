import { FormEvent, useMemo, useState } from 'react'
import { StreamRecord } from '../services/scholarStream'
import { releaseSchedule } from '../services/releaseSchedule'

interface Goal { id: string; name: string; target: number; saved: number }
interface Expense { id: string; name: string; amount: number; category: string; date: string; receiptName?: string; receiptData?: string }
interface Props { stream: StreamRecord | null }

const CATEGORIES = ['Food', 'Transport', 'Books', 'Housing', 'Other'] as const
const GOALS_KEY = 'scholarstream:goals'
const EXPENSES_KEY = 'scholarstream:expenses'

const read = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key) || '') as T }
  catch { return fallback }
}

const isToday = (value: string) => {
  const date = new Date(value)
  const today = new Date()
  return date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
}

const isWithinDays = (value: string, days: number) => Date.now() - new Date(value).getTime() <= days * 86_400_000
const algo = (value: number) => `${value.toFixed(3)} ALGO`

function streamSnapshot(stream: StreamRecord | null) {
  if (!stream) return null
  const schedule = releaseSchedule(stream)
  return {
    perRelease: stream.totalAmount / schedule.totalReleases / 1_000_000,
    available: schedule.available / 1_000_000,
    releasedReleases: schedule.releasedReleases,
    totalReleases: schedule.totalReleases,
  }
}

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export default function FinanceTools({ stream }: Props) {
  const [goals, setGoals] = useState<Goal[]>(() => read(GOALS_KEY, []))
  const [expenses, setExpenses] = useState<Expense[]>(() => read(EXPENSES_KEY, []))
  const [goalName, setGoalName] = useState('')
  const [goalTarget, setGoalTarget] = useState('')
  const [contributions, setContributions] = useState<Record<string, string>>({})
  const [expenseName, setExpenseName] = useState('')
  const [expenseAmount, setExpenseAmount] = useState('')
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('Food')
  const [expenseFilter, setExpenseFilter] = useState('All')
  const [receipt, setReceipt] = useState<File | null>(null)
  const [formError, setFormError] = useState('')

  const saveGoals = (next: Goal[]) => { setGoals(next); localStorage.setItem(GOALS_KEY, JSON.stringify(next)) }
  const saveExpenses = (next: Expense[]) => { setExpenses(next); localStorage.setItem(EXPENSES_KEY, JSON.stringify(next)) }

  const insights = useMemo(() => {
    const snapshot = streamSnapshot(stream)
    const todaySpent = expenses.filter((expense) => isToday(expense.date)).reduce((total, expense) => total + expense.amount, 0)
    const sevenDaySpent = expenses.filter((expense) => isWithinDays(expense.date, 7)).reduce((total, expense) => total + expense.amount, 0)
    const categoryTotals = CATEGORIES.map((name) => ({ name, amount: expenses.filter((expense) => expense.category === name && isWithinDays(expense.date, 30)).reduce((total, expense) => total + expense.amount, 0) })).sort((left, right) => right.amount - left.amount)
    const perRelease = snapshot?.perRelease || 0
    return { snapshot, todaySpent, sevenDayAverage: sevenDaySpent / 7, categoryTotals, perRelease, safeRelease: Math.max(Math.min(snapshot?.available || 0, perRelease) - todaySpent, 0), used: perRelease ? (todaySpent / perRelease) * 100 : 0 }
  }, [expenses, stream])

  const addGoal = (event: FormEvent) => {
    event.preventDefault()
    if (!goalName.trim() || Number(goalTarget) <= 0) return
    saveGoals([...goals, { id: crypto.randomUUID(), name: goalName.trim(), target: Number(goalTarget), saved: 0 }])
    setGoalName('')
    setGoalTarget('')
  }

  const contribute = (goal: Goal) => {
    const amount = Number(contributions[goal.id])
    if (amount <= 0) return
    saveGoals(goals.map((item) => item.id === goal.id ? { ...item, saved: Math.min(item.target, item.saved + amount) } : item))
    setContributions((current) => ({ ...current, [goal.id]: '' }))
  }

  const addExpense = async (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (!expenseName.trim() || Number(expenseAmount) <= 0) return
    if (receipt && receipt.size > 1_500_000) {
      setFormError('Receipt is larger than 1.5 MB. Choose a smaller image or PDF.')
      return
    }
    let receiptData: string | undefined
    if (receipt) {
      receiptData = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('Could not read the receipt.'))
        reader.readAsDataURL(receipt)
      }).catch((reason) => { setFormError(reason instanceof Error ? reason.message : 'Could not attach the receipt.'); return undefined })
      if (!receiptData) return
    }
    saveExpenses([{ id: crypto.randomUUID(), name: expenseName.trim(), amount: Number(expenseAmount), category, date: new Date().toISOString(), receiptName: receipt?.name, receiptData }, ...expenses])
    setExpenseName('')
    setExpenseAmount('')
    setReceipt(null)
  }

  const exportExpenses = () => {
    const rows = [['Date', 'Expense', 'Category', 'ALGO', 'Receipt'], ...expenses.map((expense) => [new Date(expense.date).toLocaleString(), expense.name, expense.category, expense.amount, expense.receiptName || ''])]
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `scholarstream-expenses-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const visibleExpenses = expenseFilter === 'All' ? expenses : expenses.filter((expense) => expense.category === expenseFilter)
  const maxCategory = Math.max(...insights.categoryTotals.map((item) => item.amount), 0.001)

  return <section className="student-money" aria-labelledby="budget-title">
    <div className="budget-pulse">
      <article className={`pulse-card ${insights.used > 100 ? 'over' : ''}`}>
        <div className="feature-heading"><div><span className="eyebrow">Current release budget</span><h2 id="budget-title">{insights.snapshot ? algo(insights.safeRelease) : 'Load an allowance'}</h2></div><span className={`budget-status ${insights.used > 100 ? 'over' : ''}`}>{insights.used > 100 ? 'Over release plan' : insights.snapshot ? 'On track' : 'Waiting'}</span></div>
        <p>{insights.snapshot ? `${algo(insights.todaySpent)} tracked today against ${algo(insights.perRelease)} per release.` : 'Open an on-chain allowance to connect spending guidance to its release cadence.'}</p>
        <div className="budget-track" role="progressbar" aria-label="Release budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(Math.round(insights.used), 100)}><i style={{ width: `${Math.min(insights.used, 100)}%` }} /></div>
        <div className="pulse-metrics"><div><span>Available on-chain</span><strong>{algo(insights.snapshot?.available || 0)}</strong></div><div><span>7-day spending average</span><strong>{algo(insights.sevenDayAverage)}</strong></div><div><span>Release progress</span><strong>{insights.snapshot ? `${insights.snapshot.releasedReleases} / ${insights.snapshot.totalReleases} releases` : '—'}</strong></div></div>
      </article>
      <article className="feature-card category-card"><span className="eyebrow">30-day pattern</span><h2>Where it goes.</h2><div className="category-bars">{insights.categoryTotals.map((item) => <div key={item.name}><div><span>{item.name}</span><strong>{item.amount.toFixed(2)} ALGO</strong></div><div className="category-track"><i style={{ width: `${item.amount / maxCategory * 100}%` }} /></div></div>)}</div></article>
    </div>

    <div className="finance-tools">
      <article className="feature-card"><span className="eyebrow">Goals</span><h2>Save with intention.</h2><form className="compact-form" onSubmit={addGoal}><input aria-label="Goal name" placeholder="Goal, e.g. new laptop" value={goalName} onChange={(event) => setGoalName(event.target.value)} /><div className="inline-fields"><input aria-label="Goal target in ALGO" type="number" min="0.01" step="0.01" placeholder="Target ALGO" value={goalTarget} onChange={(event) => setGoalTarget(event.target.value)} /><button>Add goal</button></div></form><div className="goal-list">{goals.map((goal) => <div key={goal.id}><div><strong>{goal.name}</strong><span>{goal.saved.toFixed(2)} / {goal.target.toFixed(2)} ALGO</span></div><div className="goal-track"><i style={{ width: `${Math.min(goal.saved / goal.target * 100, 100)}%` }} /></div><div className="goal-actions"><input aria-label={`Contribution to ${goal.name}`} type="number" min="0.01" step="0.01" placeholder="Add ALGO" value={contributions[goal.id] || ''} onChange={(event) => setContributions((current) => ({ ...current, [goal.id]: event.target.value }))} /><button type="button" onClick={() => contribute(goal)}>Save</button><button type="button" className="remove-action" onClick={() => saveGoals(goals.filter((item) => item.id !== goal.id))}>Remove</button></div></div>)}{!goals.length ? <div className="feature-empty">Add a goal to start a private savings plan.</div> : null}</div></article>
      <article className="feature-card"><div className="feature-heading"><div><span className="eyebrow">Expenses</span><h2>Know where it went.</h2></div><button className="export-button" type="button" onClick={exportExpenses} disabled={!expenses.length}>Export CSV</button></div><form className="compact-form" onSubmit={addExpense}><input aria-label="Expense name" placeholder="Expense name" value={expenseName} onChange={(event) => setExpenseName(event.target.value)} /><div className="inline-fields"><input aria-label="Expense amount in ALGO" type="number" min="0.001" step="0.001" placeholder="ALGO" value={expenseAmount} onChange={(event) => setExpenseAmount(event.target.value)} /><select aria-label="Expense category" value={category} onChange={(event) => setCategory(event.target.value as (typeof CATEGORIES)[number])}>{CATEGORIES.map((item) => <option key={item}>{item}</option>)}</select></div><label className="receipt-input">{receipt ? receipt.name : 'Attach receipt (optional, max 1.5 MB)'}<input type="file" accept="image/*,application/pdf" onChange={(event) => { setReceipt(event.target.files?.[0] || null); setFormError('') }} /></label>{formError ? <p className="form-error" role="alert">{formError}</p> : null}<button>Add expense</button></form><div className="expense-toolbar"><span>{expenses.length} records · stored on this device</span><select aria-label="Filter expenses" value={expenseFilter} onChange={(event) => setExpenseFilter(event.target.value)}><option>All</option>{CATEGORIES.map((item) => <option key={item}>{item}</option>)}</select></div><div className="expense-list">{visibleExpenses.slice(0, 8).map((expense) => <div key={expense.id}><span>{expense.category}</span><div><strong>{expense.name}</strong><small>{new Date(expense.date).toLocaleDateString()}</small></div><b>{expense.amount.toFixed(3)} ALGO</b>{expense.receiptData ? <a href={expense.receiptData} target="_blank" rel="noreferrer">Receipt</a> : <span /> }<button type="button" className="expense-remove" aria-label={`Delete ${expense.name}`} onClick={() => saveExpenses(expenses.filter((item) => item.id !== expense.id))}>×</button></div>)}{!visibleExpenses.length ? <div className="feature-empty">No expenses in this view yet.</div> : null}</div><small className="privacy-note">Goals, expenses, and receipts remain private to this browser. Export a CSV before changing devices.</small></article>
    </div>
  </section>
}
