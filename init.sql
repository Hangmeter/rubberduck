-- 1. Создаем перечисление для 10 психологических состояний от serlysenko
CREATE TYPE emotion_type AS ENUM (
    'ANXIETY',
    'GUILT',
    'SHAME',
    'FATIGUE',
    'CHAOS',
    'AVERSION',
    'APATHY',
    'IRRITATION',
    'FROZEN',
    'PERFECTIONISM'
);

-- Профили Google и сессии входа.
CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    google_id TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    name TEXT,
    avatar_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX idx_auth_sessions_expires_at ON auth_sessions(expires_at);

-- 2. Базовая таблица сессий чекина
CREATE TABLE sessions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    context_text TEXT NULL,
    ai_response TEXT NULL,
    ai_response_structured JSONB NULL,
    selected_choice TEXT NULL
);

CREATE INDEX idx_sessions_user ON sessions(user_id);

-- Слепые сравнения ответов для двух системных промптов.
CREATE TABLE prompt_comparisons (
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

CREATE INDEX idx_prompt_comparisons_user ON prompt_comparisons(user_id);

-- 3. Шаг 1: Фиксация состояния (Связь 1-к-1 с сессией)
CREATE TABLE session_states (
    session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    emotion emotion_type[] NOT NULL, -- Жесткая проверка на уровне БД
    user_text TEXT,                -- Описание «что со мной происходит»
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 4. Шаг 2: Поиск скрытого смысла / защитной функции (Связь 1-к-1)
CREATE TABLE session_insights (
    session_id INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    avoided_fear TEXT NOT NULL,    -- Чего боимся / что избегаем
    protective_func TEXT NOT NULL, -- Как это состояние нас защищает
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 5. Шаг 3: Микро-движения (Связь 1-ко-многим, можно запланировать несколько)
CREATE TABLE micro_actions (
    id SERIAL PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    action_text TEXT NOT NULL,
    is_completed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Создаем индекс для быстрого поиска микро-действий конкретной сессии
CREATE INDEX idx_micro_actions_session ON micro_actions(session_id);
