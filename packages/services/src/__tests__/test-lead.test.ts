import { describe, expect, it } from 'vitest'
import { isTestLead } from '../leads/test-lead'

describe('isTestLead', () => {
  it.each([
    ['a smoke-test source', { source: 'provisioning_smoke', email: 'ana@empresa-ficticia.mx' }],
    ['the synthetic probe', { source: 'synthetic-probe' }],
    ['a reserved top-level domain', { email: 'persona@correo.invalid' }],
    ['a reserved domain', { email: 'Persona@Example.COM' }],
    ['a subdomain of a reserved domain', { email: 'persona@mail.example.org' }],
    ['localhost', { email: 'root@localhost' }],
    ['an end-to-end address', { email: 'e2e-1234@empresa-ficticia.mx' }],
    ['an end-to-end address with nothing after it', { email: 'e2e@empresa-ficticia.mx' }],
    ['a labelled name', { email: 'ana@empresa-ficticia.mx', name: '[E2E] Ana' }],
  ])('is true for %s', (_label, input) => {
    expect(isTestLead(input)).toBe(true)
  })

  it.each([
    ['a company address', { source: 'marketing_contact', email: 'ana@empresa-ficticia.mx' }],
    ['a company whose name contains «test»', { email: 'ana@testigos-ficticios.mx' }],
    ['a domain that only ends like a reserved one', { email: 'ana@miexample.com' }],
    ['a person whose address starts with e2e letters', { email: 'e2elena@empresa-ficticia.mx' }],
    ['a waitlist entry', { source: 'ec_waitlist', email: 'ana@empresa-ficticia.mx' }],
    ['a name with the word test', { name: 'Testa Ficticia' }],
    ['nothing known', {}],
  ])('is false for %s', (_label, input) => {
    expect(isTestLead(input)).toBe(false)
  })
})
