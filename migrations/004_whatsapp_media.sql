CREATE TABLE whatsapp_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash CHAR(64) NOT NULL,
  audio BYTEA NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE INDEX whatsapp_media_expiry_idx ON whatsapp_media(expires_at);
