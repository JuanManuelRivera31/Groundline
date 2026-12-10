-- 0004_answer_cache: exact-question answer cache for the demo API (ADR-0017) and the
-- conversations.cached flag. An entry is keyed by the redacted, normalized question
-- plus the engine fingerprint (question_key) and by the corpus version, which is
-- resolved from `sources` inside each statement, so a re-ingest at another commit
-- invalidates every entry by itself. Only valid engine outcomes are stored: the CHECK
-- refuses unavailable, articles_only and region_blocked. Rows older than
-- ANSWER_CACHE_TTL_DAYS (never above RETENTION_DAYS) are deleted by the daily purge.
-- No IP and no unredacted text is stored.

CREATE TABLE answer_cache (
  -- SHA-256 hex of [engine fingerprint, normalized redacted question].
  question_key           text NOT NULL,
  -- "key@pinned_commit" of every source (comma-separated, ordered) when the entry was written.
  corpus_version         text NOT NULL,
  -- The redacted question, normalized (lower case, collapsed whitespace, no trailing punctuation).
  question_norm          text NOT NULL,
  -- Readable engine fingerprint: prompt, embedding model, floor, retrieval, model chain.
  engine                 text NOT NULL,
  created_at             timestamptz NOT NULL,
  -- The conversation that produced the answer (no foreign key: retention purges it separately).
  origin_conversation_id uuid NOT NULL,
  status                 text NOT NULL CHECK (status IN ('answered', 'insufficient', 'handoff', 'declined')),
  answer                 text NOT NULL,
  sources                jsonb NOT NULL DEFAULT '[]'::jsonb,
  articles               jsonb NOT NULL DEFAULT '[]'::jsonb,
  handoff_offered        boolean NOT NULL,
  answered_by            text,
  floor_hit              boolean NOT NULL DEFAULT false,
  nearest_url            text,
  nearest_title          text,
  max_similarity         double precision,
  PRIMARY KEY (question_key, corpus_version)
);

CREATE INDEX answer_cache_created_at_idx ON answer_cache (created_at);

-- True when the answer was served from answer_cache (no Gemini call).
ALTER TABLE conversations ADD COLUMN cached boolean NOT NULL DEFAULT false;
