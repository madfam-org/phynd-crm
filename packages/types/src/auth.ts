export interface Session {
  user: SessionUser
  accessToken: string
  expiresAt: Date
}

export interface SessionUser {
  id: string
  email: string
  name: string
  image: string | null
  roles: string[]
  scopes: string[]
}

export interface AuthContext {
  /**
   * The acting principal. For a signed-in staff user this is the Janua `sub`;
   * for non-human principals it is their fixed id (`service:selva`, `system`,
   * `demo-{sessionId}`, …). See docs/IDENTITY.md.
   */
  userId: string
  tenantId: string
  /**
   * For a signed-in staff user: `[users.role]` of the linked CRM user, or `[]`
   * when unlinked (break-glass). For other principals: their fixed roles
   * (`['service']`, `['system']`, …).
   */
  roles: string[]
  scopes: string[]
  accessToken: string
  /**
   * Janua OIDC subject of a signed-in staff user. Present only for Janua
   * sessions; absent for service, system, demo and dev principals.
   */
  januaSub?: string
  /**
   * `users.id` of the CRM user linked to `januaSub` through
   * `users.external_janua_id`, or `null` when the Janua identity is not linked
   * to any CRM user. Resolved once per request. Absent for non-Janua principals.
   */
  crmUserId?: string | null
}

/**
 * The roles a CRM user (`users.role`) can hold. A signed-in staff session's
 * `AuthContext.roles` is exactly `[role]` of its linked CRM user; the roles in
 * the identity service's tokens are not used for staff authorization.
 */
export const STAFF_ROLES = ['admin', 'manager', 'sales_rep', 'viewer'] as const

export type StaffRole = (typeof STAFF_ROLES)[number]

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === 'string' && (STAFF_ROLES as readonly string[]).includes(value)
}

/** Staff roles that set or change a lead's owner directly. */
export const LEAD_OWNER_ASSIGNER_ROLES = ['admin', 'manager'] as const

/** Staff roles that may ask for a lead to change owner (an assigner decides). */
export const LEAD_TRANSFER_REQUESTER_ROLES = ['sales_rep'] as const

const includesAny = (roles: readonly string[], allowed: readonly string[]) =>
  roles.some((role) => allowed.includes(role))

/**
 * Whether this principal may set or change a lead's owner (`leads.owner_id`).
 *
 * A staff session (a signed-in Janua user, or any principal holding a staff
 * role) may only as `admin` or `manager`; `sales_rep`, `viewer` and a session
 * with no role ask for a transfer instead. Every other principal (webhook,
 * worker, service, machine and MCP clients) keeps writing owners as before:
 * the system task owner rule assigns new inbound leads.
 */
export function mayAssignLeadOwner(auth: Pick<AuthContext, 'roles' | 'januaSub'>): boolean {
  if (includesAny(auth.roles, LEAD_OWNER_ASSIGNER_ROLES)) return true
  if (auth.januaSub !== undefined || auth.roles.some(isStaffRole)) return false
  return true
}

/** Whether this principal may ask for a lead to change owner. */
export function mayRequestLeadTransfer(auth: Pick<AuthContext, 'roles'>): boolean {
  return includesAny(auth.roles, LEAD_TRANSFER_REQUESTER_ROLES)
}

/** Whether this principal approves and declines transfer requests (`admin`, `manager`). */
export function mayDecideLeadTransfer(auth: Pick<AuthContext, 'roles'>): boolean {
  return includesAny(auth.roles, LEAD_OWNER_ASSIGNER_ROLES)
}

/** Error code for a Janua identity that has no linked CRM user. */
export const CRM_USER_NOT_LINKED = 'CRM_USER_NOT_LINKED' as const

/** User-facing copy shown when the signed-in Janua identity is not linked. */
export const CRM_USER_NOT_LINKED_MESSAGE =
  'Tu cuenta MADFAM aún no está vinculada a un usuario del CRM. Pide a un administrador que la vincule.'

export type CrmRole =
  | 'admin'
  | 'sales_manager'
  | 'sales_rep'
  | 'manufacturing'
  | 'finance'
  | 'viewer'

export const CRM_ROLES = [
  'admin',
  'sales_manager',
  'sales_rep',
  'manufacturing',
  'finance',
  'viewer',
] as const
