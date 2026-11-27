'use client'

import { useState } from 'react'
import { formatExactCurrency, formatDate } from '@/lib/utils'
import type { GroupMember, LedgerEntry } from '@/types'

type Props = {
  travelFund: number
  interestFund: number
  entries: LedgerEntry[]
  members: GroupMember[]
  isAdmin?: boolean
  groupId: string
  onUploadStatement: () => void
  onEntryUpdated: () => void
}

export default function SavingsOverview({
  travelFund,
  interestFund,
  entries,
  members,
  isAdmin,
  groupId,
  onUploadStatement,
  onEntryUpdated,
}: Props) {
  const [showAll, setShowAll] = useState(false)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const total = Math.round((travelFund + interestFund) * 100) / 100
  const displayedEntries = showAll ? entries : entries.slice(0, 20)
  const unassignedDeposits = entries.filter((e) => e.type === 'deposit' && !e.member_id).length

  async function handleAssignMember(entryId: string, memberId: string) {
    setUpdatingId(entryId)
    try {
      const res = await fetch(`/api/groups/${groupId}/ledger`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entryId, member_id: memberId || null }),
      })
      if (res.ok) onEntryUpdated()
    } finally {
      setUpdatingId(null)
    }
  }

  async function handleDeleteEntry(entryId: string) {
    setUpdatingId(entryId)
    try {
      const res = await fetch(`/api/groups/${groupId}/ledger`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entryId }),
      })
      if (res.ok) onEntryUpdated()
    } finally {
      setUpdatingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {/* Fund totals */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="card-padded">
          <p className="label-text mb-3">Shared Travel Fund</p>
          <p className="amount-large">{formatExactCurrency(travelFund)}</p>
        </div>
        <div className="card-padded">
          <p className="label-text mb-3">Shared Interest Fund</p>
          <p className="amount-large text-stone-600">{formatExactCurrency(interestFund)}</p>
        </div>
        <div className="card-padded bg-stone-900">
          <p className="label-text mb-3 text-stone-400">Total Group Funds</p>
          <p className="amount-large text-white">{formatExactCurrency(total)}</p>
        </div>
      </div>

      {/* Activity */}
      <div className="card-padded">
        <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
          <div>
            <h2 className="section-title">
              {showAll ? `All Activity (${entries.length})` : 'Recent Activity'}
            </h2>
            {unassignedDeposits > 0 && (
              <p className="text-xs text-amber-600 mt-0.5">
                {unassignedDeposits} deposit{unassignedDeposits === 1 ? '' : 's'} not yet assigned to a member
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {entries.length > 20 && (
              <button
                onClick={() => setShowAll((v) => !v)}
                className="btn-ghost text-xs py-2 px-3"
              >
                {showAll ? 'Show recent' : `View all (${entries.length})`}
              </button>
            )}
            <button
              onClick={onUploadStatement}
              className="btn-secondary text-xs py-2 px-3"
            >
              Import Statements
            </button>
          </div>
        </div>

        {displayedEntries.length === 0 ? (
          <div className="text-center py-10">
            <p className="text-sm text-stone-400">No transactions yet.</p>
            <p className="mt-1 text-xs text-stone-300">
              Import your bank statements (PDF, CSV, or Excel) to get started.
            </p>
          </div>
        ) : (
          <div className="space-y-0">
            {displayedEntries.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between py-3.5 border-b border-stone-50 last:border-0 gap-3"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div
                    className="w-1.5 h-1.5 rounded-full flex-shrink-0 mt-2"
                    style={{
                      backgroundColor:
                        entry.type === 'deposit' || entry.type === 'interest'
                          ? '#7D9B76'
                          : '#D4856A',
                    }}
                  />
                  <div className="min-w-0">
                    <p className="text-sm text-stone-800 truncate">{entry.description}</p>
                    <p className="text-xs text-stone-400 mt-0.5">
                      {formatDate(entry.date)}
                      {entry.group_members && (
                        <span className="ml-2">· {entry.group_members.first_name}</span>
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {members.length > 0 && entry.type !== 'interest' && (
                    <select
                      value={entry.member_id ?? ''}
                      disabled={updatingId === entry.id}
                      onChange={(e) => handleAssignMember(entry.id, e.target.value)}
                      className="text-xs border border-stone-100 hover:border-stone-200 rounded-lg px-2 py-1 text-stone-500 bg-white max-w-[100px]"
                      aria-label="Member"
                    >
                      <option value="">Shared</option>
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.first_name}
                        </option>
                      ))}
                    </select>
                  )}
                  <div className="text-right min-w-[80px]">
                    <p
                      className={`text-sm font-medium ${
                        entry.type === 'deposit' || entry.type === 'interest'
                          ? 'text-stone-800'
                          : 'text-stone-500'
                      }`}
                    >
                      {entry.type === 'withdrawal' || entry.type === 'expense' ? '−' : '+'}
                      {formatExactCurrency(entry.amount)}
                    </p>
                    <p className="text-xs text-stone-300 capitalize mt-0.5">{entry.type}</p>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={updatingId === entry.id}
                      onClick={() => handleDeleteEntry(entry.id)}
                      title="Delete transaction"
                      className="text-stone-300 hover:text-red-500 text-sm px-1 transition-colors"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
