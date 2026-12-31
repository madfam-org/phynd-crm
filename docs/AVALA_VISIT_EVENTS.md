# Avala visit events

What `POST /api/webhooks/avala` reads about visits, and what the CRM does with
them. The code is `apps/web/src/lib/webhooks/avala-visits.ts` and
`packages/services/src/visitor-tracking/`.

`payload.sessionId` is the random id Avala gives a browser. A value the CRM
cannot read counts as absent; it never fails the event.

## Events

| Event | Fields in `payload` | What the CRM does |
|---|---|---|
| `avala.visitor.page_viewed` | `sessionId`, `url`, `title`, and the visit fields below | Stores a visit |
| `avala.search.performed` | `sessionId`, `query`, `searchType`, and the visit fields below | Stores the search as a visit to `/explorar` |
| `avala.lead.captured` | `attribution.sessionId`, `attribution.firstArrival.site` | Joins the browser's visits to the person |
| `avala.user.login`, `avala.user.created` | `sessionId`, `mayJoinVisits` | Joins them too, only if `mayJoinVisits` is exactly `true` and later visits join |
| `avala.user.logout` | `sessionId` | The browser's visits made after it carry no name |
| `avala.visitor.measurement_refused` | `sessionId` | Deletes the browser's visits that have no name and what the stored copies of its visits say. Visits already joined to a person stay |

`mayJoinVisits` is Avala's word that the account may have visits joined: it is
not sent as `true` for someone under 18, nor for someone who came by an
organisation's invitation.

### When Avala sends them

- **One event per page.** Every event is stored as one visit, so a second event for
  the same page would be a second visit. To carry `seconds`, the event goes when the
  page is left, or without `seconds` when Avala stops waiting for that.
- **`occurred_at` is the moment the page was opened.** It decides whom the visit
  joins, not the moment it arrives: a page opened before a form or a sign-out and
  reported after it still joins that person.
- **It does not need later visits to be on.** While they are off, a page opened
  before the form joins even if it arrives after it, and one opened after the form
  stays without a name.
- **A late event has a day.** To place it, the person's row keeps a hash of the
  browser's id until a day after the last visit that can join. The worker's daily
  job then erases it, whatever `PHYND_CRM_VISIT_TERMS` says. An event that arrives
  later than that stays without a name.
- **After `avala.visitor.measurement_refused`, nothing more of that browser**, not
  even a page that was waiting or an event being sent again. One already on its way
  is covered: while the copy of the refusal is stored, the CRM deletes what arrives
  with that `sessionId`, before or after it.
- **`referrer`** may come only on the first page of a visit. The browser's row keeps
  the first site it learns.

### Visit fields

| Field | Value | Column |
|---|---|---|
| `seconds` | Time on the page, 0 to 86,400 | `visitor_page_views.duration`; the row holds the sum |
| `device` | `PHONE`, `TABLET`, `COMPUTER`, `OTHER`, or `PROGRAM` for a crawler | `device_type`, in lower case |
| `browser`, `system` | Name only, without its version | `browser`, `os` |
| `language` | A language tag, such as `es-MX` | `language` |
| `country` | Two letters. Avala reads it on arrival and does not send the address | `ip_country` |
| `referrer` | The outside page the visit came from | `referrer`: the site only. Avala's own pages and labels are dropped |

City, screen size, exact versions, the network address and the browser's full
description are not accepted.

## Which visits join a person

- The visits of the 90 days before a form, on the same product.
- Where the product is in `PHYND_CRM_LATER_VISITS_PRODUCTS`, also those of the 90
  days after each form or sign-in. The last person to send a form or sign in on
  a browser is the one its visits join; signing out ends it. On a shared browser, a
  late visit from the time of the person before stays without a name.
- Never the visits of a `PROGRAM`, nor any visit of a person who refused.

`visitor_sessions.ended_at` is the moment of the form or the last sign-in. For a
row made by one form, a visit after it is a later visit.

People whose form arrived while the setting was off are not followed when it is
turned on. A product goes on the list only once its privacy notice says so.

## Refusal

- **A person** asks not to have visits joined: `visitorTracking.refuseForContact`
  (role `admin`). It deletes every visit joined to them, whenever it was joined,
  empties the stored copies of what those browsers did, removes the browser's id
  from the copies of their forms, and marks every contact with their email so none
  is joined again.
  It cannot be undone. Forms, leads and the rest stay.
- **A browser** turns measurement off: `avala.visitor.measurement_refused`.

## Terms

The worker's `visit-terms` job runs once a day (09:30 UTC). It counts these visits
in the log when `PHYND_CRM_VISIT_TERMS` is `report`, deletes them when it is
`delete`, and otherwise leaves them:

| What | Term |
|---|---|
| A visit without a name | 90 days from the visit |
| A visit joined to a person | 24 months from the day it was joined |
| The words of a search joined to a person | 12 months from that day |

It does not cover the raw copies of events in `webhook_events`.
