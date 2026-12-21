'use client'

import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { type LeadTransferCopy, formatTransferDate } from '@/lib/leads/transfer-copy'
import { trpc } from '@/lib/trpc/client'
import type { AppRouter } from '@phynd/api'
import type { inferRouterOutputs } from '@trpc/server'
import { useState } from 'react'
import { toast } from 'sonner'

type PendingOutput = inferRouterOutputs<AppRouter>['leadTransfers']['pendingForLead']
type PendingTransfer = NonNullable<PendingOutput>
type DirectoryEntry = inferRouterOutputs<AppRouter>['users']['directory'][number]

/** Same limit as the server (`LEAD_TRANSFER_REASON_MAX_LENGTH`). */
const REASON_MAX_LENGTH = 500
const SELF = 'self'

function useTransferRouter() {
  const transfersRouter = trpc.leadTransfers as NonNullable<typeof trpc.leadTransfers>
  const utils = trpc.useUtils()
  const transfersUtils = utils.leadTransfers as NonNullable<typeof utils.leadTransfers>
  return {
    pendingForLead: transfersRouter.pendingForLead as NonNullable<
      typeof transfersRouter.pendingForLead
    >,
    request: transfersRouter.request as NonNullable<typeof transfersRouter.request>,
    cancel: transfersRouter.cancel as NonNullable<typeof transfersRouter.cancel>,
    pendingUtils: transfersUtils.pendingForLead as NonNullable<
      typeof transfersUtils.pendingForLead
    >,
  }
}

/** The pending request on the lead; its requester may withdraw it. */
function PendingTransferNotice({
  pending,
  mine,
  copy,
}: {
  pending: PendingTransfer
  mine: boolean
  copy: LeadTransferCopy
}) {
  const { cancel, pendingUtils } = useTransferRouter()
  const cancelMutation = cancel.useMutation({
    onSuccess: () => {
      pendingUtils.invalidate({ leadId: pending.leadId })
      toast.success(copy.withdrawn)
    },
    onError: (err) => toast.error(copy.withdrawFailed, { description: err.message }),
  })

  return (
    <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
      <p className="font-medium">{copy.pendingTitle}</p>
      <p>{copy.move(pending.fromOwner?.name ?? null, pending.toOwner.name)}</p>
      <p className="text-muted-foreground">
        {copy.askedBy(pending.requestedBy.name, formatTransferDate(pending.createdAt, copy))}
      </p>
      <p className="whitespace-pre-wrap text-muted-foreground">{pending.reason}</p>
      {mine && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          disabled={cancelMutation.isPending}
          onClick={() => cancelMutation.mutate({ id: pending.id })}
        >
          {cancelMutation.isPending ? copy.withdrawing : copy.withdraw}
        </Button>
      )}
    </div>
  )
}

/**
 * Asks for the lead to move: to the caller by default, or to someone named
 * (someone must be named when the caller already owns it), with a reason.
 */
function TransferRequestForm({
  leadId,
  ownsIt,
  others,
  copy,
  onClose,
}: {
  leadId: string
  ownsIt: boolean
  others: readonly DirectoryEntry[]
  copy: LeadTransferCopy
  onClose: () => void
}) {
  const [target, setTarget] = useState<string>()
  const [reason, setReason] = useState('')
  const chosen = target ?? (ownsIt ? undefined : SELF)
  const { request, pendingUtils } = useTransferRouter()
  const requestMutation = request.useMutation({
    onSuccess: () => {
      pendingUtils.invalidate({ leadId })
      toast.success(copy.sent)
      onClose()
    },
    onError: (err) => toast.error(copy.sendFailed, { description: err.message }),
  })

  function submit() {
    if (!chosen) return
    requestMutation.mutate({
      leadId,
      toOwnerId: chosen === SELF ? undefined : chosen,
      reason: reason.trim(),
    })
  }

  return (
    <fieldset className="grid gap-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">{copy.request}</legend>
      <div className="grid gap-2">
        <Label htmlFor="lead-transfer-target">{copy.requestTo}</Label>
        <Select value={chosen ?? ''} onValueChange={setTarget}>
          <SelectTrigger id="lead-transfer-target">
            <SelectValue placeholder={copy.requestTo} />
          </SelectTrigger>
          <SelectContent>
            {!ownsIt && <SelectItem value={SELF}>{copy.toMe}</SelectItem>}
            {others.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                {entry.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="lead-transfer-reason">{copy.reason}</Label>
        <Textarea
          id="lead-transfer-reason"
          value={reason}
          maxLength={REASON_MAX_LENGTH}
          required
          aria-describedby="lead-transfer-reason-hint"
          onChange={(e) => setReason(e.target.value)}
        />
        <p id="lead-transfer-reason-hint" className="text-xs text-muted-foreground">
          {copy.reasonHint}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={requestMutation.isPending || !reason.trim() || !chosen}
          onClick={submit}
        >
          {requestMutation.isPending ? copy.sending : copy.send}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {copy.back}
        </Button>
      </div>
    </fieldset>
  )
}

interface LeadTransferRequestProps {
  leadId: string
  currentOwnerId: string | null
  /** The caller's CRM user id (to offer «withdraw» on their own request). */
  myUserId: string | null
  /** Whether the caller may ask (a `sales_rep`); otherwise the owner is read-only. */
  canRequest: boolean
  directory: readonly DirectoryEntry[]
  copy: LeadTransferCopy
}

/**
 * The owner as someone who may not change it sees it: read-only, with the
 * pending transfer request if there is one, and for a `sales_rep` a way to
 * ask for the lead to move (to themselves or to someone named) with a reason.
 */
export function LeadTransferRequest({
  leadId,
  currentOwnerId,
  myUserId,
  canRequest,
  directory,
  copy,
}: LeadTransferRequestProps) {
  const [open, setOpen] = useState(false)
  const { pendingForLead } = useTransferRouter()
  const { data: pendingData } = pendingForLead.useQuery({ leadId }, { retry: false })
  const pending = (pendingData as PendingOutput | undefined) ?? null

  const ownerName = currentOwnerId
    ? (directory.find((entry) => entry.id === currentOwnerId)?.name ?? copy.unknownUser)
    : copy.noOwner
  // Everyone but the current owner; the caller is the «to me» option.
  const others = directory.filter((entry) => entry.id !== currentOwnerId && entry.id !== myUserId)

  let action: React.ReactNode = null
  if (pending) {
    action = (
      <PendingTransferNotice
        pending={pending}
        mine={pending.requestedBy.id === myUserId}
        copy={copy}
      />
    )
  } else if (canRequest && open) {
    action = (
      <TransferRequestForm
        leadId={leadId}
        ownsIt={myUserId !== null && myUserId === currentOwnerId}
        others={others}
        copy={copy}
        onClose={() => setOpen(false)}
      />
    )
  } else if (canRequest) {
    action = (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => setOpen(true)}
      >
        {copy.request}
      </Button>
    )
  }

  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium leading-none">{copy.owner}</span>
      <p className="text-sm">{ownerName}</p>
      {action}
    </div>
  )
}
