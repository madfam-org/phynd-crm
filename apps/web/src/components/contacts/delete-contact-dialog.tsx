'use client'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { trpc } from '@/lib/trpc/client'
import { toast } from 'sonner'

interface DeleteContactDialogProps {
  contactId: string
  contactName: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted?: (contactId: string) => void
}

export function DeleteContactDialog({
  contactId,
  contactName,
  open,
  onOpenChange,
  onDeleted,
}: DeleteContactDialogProps) {
  const utils = trpc.useUtils()
  const contactsRouter = trpc.contacts as NonNullable<typeof trpc.contacts>
  const deleteContact = contactsRouter.delete as NonNullable<typeof contactsRouter.delete>
  const contactsUtils = utils.contacts as NonNullable<typeof utils.contacts>
  const listContactsUtils = contactsUtils.list as NonNullable<typeof contactsUtils.list>
  const deleteMutation = deleteContact.useMutation({
    onSuccess: () => {
      listContactsUtils.invalidate()
      onDeleted?.(contactId)
      onOpenChange(false)
    },
    onError: (err) => toast.error('Failed to delete contact', { description: err.message }),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete Contact</DialogTitle>
          <DialogDescription>
            Are you sure you want to delete <strong>{contactName}</strong>? This action cannot be
            undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => deleteMutation.mutate({ id: contactId })}
            disabled={deleteMutation.isPending}
          >
            {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
