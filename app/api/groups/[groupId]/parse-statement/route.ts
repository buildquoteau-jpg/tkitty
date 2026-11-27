import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { parseStatement, parseStatementPdf, calculateCost } from '@/lib/anthropic'
import { extractTextFromXlsx } from '@/lib/xlsx'

export const maxDuration = 60

type Params = { params: { groupId: string } }

function matchMemberId(
  suggestedName: string | null | undefined,
  members: Array<{ id: string; first_name: string; email: string }>
): string | undefined {
  if (!suggestedName) return undefined
  const needle = suggestedName.trim().toLowerCase()
  if (!needle) return undefined

  const exact = members.find((m) => m.first_name.trim().toLowerCase() === needle)
  if (exact) return exact.id

  const partial = members.find(
    (m) =>
      m.first_name.trim().toLowerCase().includes(needle) ||
      needle.includes(m.first_name.trim().toLowerCase())
  )
  return partial?.id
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

  const formData = await req.formData()
  const file = formData.get('file') as File | null

  if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })
  if (file.size > 15 * 1024 * 1024) {
    return NextResponse.json({ error: 'File exceeds 15MB limit' }, { status: 413 })
  }

  // Get members for auto-matching
  const { data: membersData } = await supabase
    .from('group_members')
    .select('id, first_name, email')
    .eq('group_id', params.groupId)

  const members = membersData ?? []
  const memberNames = members.map((m) => m.first_name)

  const lowerName = file.name.toLowerCase()
  const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf')
  const isXlsx =
    file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    lowerName.endsWith('.xlsx')

  try {
    let entries
    let inputTokens = 0
    let outputTokens = 0

    if (isPdf) {
      // Send PDF natively to Claude so compressed/scanned bank statements work accurately
      const buffer = Buffer.from(await file.arrayBuffer())
      const base64 = buffer.toString('base64')
      const result = await parseStatementPdf(base64, memberNames)
      entries = result.entries
      inputTokens = result.inputTokens
      outputTokens = result.outputTokens
    } else {
      let rawText = ''
      if (isXlsx) {
        const buffer = Buffer.from(await file.arrayBuffer())
        rawText = extractTextFromXlsx(buffer)
      } else {
        rawText = await file.text()
      }

      if (!rawText.trim()) {
        return NextResponse.json({ error: 'File appears to be empty' }, { status: 400 })
      }

      const result = await parseStatement(rawText, memberNames)
      entries = result.entries
      inputTokens = result.inputTokens
      outputTokens = result.outputTokens
    }

    // Track AI usage
    const cost = calculateCost(inputTokens, outputTokens)
    await supabase.from('ai_usage').insert({
      group_id: params.groupId,
      feature: 'statement_parse',
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cost_usd: cost,
    })

    // Map suggestedMember names to actual group_member IDs
    const enrichedEntries = entries.map((entry) => ({
      ...entry,
      suggestedMemberId: matchMemberId(entry.suggestedMember, members),
    }))

    return NextResponse.json({
      entries: enrichedEntries,
      filename: file.name,
      tokensUsed: inputTokens + outputTokens,
    })
  } catch (err) {
    console.error('Statement parse error:', err)
    return NextResponse.json(
      { error: 'Failed to analyse statement. Please check the file is a valid PDF, CSV, or Excel (.xlsx) bank statement.' },
      { status: 500 }
    )
  }
}
