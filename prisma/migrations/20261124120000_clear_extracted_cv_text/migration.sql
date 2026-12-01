-- CVs are stored as files and never read. Clear the text that earlier
-- versions took out of uploads. The files are not touched: blob_url,
-- pathname, file_name, content_type, byte_size and users.resume_file_url
-- stay as they are. Data only; no schema change.

UPDATE "resume_documents"
SET "parsed_text" = NULL, "parse_status" = 'SKIPPED', "parse_error" = NULL, "parsed_at" = NULL
WHERE "parsed_text" IS NOT NULL OR "parse_status" <> 'SKIPPED';

UPDATE "users"
SET "resume_text" = NULL
WHERE "resume_text" IS NOT NULL;

-- A registry entry that held CV text was embedded with it, so that embedding
-- goes too. `npm run db:embed-registry` rebuilds it from name and role.
UPDATE "talent_registry_entries"
SET "resume_text" = NULL, "embedding" = NULL, "embedding_vector" = NULL,
    "embedding_model" = NULL, "embedded_at" = NULL
WHERE "resume_text" IS NOT NULL;
