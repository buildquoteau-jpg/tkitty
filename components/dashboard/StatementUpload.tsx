'use client'

import { useState, useCallback } from 'react'
import { useDropzone } from 'react-dropzone'
import type { GroupMember } from '@/types'
import { formatExactCurrency, formatDate } from '@/lib/utils'

type ParsedEntry = {
  date: string
  description: string
  amount: number
  type: 'deposit' | 'withdrawal' | 'interest' | 'expense'
  category?: string
  notes?: string
  suggestedMemberId?: string
  sourceFile?: string
}

type Props = {
  groupId: string
  members: GroupMember[]
  onSuccess: () => void
  onClose: () => void
}

export default function StatementUpload({ groupId, members, onSuccess }: Props) {
  const [step, setStep] = useState<'upload' | 'review' | 'saving'>('upload')
  const [files, setFiles] = useState<File[]>([])
  const [parsing, setParsing] = useState(false)
  const [progressText, setProgressText] = useState('')
  const [entries, setEntries] = useState<ParsedEntry[]>([])
  const [memberAssignments, setMemberAssignments] = useState<Record<number, string>>({})
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')

  const onDrop = useCallback(async (accepted: File[]) => {
    if (!accepted.length) return
    setFiles(accepted)
    setError('')
    setWarning('')
    setParsing(true)

    const accumulated: ParsedEntry[] = []
    const failedFiles: string[] = []

    try {
      for (let i = 0; i < accepted.length; i++) {
        const f = accepted[i]
        setProgressText(
          accepted.length > 1
            ? `Analysing statement ${i + 1} of ${accepted.length}: ${f.name}…`
            : `Analysing ${f.name} with Claude…`
        )

        const formData = new FormData()
        formData.append('file', f)
        formData.append('groupId', groupId)

        const res = await fetch(`/api/groups/${groupId}/parse-statement`, {
          method: 'POST',
          body: formData,
        })

        if (!res.ok) {
          failedFiles.push(f.name)
          continue
        }

        const data = await res.json()
        const fileEntries: ParsedEntry[] = (data.entries ?? []).map((e: ParsedEntry) => ({
          ...e,
          sourceFile: f.name,
        }))
        accumulated.push(...fileEntries)
      }

      if (accumulated.length === 0) {
        throw new Error(
          failedFiles.length > 0
            ? `Could not parse: ${failedFiles.join(', ')}. Please check they are valid PDF, CSV, or Excel (.xlsx) bank statements.`
            : 'No transactions were found in the uploaded file(s).'
        )
      }

      if (failedFiles.length > 0) {
        setWarning(`Skipped unreadable file(s): ${failedFiles.join(', ')}`)
      }

      // Sort chronologically
      accumulated.sort((a, b) => a.date.localeCompare(b.date))
      setEntries(accumulated)

      const assignments: Record<number, string> = {}
      accumulated.forEach((entry, i) => {
        if (entry.suggestedMemberId) {
          assignments[i] = entry.suggestedMemberId
        }
      })
      setMemberAssignments(assignments)
      setStep('review')
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not parse these files. Please check they are valid PDF, CSV, or Excel (.xlsx) bank statements.'
      )
    } finally {
      setParsing(false)
      setProgressText('')
    }
  }, [groupId])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'text/csv': ['.csv'],
      'application/pdf': ['.pdf'],
      'text/plain': ['.txt'],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
    },
    maxFiles: 25,
    maxSize: 15 * 1024 * 1024,
  })

  function removeEntry(index: number) {
    const nextEntries = entries.filter((_, idx) => idx !== index)
    const nextAssignments: Record<number, string> = {}
    let newIdx = 0
    entries.forEach((_, oldIdx) => {
      if (oldIdx === index) return
      if (memberAssignments[oldIdx]) nextAssignments[newIdx] = memberAssignments[oldIdx]
      newIdx += 1
    })
    setEntries(nextEntries)
    setMemberAssignments(nextAssignments)
  }

  function updateEntryType(index: number, newType: ParsedEntry['type']) {
    setEntries((prev) =>
      prev.map((e, i) => (i === index ? { ...e, type: newType } : e))
    )
  }

  async function handleSave() {
    if (entries.length === 0) return
    setStep('saving')
    setError('')
    try {
      const payload = entries.map((entry, i) => ({
        date: entry.date,
        description: entry.description,
        amount: entry.amount,
        type: entry.type,
        category: entry.category ?? null,
        notes: entry.notes ?? null,
        member_id: memberAssignments[i] || null,
      }))

      const filenameLabel =
        files.length === 1
          ? files[0].name
          : `${files.length} statements (${files[0]?.name ?? 'batch'})`

      const res = await fetch(`/api/groups/${groupId}/ledger`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: payload,
          filename: filenameLabel,
        }),
      })

      if (!res.ok) throw new Error('Failed to save entries')
      onSuccess()
    } catch {
      setError('Failed to save entries. Please try again.')
      setStep('review')
    }
  }

  if (step === 'upload') {
    return (
      <div className="p-6">
        <div
          {...getRootProps()}
          className={`
            border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors
            ${isDragActive ? 'border-stone-400 bg-stone-50' : 'border-stone-200 hover:border-stone-300'}
          `}
        >
          <input {...getInputProps()} />
          {parsing ? (
            <div className="text-stone-500">
              <p className="text-sm">{progressText || 'Analysing statement with Claude…'}</p>
              <p className="text-xs text-stone-400 mt-1">
                Reading PDFs and matching deposits to group members. Please keep this window open.
              </p>
            </div>
          ) : (
            <>
              <p className="text-sm text-stone-600">
                {isDragActive
                  ? 'Drop your bank statements here'
                  : 'Drag one or multiple bank statements here'}
              </p>
              <p className="text-xs text-stone-400 mt-1">
                PDF, CSV, or Excel (.xlsx) · up to 25 files at once (15MB each)
              </p>
              <button
                type="button"
                className="mt-4 btn-secondary text-xs py-1.5 px-3"
              >
                Browse files
              </button>
            </>
          )}
        </div>

        {error && (
          <p className="mt-3 text-sm text-red-500 bg-red-50 rounded-lg px-3 py-2">{error}</p>
        )}

        <p className="mt-4 text-xs text-stone-400 leading-relaxed">
          Claude reads each statement, matches transfers to your group members, and automatically
          skips duplicates if statement periods overlap. Tip: add all 10 members in Settings first
          for automatic member matching.
        </p>
      </div>
    )
  }

  if (step === 'review') {
    const deposits = entries.filter((e) => e.type === 'deposit' || e.type === 'interest')
    const withdrawals = entries.filter((e) => e.type === 'withdrawal' || e.type === 'expense')
    const totalIn = deposits.reduce((s, e) => s + e.amount, 0)
    const totalOut = withdrawals.reduce((s, e) => s + e.amount, 0)
    const matchedCount = Object.values(memberAssignments).filter(Boolean).length

    return (
      <div className="p-6">
        <div className="flex items-center gap-6 mb-4 pb-4 border-b border-stone-100 flex-wrap">
          <div>
            <p className="text-xs text-stone-400">Transactions</p>
            <p className="text-xl font-serif text-stone-900 mt-0.5">{entries.length}</p>
          </div>
          <div>
            <p className="text-xs text-stone-400">Total in</p>
            <p className="text-xl font-serif text-stone-900 mt-0.5">{formatExactCurrency(totalIn)}</p>
          </div>
          <div>
            <p className="text-xs text-stone-400">Total out</p>
            <p className="text-xl font-serif text-stone-900 mt-0.5">{formatExactCurrency(totalOut)}</p>
          </div>
          <div className="ml-auto text-right">
            <p className="text-xs text-stone-400">Auto-matched</p>
            <p className="text-sm font-medium text-stone-700 mt-1">
              {matchedCount} of {entries.length}
            </p>
          </div>
        </div>

        {warning && (
          <p className="mb-3 text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">{warning}</p>
        )}

        <div className="max-h-96 overflow-y-auto space-y-0 -mx-1 px-1">
          {entries.map((entry, i) => (
            <div
              key={`${entry.date}-${i}`}
              className="flex items-center justify-between py-2.5 border-b border-stone-50 gap-2"
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm text-stone-800 truncate" title={entry.description}>
                  {entry.description}
                </p>
                <p className="text-xs text-stone-400 mt-0.5">
                  {formatDate(entry.date)}
                  {entry.sourceFile && files.length > 1 && (
                    <span className="ml-1.5 text-stone-300">· {entry.sourceFile}</span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <select
                  value={entry.type}
                  onChange={(e) => updateEntryType(i, e.target.value as ParsedEntry['type'])}
                  className="text-xs border border-stone-200 rounded-lg px-1.5 py-1 text-stone-600 bg-white"
                  aria-label="Transaction type"
                >
                  <option value="deposit">Deposit</option>
                  <option value="interest">Interest</option>
                  <option value="expense">Expense</option>
                  <option value="withdrawal">Withdrawal</option>
                </select>
                <select
                  value={memberAssignments[i] ?? ''}
                  onChange={(e) =>
                    setMemberAssignments((prev) => ({ ...prev, [i]: e.target.value }))
                  }
                  className="text-xs border border-stone-200 rounded-lg px-1.5 py-1 text-stone-600 bg-white max-w-[110px]"
                  aria-label="Assign member"
                >
                  <option value="">Shared / None</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.first_name}
                    </option>
                  ))}
                </select>
                <span
                  className={`text-sm font-medium w-20 text-right ${
                    entry.type === 'deposit' || entry.type === 'interest'
                      ? 'text-stone-800'
                      : 'text-stone-400'
                  }`}
                >
                  {entry.type === 'withdrawal' || entry.type === 'expense' ? '−' : '+'}
                  {formatExactCurrency(entry.amount)}
                </span>
                <button
                  type="button"
                  onClick={() => removeEntry(i)}
                  title="Remove row"
                  className="text-stone-300 hover:text-red-500 px-1 text-sm leading-none"
                >
                  ×
                </button>
              </div>
            </div>
          ))}
        </div>

        {error && (
          <p className="mt-3 text-sm text-red-500">{error}</p>
        )}

        <div className="flex gap-3 mt-5">
          <button
            onClick={() => {
              setStep('upload')
              setEntries([])
              setFiles([])
              setWarning('')
            }}
            className="btn-secondary flex-1"
          >
            Upload different files
          </button>
          <button
            onClick={handleSave}
            disabled={entries.length === 0}
            className="btn-primary flex-1"
          >
            Save {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="p-10 text-center">
      <p className="text-sm text-stone-500">Saving entries and checking for duplicates…</p>
    </div>
  )
}
