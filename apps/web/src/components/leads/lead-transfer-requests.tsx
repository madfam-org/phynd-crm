'use client'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  LEAD_TRANSFER_COPY,
  type LeadTransferCopy,
  type StaffLocale,
  formatTransferDate,
} from '@/lib/leads/transfer-copy'
import { trpc } from '@/lib/trpc/client'
import type { LeadTransferView } from '@phynd/services'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'

/** Same limit as the server (`LEAD_TRANSFER_REASON_MAX_LENGTH`). */
const REASON_MAX_LENGTH = 500

interface LeadTransferRequestsProps {
  /** Pending requests read on the server (`leadTransfers.listPending`). */
  initial: LeadTransferView[]
  locale: StaffLocale
}

function useTransferMutations(onDone: () => void) {
  const transfersRouter = trpc.leadTransfers as NonNullable<typeof trpc.leadTransfers>
  const approve = transfersRouter.approve as NonNullable<typeof transfersRouter.approve>
  const decline = transfersRouter.decline as NonNullable<typeof transfersRouter.decline>
  return {
    approve: approve.useMutation({ onSuccess: onDone }),
    decline: decline.useMutation({ onSuccess: onDone }),
  }
}

function TransferRequestItem({
  request,
  copy,
  onDone,
}: {
  request: LeadTransferView
  copy: LeadTransferCopy
  onDone: () => void
}) {
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const { approve, decline } = useTransferMutations(onDone)
  const busy = approve.isPending || decline.isPending
  const reasonId = `decline-reason-${request.id}`

  function handleApprove() {
    approve.mutate(
      { id: request.id },
      {
        onSuccess: () => {
          toast.success(copy.approved)
        },
        onError: (err) => {
          toast.error(copy.approveFailed, { description: err.message })
        },
      },
    )
  }

  function handleDecline() {
    decline.mutate(
      { id: request.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(copy.declined)
        },
        onError: (err) => {
          toast.error(copy.declineFailed, { description: err.message })
        },
      },
    )
  }

  return (
    <li className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
      <div className="min-w-0 space-y-1 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <Link
            href={`/leads/${request.leadId}`}
            className="rounded-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {request.leadLabel}
          </Link>
          {request.leadSource && (
            <span className="text-muted-foreground">{request.leadSource}</span>
          )}
        </div>
        <p>{copy.move(request.fromOwner?.name ?? null, request.toOwner.name)}</p>
        <p className="text-muted-foreground">
          {copy.askedBy(request.requestedBy.name, formatTransferDate(request.createdAt, copy))}
        </p>
        <p className="max-w-prose whitespace-pre-wrap">{request.reason}</p>
        {request.stale && (
          <Badge variant="warning" className="whitespace-normal text-foreground">
            {copy.stale}
          </Badge>
        )}
      </div>
      {!declining && (
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <Button size="sm" disabled={busy || request.stale} onClick={handleApprove}>
            {approve.isPending ? copy.approving : copy.approve}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setDeclining(true)}>
            {copy.decline}
          </Button>
        </div>
      )}
      {declining && (
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor={reasonId}>{copy.declineReason}</Label>
          <Textarea
            id={reasonId}
            value={reason}
            maxLength={REASON_MAX_LENGTH}
            required
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="destructive"
              disabled={busy || !reason.trim()}
              onClick={handleDecline}
            >
              {decline.isPending ? copy.declining : copy.confirmDecline}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDeclining(false)}>
              {copy.keep}
            </Button>
          </div>
        </div>
      )}
    </li>
  )
}

/**
 * Pending lead transfer requests, oldest first, for an admin or a manager on
 * «Waiting longest». Nothing renders when none is pending.
 */
export function LeadTransferRequests({ initial, locale }: LeadTransferRequestsProps) {
  const copy = LEAD_TRANSFER_COPY[locale]
  const router = useRouter()
  const transfersRouter = trpc.leadTransfers as NonNullable<typeof trpc.leadTransfers>
  const listPending = transfersRouter.listPending as NonNullable<typeof transfersRouter.listPending>
  const { data } = listPending.useQuery(undefined, {
    initialData: initial,
    refetchInterval: 60_000,
  })
  const requests = (data as LeadTransferView[] | undefined) ?? initial

  const utils = trpc.useUtils()
  const transfersUtils = utils.leadTransfers as NonNullable<typeof utils.leadTransfers>
  const listPendingUtils = transfersUtils.listPending as NonNullable<
    typeof transfersUtils.listPending
  >
  function onDone() {
    listPendingUtils.invalidate()
    // The owner column and the counts below change with an approval.
    router.refresh()
  }

  if (requests.length === 0) return null

  return (
    <section aria-labelledby="lead-transfer-requests-title" className="space-y-3">
      <div className="space-y-1">
        <h2 id="lead-transfer-requests-title" className="text-lg font-semibold">
          {copy.panelTitle}{' '}
          <span className="font-normal tabular-nums text-muted-foreground">{requests.length}</span>
        </h2>
        <p className="text-sm text-muted-foreground">{copy.panelIntro}</p>
      </div>
      <ul className="divide-y rounded-md border">
        {requests.map((request) => (
          <TransferRequestItem key={request.id} request={request} copy={copy} onDone={onDone} />
        ))}
      </ul>
    </section>
  )
}
