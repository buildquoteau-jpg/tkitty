import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { GroupMember, LedgerEntry, MemberBalance } from '@/types'

type Params = { params: { groupId: string } }

function entryFingerprint(e: { date: string; amount: number | string; type: string; description: string }) {
  const normDesc = String(e.description ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
  const normAmount = Math.round(Math.abs(Number(e.amount) || 0) * 100)
  return `${e.date}|${e.type}|${normAmount}|${normDesc}`
}

export async function GET(_req: NextRequest, { params }: Params) {
  const authClient = createClient()
  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  const userId = user.id

  const supabase = createServiceClient()

  const { data: membership } = await supabase
    .from('group_members')
    .select('id, role')
    .eq('group_id', params.groupId)
    .eq('user_id', userId)
    .single()

  if (!membership) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const [{ data: entries }, { data: members }, { data: imports }] = await Promise.all([
    supabase
      .from('ledger_entries')
      .select('*, group_members(first_name, colour)')
      .eq('group_id', params.groupId)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false }),
    supabase.from('group_members').select('*').eq('group_id', params.groupId).order('joined_at'),
    supabase
      .from('statement_imports')
      .select('id, filename, entries_count, created_at')
      .eq('group_id', params.groupId)
      .order('created_at', { ascending: false }),
  ])

  const allEntries = (entries ?? []).map((e) => ({
    ...e,
    amount: Number(e.amount) || 0,
  })) as (LedgerEntry & { group_members?: { first_name: string; colour: string } })[]
  const allMembers = (members ?? []) as GroupMember[]

  // Calculate fund totals (exact to 2 decimals)
  let travelFund = 0
  let interestFund = 0

  for (const entry of allEntries) {
    const amt = Number(entry.amount) || 0
    if (entry.type === 'deposit') travelFund += amt
    else if (entry.type === 'withdrawal' || entry.type === 'expense') travelFund -= amt
    else if (entry.type === 'interest') interestFund += amt
  }

  travelFund = Math.round(travelFund * 100) / 100
  interestFund = Math.round(interestFund * 100) / 100

  // Calculate member balances with history
  const memberBalances: MemberBalance[] = allMembers.map((member) => {
    const memberEntries = allEntries
      .filter((e) => e.member_id === member.id)
      .sort((a, b) => a.date.localeCompare(b.date))

    let runningBalance = 0
    const history: Array<{ date: string; balance: number }> = []
    let totalContributed = 0
    let totalWithdrawn = 0

    for (const entry of memberEntries) {
      const amt = Number(entry.amount) || 0
      if (entry.type === 'deposit') {
        totalContributed += amt
        runningBalance += amt
      } else if (entry.type === 'withdrawal' || entry.type === 'expense') {
        totalWithdrawn += amt
        runningBalance -= amt
      }
      history.push({
        date: entry.date,
        balance: Math.round(runningBalance * 100) / 100,
      })
    }

    return {
      member,
      total_contributed: Math.round(totalContributed * 100) / 100,
      total_withdrawn: Math.round(totalWithdrawn * 100) / 100,
      current_balance: Math.round(runningBalance * 100) / 100,
      history,
    }
  })

  return NextResponse.json({
    travelFund: Math.max(0, travelFund),
    interestFund: Math.max(0, interestFund),
    recentEntries: allEntries.slice(0, 20),
    allEntries,
    totalEntriesCount: allEntries.length,
    statementImports: imports ?? [],
    memberBalances,
    isAdmin: membership.role === 'admin',
  })
}

export async function POST(req: NextRequest, { params }: Params) {
  const authClient = createClient()
  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })
  const userId = user.id

  const supabase = createServiceClient()

  const { data: membership } = await supabase
    .from('group_members')
    .select('id')
    .eq('group_id', params.groupId)
    .eq('user_id', userId)
    .single()

  if (!membership) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { entries, filename } = await req.json()

  if (!Array.isArray(entries) || entries.length === 0) {
    return NextResponse.json({ error: 'No entries provided' }, { status: 400 })
  }

  // Load existing entries to prevent accidental duplicates across overlapping statements
  const { data: existingEntries } = await supabase
    .from('ledger_entries')
    .select('date, amount, type, description')
    .eq('group_id', params.groupId)

  const existingFingerprints = new Set(
    (existingEntries ?? []).map((e) => entryFingerprint(e))
  )

  type IncomingEntry = {
    date: string
    description: string
    amount: number
    type: string
    category?: string | null
    notes?: string | null
    member_id?: string | null
  }

  const validTypes = new Set(['deposit', 'withdrawal', 'interest', 'expense'])
  const uniqueIncoming: IncomingEntry[] = []
  let skippedDuplicates = 0

  for (const raw of entries as IncomingEntry[]) {
    if (!raw?.date || !raw?.description || !Number(raw.amount)) continue
    const cleanEntry: IncomingEntry = {
      date: String(raw.date),
      description: String(raw.description).trim(),
      amount: Math.round(Math.abs(Number(raw.amount)) * 100) / 100,
      type: validTypes.has(raw.type) ? raw.type : 'deposit',
      member_id: raw.member_id && String(raw.member_id).trim() !== '' ? String(raw.member_id) : null,
      category: raw.category ? String(raw.category) : null,
      notes: raw.notes ? String(raw.notes) : null,
    }
    const fp = entryFingerprint(cleanEntry)
    if (existingFingerprints.has(fp)) {
      skippedDuplicates += 1
      continue
    }
    existingFingerprints.add(fp)
    uniqueIncoming.push(cleanEntry)
  }

  if (uniqueIncoming.length === 0) {
    return NextResponse.json({ imported: 0, skippedDuplicates })
  }

  // Create import record
  const { data: importRecord } = await supabase
    .from('statement_imports')
    .insert({
      group_id: params.groupId,
      filename: filename ?? 'statement',
      imported_by: userId,
      entries_count: uniqueIncoming.length,
    })
    .select()
    .single()

  // Insert ledger entries
  const rows = uniqueIncoming.map((e) => ({
    group_id: params.groupId,
    date: e.date,
    description: e.description,
    amount: e.amount,
    type: e.type,
    member_id: e.member_id,
    category: e.category,
    notes: e.notes,
    import_id: importRecord?.id ?? null,
  }))

  const { error } = await supabase.from('ledger_entries').insert(rows)

  if (error) {
    console.error('Ledger insert error:', error)
    return NextResponse.json({ error: 'Failed to save entries' }, { status: 500 })
  }

  return NextResponse.json({ imported: rows.length, skippedDuplicates })
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const authClient = createClient()
  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  const supabase = createServiceClient()

  const { data: membership } = await supabase
    .from('group_members')
    .select('id, role')
    .eq('group_id', params.groupId)
    .eq('user_id', user.id)
    .single()

  if (!membership) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { entryId, member_id, type } = await req.json()
  if (!entryId) return NextResponse.json({ error: 'entryId required' }, { status: 400 })

  const updates: Record<string, string | null> = {}
  if (member_id !== undefined) {
    updates.member_id = member_id && String(member_id).trim() !== '' ? String(member_id) : null
  }
  if (type && ['deposit', 'withdrawal', 'interest', 'expense'].includes(type)) {
    updates.type = type
  }

  const { error } = await supabase
    .from('ledger_entries')
    .update(updates)
    .eq('id', entryId)
    .eq('group_id', params.groupId)

  if (error) return NextResponse.json({ error: 'Failed to update entry' }, { status: 500 })

  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const authClient = createClient()
  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  const supabase = createServiceClient()

  const { data: membership } = await supabase
    .from('group_members')
    .select('role')
    .eq('group_id', params.groupId)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'admin') {
    return NextResponse.json({ error: 'Only admins can delete entries' }, { status: 403 })
  }

  const { entryId } = await req.json()
  if (!entryId) return NextResponse.json({ error: 'entryId required' }, { status: 400 })

  const { error } = await supabase
    .from('ledger_entries')
    .delete()
    .eq('id', entryId)
    .eq('group_id', params.groupId)

  if (error) return NextResponse.json({ error: 'Failed to delete entry' }, { status: 500 })

  return NextResponse.json({ ok: true })
}
