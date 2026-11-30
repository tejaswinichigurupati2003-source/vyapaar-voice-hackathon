CREATE TABLE demo_sessions (
  token_hash CHAR(64) PRIMARY KEY,
  state JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '1 day'
);
CREATE INDEX demo_sessions_expiry_idx ON demo_sessions(expires_at);
CREATE TABLE demo_voice_usage (
  bucket TEXT NOT NULL,
  day DATE NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(bucket,day)
);
