-- F1-05: scrub plaintext secret variable values from the server.
--
-- For every variable element with "secret": true, set "value" to "" in
-- environments.variables, collections.variables and
-- conflict_log.previous_state->'variables'. Everything else is untouched.
--
-- * revision / updated_at are NOT changed: no client pulls this rewrite. Old
--   clients keep their local plaintext; new clients already hold the value in
--   variable_local_values (desktop F1-04). Deploy desktop F1-04 first.
-- * Only rows that still hold a non-empty secret value are rewritten, so the
--   migration is idempotent and the UPDATEs lock only those rows.
-- * Backup: take a pg_dump (or provider snapshot) before deploying.
--   Rollback: revert the code; the plaintext is intentionally not kept on the
--   server. Values survive on every client. Pre-migration backups still hold
--   plaintext until they age out; release notes advise rotating synced secrets.
--
-- Statements are separated by ";" at end of line (the test harness replays
-- this file statement by statement); function bodies contain no ";".

CREATE OR REPLACE FUNCTION volt_f105_has_secret_value(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $fn$
  SELECT CASE WHEN jsonb_typeof(v) = 'array' THEN EXISTS (
    SELECT 1 FROM jsonb_array_elements(v) AS t(e)
    WHERE jsonb_typeof(e) = 'object'
      AND e -> 'secret' = 'true'::jsonb
      AND COALESCE(e ->> 'value', '') <> ''
  ) ELSE false END
$fn$;

CREATE OR REPLACE FUNCTION volt_f105_scrub(v jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $fn$
  SELECT COALESCE(jsonb_agg(
    CASE WHEN jsonb_typeof(e) = 'object' AND e -> 'secret' = 'true'::jsonb
      THEN e || '{"value": ""}'::jsonb
      ELSE e END
    ORDER BY o
  ), '[]'::jsonb)
  FROM jsonb_array_elements(v) WITH ORDINALITY AS t(e, o)
$fn$;

UPDATE "environments"
SET "variables" = volt_f105_scrub("variables")
WHERE volt_f105_has_secret_value("variables");

UPDATE "collections"
SET "variables" = volt_f105_scrub("variables")
WHERE volt_f105_has_secret_value("variables");

UPDATE "conflict_log"
SET "previous_state" = jsonb_set("previous_state", '{variables}', volt_f105_scrub("previous_state" -> 'variables'))
WHERE volt_f105_has_secret_value("previous_state" -> 'variables');

DROP FUNCTION volt_f105_scrub(jsonb);

DROP FUNCTION volt_f105_has_secret_value(jsonb);
