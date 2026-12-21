CREATE TABLE IF NOT EXISTS prompt_comparisons (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id INTEGER NULL REFERENCES sessions(id) ON DELETE SET NULL,
    prompt_a_text TEXT NOT NULL,
    prompt_b_text TEXT NOT NULL,
    response_a_paragraphs JSONB NOT NULL,
    response_b_paragraphs JSONB NOT NULL,
    display_order TEXT[] NOT NULL CHECK (display_order IN (ARRAY['A', 'B'], ARRAY['B', 'A'])),
    error_a TEXT NULL,
    error_b TEXT NULL,
    verdict TEXT NULL CHECK (verdict IS NULL OR verdict IN ('LEFT', 'RIGHT', 'TIE', 'BOTH_BAD')),
    comment TEXT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    rated_at TIMESTAMP WITH TIME ZONE NULL
);

CREATE INDEX IF NOT EXISTS idx_prompt_comparisons_user ON prompt_comparisons(user_id);
