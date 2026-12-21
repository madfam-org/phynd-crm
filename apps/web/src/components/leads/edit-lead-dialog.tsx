'use client'

import { NO_LINK, editableLink, optionalLink } from '@/components/sales/optional-link'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { LEAD_TRANSFER_COPY, type StaffLocale } from '@/lib/leads/transfer-copy'
import { trpc } from '@/lib/trpc/client'
import type { AppRouter } from '@phynd/api'
import type { inferRouterOutputs } from '@trpc/server'
import { useState } from 'react'
import { toast } from 'sonner'
import { LeadTransferRequest } from './lead-transfer-request'

type DirectoryOutput = inferRouterOutputs<AppRouter>['users']['directory']
type DirectoryEntry = DirectoryOutput[number]
type MeOutput = inferRouterOutputs<AppRouter>['users']['me']

interface EditLeadDialogProps {
  lead: { id: string; status: string; score: number | null; ownerId: string | null }
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Language of the owner and transfer strings (`staffLocale`). */
  locale?: StaffLocale
}

export function EditLeadDialog({ lead, open, onOpenChange, locale = 'es' }: EditLeadDialogProps) {
  const [status, setStatus] = useState(lead.status)
  const [score, setScore] = useState(String(lead.score ?? ''))
  const [ownerId, setOwnerId] = useState<string>()
  const copy = LEAD_TRANSFER_COPY[locale]

  const usersRouter = trpc.users as NonNullable<typeof trpc.users>
  const leadsRouter = trpc.leads as NonNullable<typeof trpc.leads>
  const directoryQuery = usersRouter.directory as NonNullable<typeof usersRouter.directory>
  const meQuery = usersRouter.me as NonNullable<typeof usersRouter.me>
  const updateLead = leadsRouter.update as NonNullable<typeof leadsRouter.update>
  const { data: directoryData } = directoryQuery.useQuery(undefined, { retry: false })
  const users = (directoryData as DirectoryOutput | undefined) ?? []
  const { data: meData } = meQuery.useQuery(undefined, { retry: false })
  const me = meData as MeOutput | undefined
  // Only an admin or a manager changes the owner here; until the server says
  // who the caller is, nobody gets the picker.
  const canAssign = me?.leadOwner.assign ?? false

  const link = editableLink(lead.ownerId, canAssign ? ownerId : undefined, users)

  const utils = trpc.useUtils()
  const leadsUtils = utils.leads as NonNullable<typeof utils.leads>
  const listLeadsUtils = leadsUtils.list as NonNullable<typeof leadsUtils.list>
  const updateMutation = updateLead.useMutation({
    onSuccess: () => {
      listLeadsUtils.invalidate()
      onOpenChange(false)
    },
    onError: (err) => toast.error('Failed to update lead', { description: err.message }),
  })

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    updateMutation.mutate({
      id: lead.id,
      status: status as 'new' | 'contacted' | 'qualified' | 'unqualified' | 'converted',
      score: score ? Number(score) : undefined,
      ownerId: canAssign ? link.update : undefined,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto [&>button]:p-2 [&>button]:right-2 [&>button]:top-2">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Edit Lead</DialogTitle>
            <DialogDescription>Update lead status, score, and owner.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-lead-status">Status</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger id="edit-lead-status">
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">New</SelectItem>
                  <SelectItem value="contacted">Contacted</SelectItem>
                  <SelectItem value="qualified">Qualified</SelectItem>
                  <SelectItem value="unqualified">Unqualified</SelectItem>
                  <SelectItem value="converted">Converted</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-score">Score (0-100)</Label>
              <Input
                id="edit-score"
                type="number"
                min={0}
                max={100}
                value={score}
                onChange={(e) => setScore(e.target.value)}
              />
            </div>
            {canAssign ? (
              <div className="grid gap-2">
                <Label htmlFor="edit-lead-owner">Owner</Label>
                <Select
                  value={link.value}
                  onValueChange={(value) => setOwnerId(optionalLink(value))}
                >
                  <SelectTrigger id="edit-lead-owner">
                    <SelectValue
                      placeholder={lead.ownerId ? 'Keep current owner' : 'Select owner'}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_LINK}>
                      {lead.ownerId ? 'Keep current owner' : 'Unassigned'}
                    </SelectItem>
                    {users.map((u: DirectoryEntry) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <LeadTransferRequest
                leadId={lead.id}
                currentOwnerId={lead.ownerId}
                myUserId={me?.crmUserId ?? null}
                canRequest={me?.leadOwner.requestTransfer ?? false}
                directory={users}
                copy={copy}
              />
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={updateMutation.isPending}>
              {updateMutation.isPending ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
