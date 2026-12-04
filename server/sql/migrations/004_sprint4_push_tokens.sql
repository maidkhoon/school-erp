-- Sprint 4: Mobile push notification token registry (Expo / FCM)
CREATE TABLE IF NOT EXISTS user_push_tokens (
  id          BIGSERIAL PRIMARY KEY,
  school_id   INT NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  user_id     INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expo_token  TEXT NOT NULL,
  platform    TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, expo_token)
);

ALTER TABLE user_push_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON user_push_tokens;
CREATE POLICY tenant_isolation ON user_push_tokens
  USING (school_id = app_school())
  WITH CHECK (school_id = app_school());
