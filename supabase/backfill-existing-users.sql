-- Run AFTER apply-all-migrations.sql if you signed up before migrations.
-- Creates an account + profile for every auth.users row missing a profile.

DO $$
DECLARE
  u RECORD;
  v_account_id UUID;
  v_full_name TEXT;
BEGIN
  FOR u IN
    SELECT id, email, raw_user_meta_data
    FROM auth.users
    WHERE id NOT IN (SELECT user_id FROM public.profiles)
  LOOP
    v_full_name := COALESCE(u.raw_user_meta_data->>'full_name', '');

    INSERT INTO public.accounts (name, owner_user_id)
    VALUES (COALESCE(NULLIF(v_full_name, ''), u.email, 'My account'), u.id)
    RETURNING id INTO v_account_id;

    INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
    VALUES (u.id, v_full_name, u.email, v_account_id, 'owner');
  END LOOP;
END $$;
