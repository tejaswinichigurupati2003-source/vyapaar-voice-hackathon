CREATE TABLE confirmation_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  intent JSONB NOT NULL,
  transcript TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '5 minutes',
  consumed_at TIMESTAMPTZ
);
CREATE INDEX confirmation_drafts_expiry_idx ON confirmation_drafts(expires_at);
