-- Defense-in-depth: expose whatsapp_config without access_token for client reads.
-- Server routes continue selecting access_token with the service role / server client.
-- Client components should prefer this view (or an explicit column list) over select('*').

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
  created_at,
  updated_at
FROM whatsapp_config;

GRANT SELECT ON whatsapp_config_public TO authenticated;

COMMENT ON VIEW whatsapp_config_public IS
  'whatsapp_config without access_token — safe for browser-side Supabase reads.';
