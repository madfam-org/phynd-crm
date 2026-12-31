-- `page_view_count` said 1 for a browser whatever it had stored. Set it, on
-- every row, to the visits the row holds. Only that number is written: no visit
-- is added, moved, deleted or joined to anyone.
UPDATE "visitor_sessions" s SET "page_view_count" = held."total"
FROM (
  SELECT r."id", count(v."id")::int AS "total"
  FROM "visitor_sessions" r
  LEFT JOIN "visitor_page_views" v ON v."session_id" = r."id"
  GROUP BY r."id"
) held
WHERE held."id" = s."id" AND s."page_view_count" <> held."total";
