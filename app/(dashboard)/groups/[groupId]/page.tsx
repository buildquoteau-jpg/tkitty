'use client'

import { useState, useEffect } from 'react'
import SavingsOverview from '@/components/dashboard/SavingsOverview'
import MemberBalances from '@/components/dashboard/MemberBalances'
import StatementUpload from '@/components/dashboard/StatementUpload'
import Modal from '@/components/ui/Modal'
import { TARGET_TRIP_DATE, TARGET_TRIP_LABEL } from '@/lib/constants'
import type { LedgerEntry, GroupMember, MemberBalance } from '@/types'

function getDaysUntilTrip(isoDate: string): number | null {
  const target = new Date(`${isoDate}T00:00:00`)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const diff = Math.ceil((target.getTime() - today.getTime()) / 86400000)
  return diff >= 0 ? diff : null
}

export default function GroupDashboard({ params }: { params: { groupId: string } }) {
  const [travelFund, setTravelFund] = useState(0)
  const [interestFund, setInterestFund] = useState(0)
  const [allEntries, setAllEntries] = useState<LedgerEntry[]>([])
  const [memberBalances, setMemberBalances] = useState<MemberBalance[]>([])
  const [members, setMembers] = useState<GroupMember[]>([])
  const [isAdmin, setIsAdmin] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showUpload, setShowUpload] = useState(false)
  const [groupName, setGroupName] = useState('')

  async function loadData() {
    setLoading(true)
    try {
      const [ledgerRes, membersRes, groupRes] = await Promise.all([
        fetch(`/api/groups/${params.groupId}/ledger`),
        fetch(`/api/groups/${params.groupId}/members`),
        fetch(`/api/groups/${params.groupId}`),
      ])

      const [ledger, membersData, groupData] = await Promise.all([
        ledgerRes.json(),
        membersRes.json(),
        groupRes.json(),
      ])

      setTravelFund(ledger.travelFund ?? 0)
      setInterestFund(ledger.interestFund ?? 0)
      setAllEntries(ledger.allEntries ?? ledger.recentEntries ?? [])
      setMemberBalances(ledger.memberBalances ?? [])
      setIsAdmin(Boolean(ledger.isAdmin))
      setMembers(membersData.members ?? [])
      setGroupName(groupData.group?.name ?? '')
    } catch {
      // silently handle
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.groupId])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-sm text-stone-400">Loading…</div>
      </div>
    )
  }

  const daysUntil = getDaysUntilTrip(TARGET_TRIP_DATE)

  return (
    <div className="px-6 py-8 max-w-4xl xl:max-w-6xl 2xl:max-w-7xl">
      <div className="mb-8 flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="page-title">{groupName || 'Savings'}</h1>
          <p className="mt-1 text-sm text-stone-400">
            Shared travel fund overview · {members.length} {members.length === 1 ? 'member' : 'members'}
          </p>
        </div>
        {daysUntil !== null && (
          <div className="bg-white border border-stone-100 rounded-2xl px-4 py-2.5 text-right">
            <p className="text-[11px] uppercase tracking-widest text-stone-400">{TARGET_TRIP_LABEL}</p>
            <p className="font-serif text-lg text-stone-900 mt-0.5">
              {daysUntil} {daysUntil === 1 ? 'day' : 'days'} to go
            </p>
          </div>
        )}
      </div>

      <div className="space-y-6">
        <SavingsOverview
          travelFund={travelFund}
          interestFund={interestFund}
          entries={allEntries}
          members={members}
          isAdmin={isAdmin}
          groupId={params.groupId}
          onUploadStatement={() => setShowUpload(true)}
          onEntryUpdated={loadData}
        />

        <MemberBalances balances={memberBalances} />
      </div>

      <Modal
        open={showUpload}
        onClose={() => setShowUpload(false)}
        title="Import Bank Statements"
        size="lg"
      >
        <StatementUpload
          groupId={params.groupId}
          members={members}
          onSuccess={() => {
            setShowUpload(false)
            loadData()
          }}
          onClose={() => setShowUpload(false)}
        />
      </Modal>
    </div>
  )
}
