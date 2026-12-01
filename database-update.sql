BEGIN;

DROP TABLE IF EXISTS "voice_recordings" CASCADE;

ALTER TABLE "appointments"
  ADD COLUMN IF NOT EXISTS "clinic_id" INTEGER,
  ADD COLUMN IF NOT EXISTS "ends_at" TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS "patient_name" VARCHAR(160) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "contact_phone" VARCHAR(40) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "notes" TEXT NOT NULL DEFAULT '';

ALTER TABLE "providers"
  ADD COLUMN IF NOT EXISTS "clinic_id" INTEGER;

CREATE INDEX IF NOT EXISTS "appointments_clinic_id_starts_at"
  ON "appointments" ("clinic_id", "starts_at");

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

-- Patient intake/questionnaire collection has been removed from the AI widget and
-- Twilio call flows. Clear previously saved intake submissions and answers; the
-- "questionnaire_questions" (Question Setup) list is kept intact.
DELETE FROM "questionnaire_answers";
DELETE FROM "intake_records";

COMMIT;
