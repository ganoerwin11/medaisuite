BEGIN;

DROP TABLE IF EXISTS "voice_recordings" CASCADE;

UPDATE "receptionist_settings"
SET "recording_enabled" = FALSE
WHERE "recording_enabled" = TRUE;

UPDATE "calls"
SET
  "recording_url" = NULL,
  "recording_consent" = NULL
WHERE
  "recording_url" IS NOT NULL
  OR "recording_consent" IS NOT NULL;

COMMIT;
