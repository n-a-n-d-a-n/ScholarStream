export interface ActivityItem {
  id: string
  title: string
  detail: string
  timestamp: number
  txId?: string
}

const key = 'scholarstream:activity:v1'

export function getActivity(): ActivityItem[] {
  try { return JSON.parse(localStorage.getItem(key) || '[]') as ActivityItem[] }
  catch { return [] }
}

export function addActivity(item: Omit<ActivityItem, 'id' | 'timestamp'>): ActivityItem[] {
  const next = [{ ...item, id: crypto.randomUUID(), timestamp: Date.now() }, ...getActivity()].slice(0, 50)
  localStorage.setItem(key, JSON.stringify(next))
  return next
}
