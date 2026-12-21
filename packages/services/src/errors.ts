import { CRM_USER_NOT_LINKED } from '@phynd/types/auth'

export class ServiceError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode: number = 500,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ServiceError'
  }
}

export class NotFoundError extends ServiceError {
  constructor(entity: string, id: string) {
    super(`${entity} not found: ${id}`, 'NOT_FOUND', 404)
    this.name = 'NotFoundError'
  }
}

export class ValidationError extends ServiceError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'VALIDATION_ERROR', 400, details)
    this.name = 'ValidationError'
  }
}

export class FederationError extends ServiceError {
  constructor(provider: string, message: string, details?: Record<string, unknown>) {
    super(`Federation error (${provider}): ${message}`, 'FEDERATION_ERROR', 502, details)
    this.name = 'FederationError'
  }
}

export class ConflictError extends ServiceError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'CONFLICT', 409, details)
    this.name = 'ConflictError'
  }
}

/** The principal may not do this (for example, change a lead's owner without the role). */
export class ForbiddenError extends ServiceError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, 'FORBIDDEN', 403, details)
    this.name = 'ForbiddenError'
  }
}

/**
 * The signed-in Janua identity has no CRM user linked through
 * `users.external_janua_id`, so a procedure that writes or reads per-user rows
 * (owner foreign keys, notifications) cannot run. An admin links the account.
 * See docs/IDENTITY.md.
 */
export class CrmUserNotLinkedError extends ServiceError {
  constructor() {
    super('The signed-in Janua identity is not linked to a CRM user', CRM_USER_NOT_LINKED, 412)
    this.name = 'CrmUserNotLinkedError'
  }
}
