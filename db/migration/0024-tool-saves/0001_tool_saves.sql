-- Persistent anonymous and signed-in tool saves plus deduplicated abuse reports.

CREATE TABLE IF NOT EXISTS tool_saves (
  id              text PRIMARY KEY,
  slug            text NOT NULL,
  tool_id         text NOT NULL REFERENCES managed_tools(tool_id) ON DELETE CASCADE,
  definition_key  text NOT NULL,
  user_id         text REFERENCES auth_users(id) ON DELETE CASCADE,
  anon_hash       text,
  title           text NOT NULL,
  description     text NOT NULL DEFAULT '',
  tags            jsonb NOT NULL DEFAULT '[]'::jsonb,
  visibility      text NOT NULL,
  payload         jsonb NOT NULL,
  byte_size       integer NOT NULL,
  status          text NOT NULL DEFAULT 'active',
  expires_at      timestamptz,
  last_touched_at timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT tool_saves_slug_format_check
    CHECK (slug ~ '^[0-9A-Za-z]{10}$'),
  CONSTRAINT tool_saves_owner_xor_check
    CHECK ((user_id IS NOT NULL) <> (anon_hash IS NOT NULL)),
  CONSTRAINT tool_saves_anon_hash_format_check
    CHECK (anon_hash IS NULL OR anon_hash ~ '^anon_v1_[0-9a-f]{64}$'),
  CONSTRAINT tool_saves_expiry_owner_check
    CHECK (
      (user_id IS NOT NULL AND expires_at IS NULL)
      OR (anon_hash IS NOT NULL AND expires_at IS NOT NULL)
    ),
  CONSTRAINT tool_saves_title_length_check
    CHECK (char_length(title) BETWEEN 1 AND 100),
  CONSTRAINT tool_saves_description_length_check
    CHECK (char_length(description) <= 500),
  CONSTRAINT tool_saves_tags_array_check
    CHECK (jsonb_typeof(tags) = 'array' AND jsonb_array_length(tags) <= 5),
  CONSTRAINT tool_saves_visibility_check
    CHECK (visibility IN ('public', 'unlisted', 'private')),
  CONSTRAINT tool_saves_payload_object_check
    CHECK (jsonb_typeof(payload) = 'object'),
  CONSTRAINT tool_saves_byte_size_check
    CHECK (byte_size BETWEEN 1 AND 262144),
  CONSTRAINT tool_saves_status_check
    CHECK (status IN ('active', 'flagged', 'deleted'))
);

CREATE UNIQUE INDEX IF NOT EXISTS tool_saves_slug_unique
  ON tool_saves (slug);

CREATE INDEX IF NOT EXISTS tool_saves_active_user_idx
  ON tool_saves (user_id, updated_at DESC)
  WHERE status = 'active' AND user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS tool_saves_active_anon_idx
  ON tool_saves (anon_hash, updated_at DESC)
  WHERE status = 'active' AND anon_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS tool_saves_anon_expiry_idx
  ON tool_saves (expires_at)
  WHERE user_id IS NULL AND expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS tool_saves_deleted_cleanup_idx
  ON tool_saves (updated_at)
  WHERE status = 'deleted';

CREATE TABLE IF NOT EXISTS tool_save_reports (
  id            text PRIMARY KEY,
  save_id       text NOT NULL REFERENCES tool_saves(id) ON DELETE CASCADE,
  reporter_hash text NOT NULL,
  reason        text NOT NULL,
  note          text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT tool_save_reports_reason_check
    CHECK (reason IN ('spam', 'phishing', 'malware', 'illegal', 'other')),
  CONSTRAINT tool_save_reports_note_length_check
    CHECK (char_length(note) <= 300)
);

CREATE UNIQUE INDEX IF NOT EXISTS tool_save_reports_save_reporter_unique
  ON tool_save_reports (save_id, reporter_hash);
