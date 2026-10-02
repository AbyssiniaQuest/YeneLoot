-- Customer order pages use the authenticated server API. This optional view
-- must obey the underlying orders RLS rather than its owner's privileges.
ALTER VIEW public.customer_order_summaries SET (security_invoker = true);

-- Hosted default privileges can grant anon directly, independently of PUBLIC.
REVOKE ALL ON FUNCTION public.staff_role() FROM anon;
ALTER FUNCTION public.protect_order_snapshot() SET search_path = public;
ALTER FUNCTION public.prevent_history_edits() SET search_path = public;
ALTER FUNCTION public.entity_table(text) SET search_path = public;
ALTER FUNCTION public.protect_portal_message() SET search_path = public;
ALTER FUNCTION public.protect_customer_ownership() SET search_path = public;
ALTER FUNCTION public.protect_portal_delivery() SET search_path = public;
CREATE SCHEMA IF NOT EXISTS extensions;
ALTER EXTENSION pg_trgm SET SCHEMA extensions;
