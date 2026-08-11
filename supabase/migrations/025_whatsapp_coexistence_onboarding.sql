-- WhatsApp Business App Coexistence / Embedded Signup metadata.
-- Sensitive tokens remain in whatsapp_config.access_token (encrypted).

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS meta_business_id text,
  ADD COLUMN IF NOT EXISTS display_phone_number text,
  ADD COLUMN IF NOT EXISTS onboarding_mode text,
  ADD COLUMN IF NOT EXISTS coexistence_onboarded_at timestamptz,
  ADD COLUMN IF NOT EXISTS smb_contacts_sync_at timestamptz,
  ADD COLUMN IF NOT EXISTS smb_history_sync_at timestamptz,
  ADD COLUMN IF NOT EXISTS smb_contacts_request_id text,
  ADD COLUMN IF NOT EXISTS smb_history_request_id text;

COMMENT ON COLUMN whatsapp_config.onboarding_mode IS
  'manual | embedded_signup | coexistence — how Cloud API credentials were obtained.';

COMMENT ON COLUMN whatsapp_config.coexistence_onboarded_at IS
  'Set when Embedded Signup finishes with FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING.';

-- Keep the public view free of access_token; expose coexistence metadata.
CREATE OR REPLACE VIEW whatsapp_config_public AS
SELECT
  id,
  account_id,
  user_id,
  phone_number_id,
  waba_id,
  verify_token,
  status,
  connected_at,
  registered_at,
  subscribed_apps_at,
  last_registration_error,
  meta_business_id,
  display_phone_number,
  onboarding_mode,
  coexistence_onboarded_at,
  smb_contacts_sync_at,
  smb_history_sync_at,
  created_at,
  updated_at
FROM whatsapp_config;

GRANT SELECT ON whatsapp_config_public TO authenticated;

COMMENT ON VIEW whatsapp_config_public IS
  'whatsapp_config without access_token — safe for browser-side Supabase reads.';
