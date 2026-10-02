-- Persistent customer accounts, payments and private order communication.
CREATE TABLE public.customer_profiles(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_profiles FROM anon,authenticated;
GRANT ALL ON public.customer_profiles TO service_role;
CREATE TABLE public.customer_auth_mappings(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.customer_auth_mappings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_auth_mappings FROM anon,authenticated;
GRANT ALL ON public.customer_auth_mappings TO service_role;
CREATE TABLE public.order_conversations(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.order_conversations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_conversations FROM anon,authenticated;
GRANT ALL ON public.order_conversations TO service_role;
CREATE TABLE public.chat_messages(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_messages FROM anon,authenticated;
GRANT ALL ON public.chat_messages TO service_role;
CREATE TABLE public.chat_attachments(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.chat_attachments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_attachments FROM anon,authenticated;
GRANT ALL ON public.chat_attachments TO service_role;
CREATE TABLE public.order_internal_notes(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.order_internal_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_internal_notes FROM anon,authenticated;
GRANT ALL ON public.order_internal_notes TO service_role;
CREATE TABLE public.payment_verifications(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.payment_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_verifications FROM anon,authenticated;
GRANT ALL ON public.payment_verifications TO service_role;
CREATE TABLE public.payment_verification_jobs(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.payment_verification_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_verification_jobs FROM anon,authenticated;
GRANT ALL ON public.payment_verification_jobs TO service_role;
CREATE TABLE public.payment_status_history(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.payment_status_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_status_history FROM anon,authenticated;
GRANT ALL ON public.payment_status_history TO service_role;
CREATE TABLE public.order_deliveries(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.order_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_deliveries FROM anon,authenticated;
GRANT ALL ON public.order_deliveries TO service_role;
CREATE TABLE public.user_notifications(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_notifications FROM anon,authenticated;
GRANT ALL ON public.user_notifications TO service_role;
CREATE TABLE public.chat_read_cursors(id text PRIMARY KEY, data jsonb NOT NULL CHECK(jsonb_typeof(data)='object' AND data->>'id'=id));
ALTER TABLE public.chat_read_cursors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_read_cursors FROM anon,authenticated;
GRANT ALL ON public.chat_read_cursors TO service_role;

CREATE UNIQUE INDEX profile_username ON public.customer_profiles(lower(data->>'username'));
CREATE UNIQUE INDEX profile_auth ON public.customer_profiles((data->>'authUserId'));
CREATE UNIQUE INDEX conversation_order ON public.order_conversations((data->>'orderId')) WHERE data->>'orderId' IS NOT NULL;
CREATE UNIQUE INDEX message_idempotency ON public.chat_messages((data->>'conversationId'),(data->>'senderUserId'),(data->>'clientMessageId'));
CREATE INDEX chat_conversation_created ON public.chat_messages((data->>'conversationId'),(data->>'createdAt'));
CREATE UNIQUE INDEX payment_reference ON public.payment_verifications((data->>'provider'),(data->>'transactionReference'));
CREATE UNIQUE INDEX provider_transaction ON public.payment_verifications((data->>'provider'),(data->>'providerTransactionId')) WHERE data->>'providerTransactionId' IS NOT NULL;
CREATE UNIQUE INDEX payment_job_record ON public.payment_verification_jobs((data->>'verificationId'));
CREATE UNIQUE INDEX chat_read_user ON public.chat_read_cursors((data->>'conversationId'),(data->>'userId'));
CREATE INDEX customer_orders ON public.orders((data->>'customerId'));
ALTER TABLE public.chat_messages ADD COLUMN conversation_id text GENERATED ALWAYS AS (data->>'conversationId') STORED;
CREATE FUNCTION public.portal_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT coalesce(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']),false) $$;
CREATE FUNCTION public.portal_owns_customer(customer_id text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT EXISTS(SELECT 1 FROM public.customer_profiles WHERE id=customer_id AND data->>'authUserId'=auth.uid()::text) $$;
CREATE FUNCTION public.portal_conversation_access(conversation_id text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$ SELECT public.portal_staff() OR EXISTS(SELECT 1 FROM public.order_conversations c WHERE c.id=conversation_id AND public.portal_owns_customer(c.data->>'customerId')) $$;
REVOKE ALL ON FUNCTION public.portal_staff(),public.portal_owns_customer(text),public.portal_conversation_access(text) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.portal_staff(),public.portal_owns_customer(text),public.portal_conversation_access(text) TO authenticated,service_role;
GRANT SELECT ON public.customer_profiles TO authenticated;
CREATE POLICY portal_read ON public.customer_profiles FOR SELECT TO authenticated USING(public.portal_owns_customer(id) OR public.portal_staff());
GRANT SELECT ON public.order_conversations TO authenticated;
CREATE POLICY portal_read ON public.order_conversations FOR SELECT TO authenticated USING(public.portal_owns_customer(data->>'customerId') OR public.portal_staff());
GRANT SELECT ON public.chat_messages TO authenticated;
CREATE POLICY portal_read ON public.chat_messages FOR SELECT TO authenticated USING(public.portal_conversation_access(data->>'conversationId'));
GRANT SELECT ON public.chat_attachments TO authenticated;
CREATE POLICY portal_read ON public.chat_attachments FOR SELECT TO authenticated USING(public.portal_conversation_access(data->>'conversationId'));
GRANT SELECT ON public.user_notifications TO authenticated;
CREATE POLICY portal_read ON public.user_notifications FOR SELECT TO authenticated USING((data->>'audience'='CUSTOMER' AND public.portal_owns_customer(data->>'userId')) OR (data->>'audience'='ADMIN' AND data->>'userId'=auth.uid()::text AND public.portal_staff()));
GRANT SELECT ON public.chat_read_cursors TO authenticated;
CREATE POLICY portal_read ON public.chat_read_cursors FOR SELECT TO authenticated USING(data->>'userId'=auth.uid()::text OR EXISTS(SELECT 1 FROM public.customer_profiles p WHERE p.id=chat_read_cursors.data->>'userId' AND p.data->>'authUserId'=auth.uid()::text));
GRANT SELECT ON public.order_internal_notes TO authenticated;
CREATE POLICY portal_read ON public.order_internal_notes FOR SELECT TO authenticated USING(public.portal_staff());
GRANT SELECT ON public.payment_verifications TO authenticated;
CREATE POLICY portal_read ON public.payment_verifications FOR SELECT TO authenticated USING(public.portal_staff());
GRANT SELECT ON public.payment_status_history TO authenticated;
CREATE POLICY portal_read ON public.payment_status_history FOR SELECT TO authenticated USING(public.portal_staff());
GRANT SELECT ON public.order_deliveries TO authenticated;
CREATE POLICY portal_read ON public.order_deliveries FOR SELECT TO authenticated USING(public.portal_staff());

-- Raw order JSON includes private admin fields. Customers receive only this ownership-filtered projection.
CREATE VIEW public.customer_order_summaries WITH (security_barrier=true) AS
SELECT o.id, o.data->>'orderNumber' AS order_number, o.data->>'productTitleSnapshot' AS product_title,
o.data->>'productImageSnapshot' AS product_image, (o.data->>'etbTotal')::numeric AS total_etb,
o.data->>'status' AS order_status, o.data->>'paymentStatus' AS payment_status,
o.data->>'fulfillmentStatus' AS fulfillment_status, o.data->>'createdAt' AS created_at
FROM public.orders o WHERE public.portal_owns_customer(o.data->>'customerId');
REVOKE ALL ON public.customer_order_summaries FROM anon;
GRANT SELECT ON public.customer_order_summaries TO authenticated;
CREATE FUNCTION public.protect_portal_message() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Conversation history cannot be deleted'; END IF;
 IF (NEW.data - 'body' - 'redactedAt' - 'redactedBy' - 'redactionReason') IS DISTINCT FROM (OLD.data - 'body' - 'redactedAt' - 'redactedBy' - 'redactionReason')
 OR NEW.data->>'body'<>'' OR nullif(NEW.data->>'redactedAt','') IS NULL OR nullif(NEW.data->>'redactedBy','') IS NULL OR nullif(NEW.data->>'redactionReason','') IS NULL
 THEN RAISE EXCEPTION 'Messages may only be redacted with an audit reason'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER chat_history_guard BEFORE UPDATE OR DELETE ON public.chat_messages FOR EACH ROW EXECUTE FUNCTION public.protect_portal_message();
CREATE FUNCTION public.protect_customer_ownership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF OLD.data->>'customerId' IS NOT NULL AND OLD.data->>'customerId' IS DISTINCT FROM NEW.data->>'customerId' THEN RAISE EXCEPTION 'Order ownership is immutable'; END IF; RETURN NEW; END $$;
CREATE TRIGGER order_customer_guard BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.protect_customer_ownership();
CREATE TRIGGER portal_history_guard BEFORE UPDATE OR DELETE ON public.chat_attachments FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
CREATE TRIGGER portal_history_guard BEFORE UPDATE OR DELETE ON public.order_internal_notes FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
CREATE TRIGGER portal_history_guard BEFORE UPDATE OR DELETE ON public.payment_status_history FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
CREATE FUNCTION public.protect_portal_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Delivery history cannot be deleted'; END IF;
 IF (NEW.data-'acknowledgedAt') IS DISTINCT FROM (OLD.data-'acknowledgedAt') OR nullif(NEW.data->>'acknowledgedAt','') IS NULL
 OR (OLD.data->>'acknowledgedAt' IS NOT NULL AND OLD.data->>'acknowledgedAt' IS DISTINCT FROM NEW.data->>'acknowledgedAt')
 THEN RAISE EXCEPTION 'Delivery records are immutable except for first acknowledgement'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER delivery_history_guard BEFORE UPDATE OR DELETE ON public.order_deliveries FOR EACH ROW EXECUTE FUNCTION public.protect_portal_delivery();

ALTER FUNCTION public.read_store_state() RENAME TO manual_read_store_state;
ALTER FUNCTION public.commit_store_state(bigint,jsonb) RENAME TO manual_commit_store_state;
CREATE FUNCTION public.read_store_state() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb; rows jsonb; BEGIN
PERFORM id FROM public.store_meta WHERE id=true FOR SHARE;
result:=public.manual_read_store_state();
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.customer_profiles; result:=jsonb_set(result,ARRAY['state','customerProfiles'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.customer_auth_mappings; result:=jsonb_set(result,ARRAY['state','customerAuth'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.order_conversations; result:=jsonb_set(result,ARRAY['state','conversations'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.chat_messages; result:=jsonb_set(result,ARRAY['state','chatMessages'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.chat_attachments; result:=jsonb_set(result,ARRAY['state','chatAttachments'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.order_internal_notes; result:=jsonb_set(result,ARRAY['state','internalNotes'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.payment_verifications; result:=jsonb_set(result,ARRAY['state','paymentVerifications'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.payment_verification_jobs; result:=jsonb_set(result,ARRAY['state','paymentJobs'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.payment_status_history; result:=jsonb_set(result,ARRAY['state','paymentHistory'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.order_deliveries; result:=jsonb_set(result,ARRAY['state','deliveries'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.user_notifications; result:=jsonb_set(result,ARRAY['state','notifications'],rows);
SELECT coalesce(jsonb_agg(data ORDER BY data->>'createdAt',id),'[]'::jsonb) INTO rows FROM public.chat_read_cursors; result:=jsonb_set(result,ARRAY['state','chatReads'],rows);
RETURN result; END $$;
CREATE FUNCTION public.commit_store_state(expected_revision bigint,changes jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE original jsonb; BEGIN
original:=changes-'customerProfiles'-'customerAuth'-'conversations'-'chatMessages'-'chatAttachments'-'internalNotes'-'paymentVerifications'-'paymentJobs'-'paymentHistory'-'deliveries'-'notifications'-'chatReads';
IF NOT public.manual_commit_store_state(expected_revision,original) THEN RETURN false; END IF;
IF changes ? 'customerProfiles' THEN INSERT INTO public.customer_profiles(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'customerProfiles') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE customer_profiles.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'customerAuth' THEN INSERT INTO public.customer_auth_mappings(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'customerAuth') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE customer_auth_mappings.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'conversations' THEN INSERT INTO public.order_conversations(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'conversations') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE order_conversations.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'chatMessages' THEN INSERT INTO public.chat_messages(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'chatMessages') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE chat_messages.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'chatAttachments' THEN INSERT INTO public.chat_attachments(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'chatAttachments') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE chat_attachments.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'internalNotes' THEN INSERT INTO public.order_internal_notes(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'internalNotes') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE order_internal_notes.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'paymentVerifications' THEN INSERT INTO public.payment_verifications(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'paymentVerifications') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE payment_verifications.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'paymentJobs' THEN INSERT INTO public.payment_verification_jobs(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'paymentJobs') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE payment_verification_jobs.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'paymentHistory' THEN INSERT INTO public.payment_status_history(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'paymentHistory') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE payment_status_history.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'deliveries' THEN INSERT INTO public.order_deliveries(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'deliveries') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE order_deliveries.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'notifications' THEN INSERT INTO public.user_notifications(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'notifications') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE user_notifications.data IS DISTINCT FROM excluded.data; END IF;
IF changes ? 'chatReads' THEN INSERT INTO public.chat_read_cursors(id,data) SELECT v->>'id',v FROM jsonb_array_elements(changes->'chatReads') v ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE chat_read_cursors.data IS DISTINCT FROM excluded.data; END IF;
RETURN true; END $$;
REVOKE ALL ON FUNCTION public.read_store_state(),public.commit_store_state(bigint,jsonb),public.manual_read_store_state(),public.manual_commit_store_state(bigint,jsonb) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_store_state(),public.commit_store_state(bigint,jsonb) TO service_role;
UPDATE public.store_meta SET settings='{"customerEmailRequired":false,"chatAllowClosedReplies":false}'::jsonb||settings;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types) VALUES('order-private','order-private',false,5242880,ARRAY['image/webp']) ON CONFLICT(id) DO NOTHING;
-- No direct storage grants. Authenticated application endpoints authorize each attachment before streaming.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
   ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages,public.order_conversations,public.user_notifications;
 END IF;
END $$;
