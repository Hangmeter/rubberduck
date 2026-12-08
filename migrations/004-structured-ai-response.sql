ALTER TABLE sessions
    ADD COLUMN IF NOT EXISTS ai_response_structured JSONB NULL,
    ADD COLUMN IF NOT EXISTS selected_choice TEXT NULL;
