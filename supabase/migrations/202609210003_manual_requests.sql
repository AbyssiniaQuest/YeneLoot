-- Availability approval, multi-item requests and manually reconfirmed returning friendships.
CREATE TABLE public.order_availability_approvals("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"updatedAt" text NOT NULL,
"orderId" text NOT NULL REFERENCES public.orders(id) DEFERRABLE INITIALLY DEFERRED,
"status" text NOT NULL,
"note" text NOT NULL,
"approvedAt" text,
"expiresAt" text,
"adminId" text);
ALTER TABLE public.order_availability_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_availability_approvals FROM anon,authenticated;
GRANT SELECT ON public.order_availability_approvals TO authenticated;
GRANT ALL ON public.order_availability_approvals TO service_role;
CREATE POLICY staff_read ON public.order_availability_approvals FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE TABLE public.purchase_requests("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"updatedAt" text NOT NULL,
"requestNumber" text NOT NULL,
"idempotencyKey" text NOT NULL,
"accessTokenHash" text NOT NULL,
"totalEtbSnapshot" double precision NOT NULL);
ALTER TABLE public.purchase_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchase_requests FROM anon,authenticated;
GRANT SELECT ON public.purchase_requests TO authenticated;
GRANT ALL ON public.purchase_requests TO service_role;
CREATE POLICY staff_read ON public.purchase_requests FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE TABLE public.purchase_request_items("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"orderId" text NOT NULL REFERENCES public.orders(id) DEFERRABLE INITIALLY DEFERRED,
"requestId" text NOT NULL REFERENCES public.purchase_requests(id) DEFERRABLE INITIALLY DEFERRED,
"position" integer NOT NULL);
ALTER TABLE public.purchase_request_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchase_request_items FROM anon,authenticated;
GRANT SELECT ON public.purchase_request_items TO authenticated;
GRANT ALL ON public.purchase_request_items TO service_role;
CREATE POLICY staff_read ON public.purchase_request_items FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE TABLE public.customer_gaming_accounts("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"updatedAt" text NOT NULL,
"identityKey" text NOT NULL,
"epicDisplayName" text NOT NULL,
"region" text);
ALTER TABLE public.customer_gaming_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_gaming_accounts FROM anon,authenticated;
GRANT SELECT ON public.customer_gaming_accounts TO authenticated;
GRANT ALL ON public.customer_gaming_accounts TO service_role;
CREATE POLICY staff_read ON public.customer_gaming_accounts FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE TABLE public.verified_epic_friendships("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"updatedAt" text NOT NULL,
"customerAccountId" text NOT NULL REFERENCES public.customer_gaming_accounts(id) DEFERRABLE INITIALLY DEFERRED,
"sellerEpicAccountId" text NOT NULL REFERENCES public.seller_epic_accounts(id) DEFERRABLE INITIALLY DEFERRED,
"sourceOrderId" text NOT NULL REFERENCES public.orders(id) DEFERRABLE INITIALLY DEFERRED,
"customerEpicUsernameSnapshot" text NOT NULL,
"sellerDisplayNameSnapshot" text NOT NULL,
"friendshipSince" text NOT NULL,
"verifiedAt" text NOT NULL,
"verifiedByAdminId" text NOT NULL,
"status" text NOT NULL,
"note" text NOT NULL);
ALTER TABLE public.verified_epic_friendships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.verified_epic_friendships FROM anon,authenticated;
GRANT SELECT ON public.verified_epic_friendships TO authenticated;
GRANT ALL ON public.verified_epic_friendships TO service_role;
CREATE POLICY staff_read ON public.verified_epic_friendships FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE TABLE public.order_friendship_reuses("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"adminId" text NOT NULL,
"orderId" text NOT NULL REFERENCES public.orders(id) DEFERRABLE INITIALLY DEFERRED,
"relationshipId" text NOT NULL REFERENCES public.verified_epic_friendships(id) DEFERRABLE INITIALLY DEFERRED);
ALTER TABLE public.order_friendship_reuses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_friendship_reuses FROM anon,authenticated;
GRANT SELECT ON public.order_friendship_reuses TO authenticated;
GRANT ALL ON public.order_friendship_reuses TO service_role;
CREATE POLICY staff_read ON public.order_friendship_reuses FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE UNIQUE INDEX approval_order ON public.order_availability_approvals("orderId");
CREATE UNIQUE INDEX request_number ON public.purchase_requests("requestNumber");
CREATE UNIQUE INDEX request_idempotency ON public.purchase_requests("idempotencyKey");
CREATE UNIQUE INDEX request_item_order ON public.purchase_request_items("orderId");
CREATE INDEX request_item_parent ON public.purchase_request_items("requestId");
CREATE UNIQUE INDEX customer_identity_key ON public.customer_gaming_accounts("identityKey");
CREATE UNIQUE INDEX verified_friendship_pair ON public.verified_epic_friendships("customerAccountId","sellerEpicAccountId");
UPDATE public.store_meta SET settings='{"approvalValidityHours":24,"approvalPendingText":"Your request is saved. Contact us to confirm availability and delivery. Please wait for approval before paying.","approvalApprovedText":"Availability has been checked. Complete any account requirements below, then follow the payment instructions. Our team checks each payment before delivery.","cartIntroText":"One request, one conversation. Add the products you want, enter your gaming details once, and we will confirm availability before you pay."}'::jsonb||settings;
INSERT INTO public.order_availability_approvals(id,"orderId",status,"approvedAt","expiresAt","adminId",note,"createdAt","updatedAt") SELECT 'approval-'||id,id,CASE WHEN data->>'paymentStatus' IN ('VERIFIED','REFUNDED') OR data->>'completedAt' IS NOT NULL THEN 'APPROVED' ELSE 'PENDING' END,CASE WHEN data->>'paymentStatus' IN ('VERIFIED','REFUNDED') OR data->>'completedAt' IS NOT NULL THEN data->>'updatedAt' ELSE NULL END,NULL,NULL,'Migrated existing order',data->>'createdAt',data->>'updatedAt' FROM public.orders;
INSERT INTO public.customer_gaming_accounts(id,"identityKey","epicDisplayName",region,"createdAt","updatedAt") SELECT DISTINCT ON (lower(trim(f."customerEpicUsernameSnapshot"))||'|'||coalesce(upper(o.data->>'customerRegion'),'UNSPECIFIED')) 'customer-'||f.id,lower(trim(f."customerEpicUsernameSnapshot"))||'|'||coalesce(upper(o.data->>'customerRegion'),'UNSPECIFIED'),f."customerEpicUsernameSnapshot",o.data->>'customerRegion',f."createdAt",f."updatedAt" FROM public.epic_friendship_requests f JOIN public.orders o ON o.id=f."orderId" WHERE f.status='VERIFIED' AND f."sentAt" IS NOT NULL;
INSERT INTO public.verified_epic_friendships(id,"customerAccountId","sellerEpicAccountId","customerEpicUsernameSnapshot","sellerDisplayNameSnapshot","friendshipSince","verifiedAt","verifiedByAdminId","sourceOrderId",status,note,"createdAt","updatedAt") SELECT DISTINCT ON (c.id,f."sellerEpicAccountId") 'relationship-'||f.id,c.id,f."sellerEpicAccountId",f."customerEpicUsernameSnapshot",f."sellerDisplayNameSnapshot",f."sentAt",f."verifiedAt",'migration',f."orderId",'ACTIVE','Imported existing manual verification; reconfirm before reuse',f."createdAt",f."updatedAt" FROM public.epic_friendship_requests f JOIN public.orders o ON o.id=f."orderId" JOIN public.customer_gaming_accounts c ON c."identityKey"=lower(trim(f."customerEpicUsernameSnapshot"))||'|'||coalesce(upper(o.data->>'customerRegion'),'UNSPECIFIED') WHERE f.status='VERIFIED' AND f."sentAt" IS NOT NULL ORDER BY c.id,f."sellerEpicAccountId",f."verifiedAt" DESC;
ALTER FUNCTION public.read_store_state() RENAME TO epic_read_store_state;
ALTER FUNCTION public.commit_store_state(bigint,jsonb) RENAME TO epic_commit_store_state;
CREATE FUNCTION public.read_store_state() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE result jsonb;rows jsonb;BEGIN PERFORM id FROM public.store_meta WHERE id=true FOR SHARE;result:=public.epic_read_store_state();
SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.order_availability_approvals t;result:=jsonb_set(result,ARRAY['state','orderApprovals'],rows);
SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.purchase_requests t;result:=jsonb_set(result,ARRAY['state','purchaseRequests'],rows);
SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.purchase_request_items t;result:=jsonb_set(result,ARRAY['state','requestItems'],rows);
SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.customer_gaming_accounts t;result:=jsonb_set(result,ARRAY['state','customerAccounts'],rows);
SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.verified_epic_friendships t;result:=jsonb_set(result,ARRAY['state','verifiedFriendships'],rows);
SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.order_friendship_reuses t;result:=jsonb_set(result,ARRAY['state','friendshipReuses'],rows);
RETURN result;END $$;
CREATE FUNCTION public.commit_store_state(expected_revision bigint,changes jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ DECLARE original jsonb;BEGIN original:=changes-'orderApprovals'-'purchaseRequests'-'requestItems'-'customerAccounts'-'verifiedFriendships'-'friendshipReuses';IF NOT public.epic_commit_store_state(expected_revision,original) THEN RETURN false;END IF;
IF changes ? 'orderApprovals' THEN INSERT INTO public.order_availability_approvals SELECT * FROM jsonb_populate_recordset(null::public.order_availability_approvals,changes->'orderApprovals') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","orderId"=excluded."orderId","status"=excluded."status","note"=excluded."note","approvedAt"=excluded."approvedAt","expiresAt"=excluded."expiresAt","adminId"=excluded."adminId" WHERE to_jsonb(order_availability_approvals) IS DISTINCT FROM to_jsonb(excluded);END IF;
IF changes ? 'purchaseRequests' THEN INSERT INTO public.purchase_requests SELECT * FROM jsonb_populate_recordset(null::public.purchase_requests,changes->'purchaseRequests') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","requestNumber"=excluded."requestNumber","idempotencyKey"=excluded."idempotencyKey","accessTokenHash"=excluded."accessTokenHash","totalEtbSnapshot"=excluded."totalEtbSnapshot" WHERE to_jsonb(purchase_requests) IS DISTINCT FROM to_jsonb(excluded);END IF;
IF changes ? 'requestItems' THEN INSERT INTO public.purchase_request_items SELECT * FROM jsonb_populate_recordset(null::public.purchase_request_items,changes->'requestItems') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","orderId"=excluded."orderId","requestId"=excluded."requestId","position"=excluded."position" WHERE to_jsonb(purchase_request_items) IS DISTINCT FROM to_jsonb(excluded);END IF;
IF changes ? 'customerAccounts' THEN INSERT INTO public.customer_gaming_accounts SELECT * FROM jsonb_populate_recordset(null::public.customer_gaming_accounts,changes->'customerAccounts') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","identityKey"=excluded."identityKey","epicDisplayName"=excluded."epicDisplayName","region"=excluded."region" WHERE to_jsonb(customer_gaming_accounts) IS DISTINCT FROM to_jsonb(excluded);END IF;
IF changes ? 'verifiedFriendships' THEN INSERT INTO public.verified_epic_friendships SELECT * FROM jsonb_populate_recordset(null::public.verified_epic_friendships,changes->'verifiedFriendships') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","customerAccountId"=excluded."customerAccountId","sellerEpicAccountId"=excluded."sellerEpicAccountId","sourceOrderId"=excluded."sourceOrderId","customerEpicUsernameSnapshot"=excluded."customerEpicUsernameSnapshot","sellerDisplayNameSnapshot"=excluded."sellerDisplayNameSnapshot","friendshipSince"=excluded."friendshipSince","verifiedAt"=excluded."verifiedAt","verifiedByAdminId"=excluded."verifiedByAdminId","status"=excluded."status","note"=excluded."note" WHERE to_jsonb(verified_epic_friendships) IS DISTINCT FROM to_jsonb(excluded);END IF;
IF changes ? 'friendshipReuses' THEN INSERT INTO public.order_friendship_reuses SELECT * FROM jsonb_populate_recordset(null::public.order_friendship_reuses,changes->'friendshipReuses') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","adminId"=excluded."adminId","orderId"=excluded."orderId","relationshipId"=excluded."relationshipId" WHERE to_jsonb(order_friendship_reuses) IS DISTINCT FROM to_jsonb(excluded);END IF;
IF changes ? 'friendshipReuses' THEN DELETE FROM public.order_friendship_reuses WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'friendshipReuses') x);END IF;
IF changes ? 'verifiedFriendships' THEN DELETE FROM public.verified_epic_friendships WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'verifiedFriendships') x);END IF;
IF changes ? 'customerAccounts' THEN DELETE FROM public.customer_gaming_accounts WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'customerAccounts') x);END IF;
IF changes ? 'requestItems' THEN DELETE FROM public.purchase_request_items WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'requestItems') x);END IF;
IF changes ? 'purchaseRequests' THEN DELETE FROM public.purchase_requests WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'purchaseRequests') x);END IF;
IF changes ? 'orderApprovals' THEN DELETE FROM public.order_availability_approvals WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'orderApprovals') x);END IF;
RETURN true;END $$;
REVOKE ALL ON FUNCTION public.read_store_state(),public.commit_store_state(bigint,jsonb),public.epic_read_store_state(),public.epic_commit_store_state(bigint,jsonb) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_store_state(),public.commit_store_state(bigint,jsonb) TO service_role;
CREATE TRIGGER immutable_request_history BEFORE UPDATE OR DELETE ON public.purchase_requests FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
CREATE TRIGGER immutable_request_history BEFORE UPDATE OR DELETE ON public.purchase_request_items FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
CREATE TRIGGER immutable_request_history BEFORE UPDATE OR DELETE ON public.order_friendship_reuses FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
