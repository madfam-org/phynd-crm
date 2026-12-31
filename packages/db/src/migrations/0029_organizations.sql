-- One value for every spelling of a company: accents, capitals, spaces,
-- punctuation and a legal form at the end do not count. NULL when the answer
-- names no company. Postgres uses it to generate contacts.company_key, so a
-- change of this rule needs the column dropped and added again.
CREATE FUNCTION normalized_company_key(company text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
	SELECT CASE
		WHEN length(plain) < 2 OR plain IN (
			'na', 'n-a', 'no-aplica', 'no-tengo', 'ninguna', 'ninguno', 'none', 'null', 'nada',
			'independiente', 'por-mi-cuenta', 'particular', 'personal', 'persona-fisica',
			'freelance', 'freelancer', 'self-employed', 'sin-empresa', 'test', 'prueba'
		) THEN NULL
		ELSE md5(plain)
	END
	FROM (
		SELECT regexp_replace(
			btrim(
				regexp_replace(
					lower(regexp_replace(normalize(company, NFD), '[\u0300-\u036f]', '', 'g')),
					'[[:space:]\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e\u00a0-\u00bf\u2000-\u206f\u2122]+',
					'-', 'g'
				),
				'-'
			),
			'-(s-?a-?p-?i|s-?a-?b|s-?a-?s|s-?a|s-?de-?r-?l|s-?r-?l|s-?c|a-?c|inc|llc|ltd)(-de-?c-?v)?$',
			''
		) AS plain
	) AS words
$$;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "company_key" varchar(32) GENERATED ALWAYS AS (normalized_company_key(company)) STORED;--> statement-breakpoint
CREATE INDEX "contacts_company_key_idx" ON "contacts" USING btree ("company_key");
