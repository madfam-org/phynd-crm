// Copy for lead owners and transfer requests, in Spanish and English.
//
// The CRM has no i18n framework (see lib/portal/copy.ts): screens keep their
// strings in a module like this one. The staff dashboard is otherwise English;
// these strings follow the reader's browser language (Accept-Language on the
// server, the same header the browser sends), Spanish unless the browser
// prefers English.

export type StaffLocale = 'es' | 'en'

/**
 * The first language the browser lists that has copy here; Spanish when it
 * lists neither. Accepts an `Accept-Language` header or a list of tags.
 */
export function staffLocale(preferred: string | readonly string[] | null | undefined): StaffLocale {
  const tags = typeof preferred === 'string' ? preferred.split(',') : (preferred ?? [])
  for (const tag of tags) {
    const language = tag.split(';')[0]?.trim().toLowerCase().split('-')[0]
    if (language === 'es' || language === 'en') return language
  }
  return 'es'
}

export interface LeadTransferCopy {
  owner: string
  noOwner: string
  unknownUser: string
  request: string
  requestTo: string
  toMe: string
  reason: string
  reasonHint: string
  send: string
  sending: string
  back: string
  sent: string
  sendFailed: string
  pendingTitle: string
  /** «de Ana a Luis», «from Ana to Luis»; `from` is null when the lead had no owner. */
  move: (from: string | null, to: string) => string
  askedBy: (name: string, when: string) => string
  withdraw: string
  withdrawing: string
  withdrawn: string
  withdrawFailed: string
  panelTitle: string
  panelIntro: string
  approve: string
  approving: string
  approved: string
  approveFailed: string
  decline: string
  declineReason: string
  confirmDecline: string
  declining: string
  declined: string
  declineFailed: string
  keep: string
  stale: string
  dateLocale: string
}

const ES: LeadTransferCopy = {
  owner: 'Responsable',
  noOwner: 'Sin responsable',
  unknownUser: 'Usuario desconocido',
  request: 'Solicitar transferencia',
  requestTo: 'Para',
  toMe: 'Para mí',
  reason: 'Motivo',
  reasonHint: 'Quien apruebe la solicitud verá este motivo.',
  send: 'Enviar solicitud',
  sending: 'Enviando…',
  back: 'Volver',
  sent: 'Solicitud enviada. Un gerente la aprobará o la rechazará.',
  sendFailed: 'No se pudo enviar la solicitud',
  pendingTitle: 'Transferencia solicitada',
  move: (from, to) => (from ? `De ${from} a ${to}` : `Sin responsable, a ${to}`),
  askedBy: (name, when) => `Solicitada por ${name}, ${when}`,
  withdraw: 'Retirar solicitud',
  withdrawing: 'Retirando…',
  withdrawn: 'Solicitud retirada',
  withdrawFailed: 'No se pudo retirar la solicitud',
  panelTitle: 'Solicitudes de transferencia',
  panelIntro: 'Al aprobar, el lead cambia de responsable en ese momento.',
  approve: 'Aprobar',
  approving: 'Aprobando…',
  approved: 'Transferencia aprobada',
  approveFailed: 'No se pudo aprobar',
  decline: 'Rechazar',
  declineReason: 'Motivo del rechazo',
  confirmDecline: 'Rechazar solicitud',
  declining: 'Rechazando…',
  declined: 'Solicitud rechazada',
  declineFailed: 'No se pudo rechazar',
  keep: 'Volver',
  stale:
    'El lead cambió desde la solicitud (otro responsable o se eliminó). Solo puede rechazarse.',
  dateLocale: 'es-MX',
}

const EN: LeadTransferCopy = {
  owner: 'Owner',
  noOwner: 'No owner',
  unknownUser: 'Unknown user',
  request: 'Request transfer',
  requestTo: 'To',
  toMe: 'To me',
  reason: 'Reason',
  reasonHint: 'Whoever decides the request sees this reason.',
  send: 'Send request',
  sending: 'Sending…',
  back: 'Back',
  sent: 'Request sent. A manager will approve or decline it.',
  sendFailed: 'Could not send the request',
  pendingTitle: 'Transfer requested',
  move: (from, to) => (from ? `From ${from} to ${to}` : `No owner, to ${to}`),
  askedBy: (name, when) => `Asked by ${name}, ${when}`,
  withdraw: 'Withdraw request',
  withdrawing: 'Withdrawing…',
  withdrawn: 'Request withdrawn',
  withdrawFailed: 'Could not withdraw the request',
  panelTitle: 'Transfer requests',
  panelIntro: 'Approving gives the lead its new owner at once.',
  approve: 'Approve',
  approving: 'Approving…',
  approved: 'Transfer approved',
  approveFailed: 'Could not approve',
  decline: 'Decline',
  declineReason: 'Reason for declining',
  confirmDecline: 'Decline request',
  declining: 'Declining…',
  declined: 'Request declined',
  declineFailed: 'Could not decline',
  keep: 'Back',
  stale: 'The lead changed since the request (another owner, or deleted). It can only be declined.',
  dateLocale: 'en-US',
}

export const LEAD_TRANSFER_COPY: Record<StaffLocale, LeadTransferCopy> = { es: ES, en: EN }

export function formatTransferDate(value: Date | string, copy: LeadTransferCopy): string {
  return new Date(value).toLocaleString(copy.dateLocale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Mexico_City',
  })
}
