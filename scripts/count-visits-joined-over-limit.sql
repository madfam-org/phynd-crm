-- Visits that were joined to a person before the limit existed: how many, and
-- how many fall outside it. Read before deciding what to do with those rows.
--
-- Reading production needs the owner's word. The visits it reports outside the
-- limit stay tied (decided 2026-12-31): scripts/untie-visits-over-limit.mjs is
-- not to be run with `--apply`.
--
-- One SELECT. It writes nothing and returns counts only: no name, address,
-- page or identifier. It gives the same answer before and after migration
-- 0026_visits_joined_under_limit.
--
-- The limit: the 90 days before a form that person sent. `converted_at` is when
-- the CRM stored the form, normally seconds after it was sent. The lines
-- «visits: ...» from «within the limit» to «no form on record» add up to
-- «visits: all».
--
-- Tested on synthetic rows by
-- apps/web/src/app/api/webhooks/avala/__tests__/visit-limit-postgres.integration.test.ts

WITH joined AS (
  -- to_jsonb, so that this also runs where the column does not exist yet.
  SELECT s.id, s.contact_id
  FROM visitor_sessions s
  WHERE s.contact_id IS NOT NULL
    AND to_jsonb(s) ->> 'attached_at' IS NULL
),
forms AS (
  SELECT c.visitor_session_id AS session_id, c.contact_id, c.converted_at AS sent_at
  FROM conversions c
  JOIN joined j ON j.id = c.visitor_session_id
  WHERE c.type = 'visitor_to_lead'
),
visits AS (
  SELECT
    j.contact_id,
    v.url,
    v.viewed_at,
    (SELECT max(f.sent_at) FROM forms f
      WHERE f.session_id = j.id AND f.contact_id = j.contact_id) AS last_form,
    EXISTS (SELECT 1 FROM forms f
      WHERE f.session_id = j.id AND f.contact_id = j.contact_id
        AND v.viewed_at BETWEEN f.sent_at - interval '90 days' AND f.sent_at) AS within_limit
  FROM joined j
  JOIN visitor_page_views v ON v.session_id = j.id
)
SELECT * FROM (
  SELECT 1 AS line, 'people with visits joined before the limit' AS what,
    (SELECT count(DISTINCT contact_id) FROM joined) AS how_many
  UNION ALL SELECT 2, 'people: already deleted in the CRM, still joined',
    (SELECT count(DISTINCT j.contact_id) FROM joined j
      JOIN contacts c ON c.id = j.contact_id WHERE c.deleted_at IS NOT NULL)
  UNION ALL SELECT 3, 'people: with at least one visit outside the limit',
    (SELECT count(DISTINCT contact_id) FROM visits WHERE NOT within_limit)
  UNION ALL SELECT 4, 'browsers joined to a person',
    (SELECT count(*) FROM joined)
  UNION ALL SELECT 5, 'browsers: with forms from more than one person',
    (SELECT count(*) FROM (
      SELECT session_id FROM forms GROUP BY session_id HAVING count(DISTINCT contact_id) > 1) m)
  UNION ALL SELECT 6, 'visits: all',
    (SELECT count(*) FROM visits)
  UNION ALL SELECT 7, 'visits: within the limit',
    (SELECT count(*) FROM visits WHERE within_limit)
  UNION ALL SELECT 8, 'visits: more than 90 days before the form',
    (SELECT count(*) FROM visits WHERE NOT within_limit AND viewed_at <= last_form)
  UNION ALL SELECT 9, 'visits: after the last form',
    (SELECT count(*) FROM visits WHERE viewed_at > last_form)
  UNION ALL SELECT 10, 'visits: no form on record',
    (SELECT count(*) FROM visits WHERE last_form IS NULL)
  UNION ALL SELECT 11, 'visits: not on avala.studio (already counted above)',
    (SELECT count(*) FROM visits
      WHERE url !~* '^https?://([a-z0-9-]+\.)*avala\.studio([/?#]|$)')
  UNION ALL SELECT 12, 'conversions that point to those browsers',
    (SELECT count(*) FROM conversions c JOIN joined j ON j.id = c.visitor_session_id)
  UNION ALL SELECT 13, 'active rules of the lead score that read visits',
    (SELECT count(*) FROM lead_scoring_rules
      WHERE is_active
        AND condition::text ~ '"(session_count|page_view_count|page_url|3d_asset_views)"')
) counts
ORDER BY line;
