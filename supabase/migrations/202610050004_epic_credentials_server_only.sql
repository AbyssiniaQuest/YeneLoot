-- Epic bot credentials (device id, device secret, launcher auth) are stored in
-- seller_epic_accounts.notes (and, on self-hosted/dev databases, in dedicated
-- columns). They are now encrypted by the application, but the table must also
-- never be readable with a user JWT: staff roles used to be able to SELECT it
-- directly through the Supabase API with their own session.
--
-- Nothing in the application reads this table with a user JWT or the anon key
-- (all reads go through the service role and the read_*_state functions), so
-- the authenticated role loses SELECT entirely instead of keeping a column
-- subset. Apply this migration AFTER the application release that encrypts
-- credentials is deployed and EPIC_CREDENTIAL_KEY is set.
REVOKE ALL ON public.seller_epic_accounts FROM anon, authenticated;
DROP POLICY IF EXISTS staff_read ON public.seller_epic_accounts;
GRANT ALL ON public.seller_epic_accounts TO service_role;

-- The original seller table (kept from before the Epic identity migration)
-- is not read by the application at all; close it the same way if present.
DO $$
BEGIN
  IF to_regclass('public.seller_accounts') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON public.seller_accounts FROM anon, authenticated';
    EXECUTE 'DROP POLICY IF EXISTS staff_read ON public.seller_accounts';
  END IF;
END $$;
