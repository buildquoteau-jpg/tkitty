import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { assignMemberColour } from '@/lib/utils'

type Params = { params: { token: string } }

export async function POST(_req: NextRequest, { params }: Params) {
  const authClient = createClient()
  const { data: { user } } = await authClient.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  const db = createServiceClient()

  // Validate invite
  const { data: invite } = await db
    .from('group_invites')
    .select('*')
    .eq('token', params.token)
    .eq('is_active', true)
    .single()

  if (!invite) return NextResponse.json({ error: 'Invalid invite' }, { status: 404 })
  if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
    return NextResponse.json({ error: 'Invite has expired' }, { status: 410 })
  }
  if (invite.use_count >= invite.max_uses) {
    return NextResponse.json({ error: 'Invite limit reached' }, { status: 410 })
  }

  // Check if already a member by user_id
  const { data: existingByUser } = await db
    .from('group_members')
    .select('id')
    .eq('group_id', invite.group_id)
    .eq('user_id', user.id)
    .maybeSingle()

  if (existingByUser) {
    return NextResponse.json({ groupId: invite.group_id, alreadyMember: true })
  }

  const normalizedEmail = (user.email ?? '').trim().toLowerCase()

  // Check if the admin pre-added this member by email (e.g. before uploading bank statements)
  if (normalizedEmail) {
    const { data: preAdded } = await db
      .from('group_members')
      .select('id, user_id')
      .eq('group_id', invite.group_id)
      .ilike('email', normalizedEmail)
      .maybeSingle()

    if (preAdded) {
      if (!preAdded.user_id) {
        const { error: linkError } = await db
          .from('group_members')
          .update({ user_id: user.id })
          .eq('id', preAdded.id)

        if (linkError) {
          return NextResponse.json({ error: 'Failed to link member account' }, { status: 500 })
        }

        await db
          .from('group_invites')
          .update({ use_count: (invite.use_count ?? 0) + 1 })
          .eq('id', invite.id)
      }
      return NextResponse.json({ groupId: invite.group_id, linkedExisting: true })
    }
  }

  // Get member count for colour assignment
  const { count } = await db
    .from('group_members')
    .select('id', { count: 'exact', head: true })
    .eq('group_id', invite.group_id)

  const colour = assignMemberColour(count ?? 0)
  const firstName = user.user_metadata?.first_name ?? user.email?.split('@')[0] ?? 'Friend'

  // Add to group
  const { error } = await db.from('group_members').insert({
    group_id: invite.group_id,
    user_id: user.id,
    first_name: firstName,
    email: normalizedEmail,
    colour,
    role: 'member',
  })

  if (error) return NextResponse.json({ error: 'Failed to join group' }, { status: 500 })

  // Increment use count
  await db
    .from('group_invites')
    .update({ use_count: (invite.use_count ?? 0) + 1 })
    .eq('id', invite.id)

  return NextResponse.json({ groupId: invite.group_id })
}
