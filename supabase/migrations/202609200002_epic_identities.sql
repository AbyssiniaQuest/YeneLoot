-- Normalized gaming identities and seller operations. Existing order/catalog data stays intact.
CREATE TABLE public.gaming_identity_platforms ("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"updatedAt" text NOT NULL,
"code" text NOT NULL,
"name" text NOT NULL,
"icon" text NOT NULL,
"placeholder" text NOT NULL,
"isEnabled" boolean NOT NULL,
"sortOrder" integer NOT NULL);
ALTER TABLE public.gaming_identity_platforms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.gaming_identity_platforms FROM anon,authenticated;
GRANT SELECT ON public.gaming_identity_platforms TO authenticated;
GRANT ALL ON public.gaming_identity_platforms TO service_role;
CREATE POLICY staff_read ON public.gaming_identity_platforms FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER','CATALOG_MANAGER']));
CREATE TABLE public.seller_epic_accounts ("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"updatedAt" text NOT NULL,
"label" text NOT NULL,
"displayName" text NOT NULL,
"status" text NOT NULL,
"accountReference" text,
"lastCheckedAt" text,
"region" text,
"notes" text,
"isEnabled" boolean NOT NULL,
"isActive" boolean NOT NULL,
"isPrimary" boolean NOT NULL,
"acceptNewOrders" boolean NOT NULL,
"priority" integer NOT NULL);
ALTER TABLE public.seller_epic_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.seller_epic_accounts FROM anon,authenticated;
GRANT SELECT ON public.seller_epic_accounts TO authenticated;
GRANT ALL ON public.seller_epic_accounts TO service_role;
CREATE POLICY staff_read ON public.seller_epic_accounts FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER','CATALOG_MANAGER']));
CREATE TABLE public.product_requirement_configs ("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"updatedAt" text NOT NULL,
"requireEpicUsername" boolean NOT NULL,
"allowPlayStationUsername" boolean NOT NULL,
"allowXboxUsername" boolean NOT NULL,
"allowNintendoUsername" boolean NOT NULL,
"allowAdditionalPlatformIdentities" boolean NOT NULL,
"requireFriendRequest" boolean NOT NULL,
"requireFriendshipWait" boolean NOT NULL,
"requireTelegramUsername" boolean NOT NULL,
"showGiftingWarning" boolean NOT NULL,
"name" text NOT NULL,
"productType" text NOT NULL,
"fulfillmentMode" text,
"productId" text,
"isEnabled" boolean NOT NULL);
ALTER TABLE public.product_requirement_configs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.product_requirement_configs FROM anon,authenticated;
GRANT SELECT ON public.product_requirement_configs TO authenticated;
GRANT ALL ON public.product_requirement_configs TO service_role;
CREATE POLICY staff_read ON public.product_requirement_configs FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER','CATALOG_MANAGER']));
CREATE TABLE public.order_gaming_identities ("id" text PRIMARY KEY NOT NULL,
"username" text NOT NULL,
"platformNameSnapshot" text NOT NULL,
"createdAt" text NOT NULL,
"customPlatformName" text,
"isPrimary" boolean NOT NULL,
"orderId" text NOT NULL REFERENCES public.orders(id) DEFERRABLE INITIALLY DEFERRED,
"platformId" text NOT NULL REFERENCES public.gaming_identity_platforms(id) DEFERRABLE INITIALLY DEFERRED);
ALTER TABLE public.order_gaming_identities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_gaming_identities FROM anon,authenticated;
GRANT SELECT ON public.order_gaming_identities TO authenticated;
GRANT ALL ON public.order_gaming_identities TO service_role;
CREATE POLICY staff_read ON public.order_gaming_identities FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE INDEX order_gaming_identities_order_idx ON public.order_gaming_identities("orderId");
CREATE TABLE public.order_requirement_snapshots ("id" text PRIMARY KEY NOT NULL,
"identityConfirmedAt" text NOT NULL,
"createdAt" text NOT NULL,
"requireEpicUsername" boolean NOT NULL,
"allowPlayStationUsername" boolean NOT NULL,
"allowXboxUsername" boolean NOT NULL,
"allowNintendoUsername" boolean NOT NULL,
"allowAdditionalPlatformIdentities" boolean NOT NULL,
"requireFriendRequest" boolean NOT NULL,
"requireFriendshipWait" boolean NOT NULL,
"requireTelegramUsername" boolean NOT NULL,
"showGiftingWarning" boolean NOT NULL,
"friendshipWaitHours" double precision NOT NULL,
"orderId" text NOT NULL REFERENCES public.orders(id) DEFERRABLE INITIALLY DEFERRED,
"configId" text REFERENCES public.product_requirement_configs(id) DEFERRABLE INITIALLY DEFERRED,
"suggestedSellerAccountId" text REFERENCES public.seller_epic_accounts(id) DEFERRABLE INITIALLY DEFERRED);
ALTER TABLE public.order_requirement_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_requirement_snapshots FROM anon,authenticated;
GRANT SELECT ON public.order_requirement_snapshots TO authenticated;
GRANT ALL ON public.order_requirement_snapshots TO service_role;
CREATE POLICY staff_read ON public.order_requirement_snapshots FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE INDEX order_requirement_snapshots_order_idx ON public.order_requirement_snapshots("orderId");
CREATE TABLE public.seller_account_assignment_history ("id" text PRIMARY KEY NOT NULL,
"reason" text NOT NULL,
"createdAt" text NOT NULL,
"changedByAdminId" text,
"orderId" text NOT NULL REFERENCES public.orders(id) DEFERRABLE INITIALLY DEFERRED,
"previousSellerAccountId" text REFERENCES public.seller_epic_accounts(id) DEFERRABLE INITIALLY DEFERRED,
"newSellerAccountId" text NOT NULL REFERENCES public.seller_epic_accounts(id) DEFERRABLE INITIALLY DEFERRED);
ALTER TABLE public.seller_account_assignment_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.seller_account_assignment_history FROM anon,authenticated;
GRANT SELECT ON public.seller_account_assignment_history TO authenticated;
GRANT ALL ON public.seller_account_assignment_history TO service_role;
CREATE POLICY staff_read ON public.seller_account_assignment_history FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE INDEX seller_account_assignment_history_order_idx ON public.seller_account_assignment_history("orderId");
CREATE TABLE public.epic_friendship_requests ("id" text PRIMARY KEY NOT NULL,
"createdAt" text NOT NULL,
"updatedAt" text NOT NULL,
"customerEpicUsernameSnapshot" text NOT NULL,
"sellerDisplayNameSnapshot" text NOT NULL,
"status" text NOT NULL,
"sentAt" text,
"estimatedEligibleAt" text,
"verifiedAt" text,
"orderId" text NOT NULL REFERENCES public.orders(id) DEFERRABLE INITIALLY DEFERRED,
"sellerEpicAccountId" text NOT NULL REFERENCES public.seller_epic_accounts(id) DEFERRABLE INITIALLY DEFERRED);
ALTER TABLE public.epic_friendship_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.epic_friendship_requests FROM anon,authenticated;
GRANT SELECT ON public.epic_friendship_requests TO authenticated;
GRANT ALL ON public.epic_friendship_requests TO service_role;
CREATE POLICY staff_read ON public.epic_friendship_requests FOR SELECT TO authenticated USING(public.staff_role()=ANY(ARRAY['SUPER_ADMIN','ADMIN','ORDER_MANAGER']));
CREATE INDEX epic_friendship_requests_order_idx ON public.epic_friendship_requests("orderId");
CREATE UNIQUE INDEX identity_platform_code ON public.gaming_identity_platforms(code);
CREATE UNIQUE INDEX order_identity_platform ON public.order_gaming_identities("orderId","platformId");
CREATE UNIQUE INDEX order_requirement_order ON public.order_requirement_snapshots("orderId");
CREATE UNIQUE INDEX active_order_friendship ON public.epic_friendship_requests("orderId") WHERE status<>'REPLACED';
CREATE INDEX order_identity_username ON public.order_gaming_identities(lower(username));
CREATE INDEX friendship_seller_name ON public.epic_friendship_requests(lower("sellerDisplayNameSnapshot"));
UPDATE public.store_meta SET settings='{"sellerAssignmentMode":"MANUAL","purchaseNoticeTitle":"Before You Order","purchaseNoticeBody":"Enter your Epic Games display name exactly as it appears on your account. Add any different PlayStation, Xbox, Nintendo or other linked usernames you know so we can identify the right account.\n\nFor gifting, you may need to add the specific YeneLoot Epic account assigned to your order and wait {{hours}} hours. Finishing the waiting period does not guarantee delivery. Availability, existing ownership, region, Epic restrictions and seller-account limitations can affect fulfillment. YeneLoot confirms each order manually.\n\nNever share any gaming or email password, 2FA code or backup code on this website.","epicNameHelp":"Enter your Epic Games display name exactly as it appears on your Epic account.","linkedNamesDisclaimer":"Providing a PlayStation/Xbox username does not replace your Epic Games display name for Epic/Fortnite gifting.","identityConfirmationText":"I confirm that the usernames above are correct and belong to the account that should receive this order.","friendInstructions":"1. Copy the Epic username shown below.\n2. Open Epic Games or Fortnite.\n3. Send a friend request to this exact account.\n4. Return to this order page.\n5. Confirm that you sent the request and enter when you sent it.","friendRequestConfirmationText":"I have sent a friend request to the Epic account shown above.","giftConfirmationText":"I understand that Epic/Fortnite gifting may require a friendship waiting period and that the order cannot be fulfilled until the account is eligible.","giftProductNotice":"Epic/Fortnite gifting requirement: you may need to add our assigned Epic account and wait {{hours}} hours before eligible delivery. We confirm eligibility manually.","friendWaitingMessage":"Your friend request to {{seller}} has been recorded. Estimated eligibility: {{date}}. The configured waiting period is {{hours}} hours. YeneLoot will manually verify eligibility and availability before fulfillment; this is not a promised delivery time.","manualAssignmentMessage":"Your order is saved. Contact our team with your order number. We will check availability and assign one Epic account for you to add. Return to this order page for the exact username and next steps. Please wait for our confirmation before paying."}'::jsonb || settings;
INSERT INTO public.gaming_identity_platforms SELECT * FROM jsonb_populate_recordset(null::public.gaming_identity_platforms,'[{"id":"identity-epic","code":"EPIC","name":"Epic Games","placeholder":"ExampleEpicName","icon":"gamepad","isEnabled":true,"sortOrder":0,"createdAt":"2026-09-20T00:00:00.000Z","updatedAt":"2026-09-20T00:00:00.000Z"},{"id":"identity-playstation","code":"PLAYSTATION","name":"PlayStation / PSN","placeholder":"ExamplePSNName","icon":"gamepad","isEnabled":true,"sortOrder":1,"createdAt":"2026-09-20T00:00:00.000Z","updatedAt":"2026-09-20T00:00:00.000Z"},{"id":"identity-xbox","code":"XBOX","name":"Xbox / Gamertag","placeholder":"ExampleGamertag","icon":"gamepad","isEnabled":true,"sortOrder":2,"createdAt":"2026-09-20T00:00:00.000Z","updatedAt":"2026-09-20T00:00:00.000Z"},{"id":"identity-nintendo","code":"NINTENDO","name":"Nintendo","placeholder":"ExampleNintendoName","icon":"gamepad","isEnabled":true,"sortOrder":3,"createdAt":"2026-09-20T00:00:00.000Z","updatedAt":"2026-09-20T00:00:00.000Z"},{"id":"identity-steam","code":"STEAM","name":"Steam","placeholder":"ExampleSteamName","icon":"gamepad","isEnabled":true,"sortOrder":4,"createdAt":"2026-09-20T00:00:00.000Z","updatedAt":"2026-09-20T00:00:00.000Z"},{"id":"identity-other","code":"OTHER","name":"Other","placeholder":"ExampleUsername","icon":"gamepad","isEnabled":true,"sortOrder":5,"createdAt":"2026-09-20T00:00:00.000Z","updatedAt":"2026-09-20T00:00:00.000Z"}]'::jsonb);
INSERT INTO public.product_requirement_configs SELECT * FROM jsonb_populate_recordset(null::public.product_requirement_configs,'[{"requireEpicUsername":true,"allowPlayStationUsername":true,"allowXboxUsername":true,"allowNintendoUsername":true,"allowAdditionalPlatformIdentities":true,"requireFriendRequest":false,"requireFriendshipWait":false,"requireTelegramUsername":true,"showGiftingWarning":false,"id":"requirements-epic","name":"Epic products","productType":"ALL","fulfillmentMode":null,"productId":null,"isEnabled":true,"createdAt":"2026-09-20T00:00:00.000Z","updatedAt":"2026-09-20T00:00:00.000Z"},{"requireEpicUsername":true,"allowPlayStationUsername":true,"allowXboxUsername":true,"allowNintendoUsername":true,"allowAdditionalPlatformIdentities":true,"requireFriendRequest":true,"requireFriendshipWait":true,"requireTelegramUsername":true,"showGiftingWarning":true,"id":"requirements-gifts","name":"Epic and Fortnite gifting","productType":"ALL","fulfillmentMode":"EPIC_GIFT","productId":null,"isEnabled":true,"createdAt":"2026-09-20T00:00:00.000Z","updatedAt":"2026-09-20T00:00:00.000Z"}]'::jsonb);
-- Convert existing sellers without replacing their IDs or changing existing assignments.
INSERT INTO public.seller_epic_accounts SELECT (jsonb_populate_record(null::public.seller_epic_accounts,
jsonb_build_object('accountReference',null,'lastCheckedAt',null,'isEnabled',coalesce((data->>'isActive')::boolean,true),'isPrimary',false,'priority',100,'status',case when (data->>'isActive')::boolean then 'ACTIVE' else 'DISABLED' end,'acceptNewOrders',true) || data)).* FROM public.seller_accounts;
INSERT INTO public.order_gaming_identities(id,"orderId","platformId","username","platformNameSnapshot","customPlatformName","isPrimary","createdAt")
SELECT 'identity-'||id,id,'identity-epic',data->>'epicUsername','Epic Games',null,true,data->>'createdAt' FROM public.orders WHERE coalesce(data->>'epicUsername','')<>'';
INSERT INTO public.order_requirement_snapshots SELECT (jsonb_populate_record(null::public.order_requirement_snapshots,
'{"requireEpicUsername":true,"allowPlayStationUsername":true,"allowXboxUsername":true,"allowNintendoUsername":true,"allowAdditionalPlatformIdentities":true,"requireFriendRequest":false,"requireFriendshipWait":false,"requireTelegramUsername":true,"showGiftingWarning":false}'::jsonb || jsonb_build_object('id','requirements-'||o.id,'orderId',o.id,'configId',null,'friendshipWaitHours',coalesce((m.settings->>'friendshipWaitHours')::numeric,48),'suggestedSellerAccountId',o.data->'sellerAccountId','identityConfirmedAt',o.data->>'createdAt','createdAt',o.data->>'createdAt','requireFriendRequest',o.data->>'fulfillmentMode'='EPIC_GIFT','requireFriendshipWait',o.data->>'fulfillmentMode'='EPIC_GIFT','showGiftingWarning',o.data->>'fulfillmentMode'='EPIC_GIFT'))).* FROM public.orders o CROSS JOIN public.store_meta m;
INSERT INTO public.epic_friendship_requests(id,"orderId","sellerEpicAccountId","customerEpicUsernameSnapshot","sellerDisplayNameSnapshot","sentAt","estimatedEligibleAt","verifiedAt",status,"createdAt","updatedAt")
SELECT 'friendship-'||o.id,o.id,a.id,o.data->>'epicUsername',a."displayName",o.data->>'friendRequestSentAt',o.data->>'estimatedEligibilityAt',o.data->>'friendshipVerifiedAt',case when o.data->>'friendshipVerifiedAt' is not null then 'VERIFIED' when o.data->>'friendRequestSentAt' is not null then 'WAITING' else 'NOT_SENT' end,o.data->>'createdAt',o.data->>'updatedAt' FROM public.orders o JOIN public.seller_epic_accounts a ON a.id=o.data->>'sellerAccountId';
INSERT INTO public.seller_account_assignment_history(id,"orderId","previousSellerAccountId","newSellerAccountId","changedByAdminId",reason,"createdAt")
SELECT 'assignment-'||"orderId","orderId",null,"sellerEpicAccountId",null,'Migrated existing assignment',"createdAt" FROM public.epic_friendship_requests;
ALTER FUNCTION public.read_store_state() RENAME TO legacy_read_store_state;
ALTER FUNCTION public.commit_store_state(bigint,jsonb) RENAME TO legacy_commit_store_state;
CREATE FUNCTION public.read_store_state() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result jsonb;rows jsonb;BEGIN
 PERFORM id FROM public.store_meta WHERE id=true FOR SHARE;
 result:=public.legacy_read_store_state();
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.gaming_identity_platforms t; result:=jsonb_set(result,ARRAY['state','identityPlatforms'],rows);
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.seller_epic_accounts t; result:=jsonb_set(result,ARRAY['state','sellerAccounts'],rows);
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.product_requirement_configs t; result:=jsonb_set(result,ARRAY['state','requirementConfigs'],rows);
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.order_gaming_identities t; result:=jsonb_set(result,ARRAY['state','gamingIdentities'],rows);
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.order_requirement_snapshots t; result:=jsonb_set(result,ARRAY['state','orderRequirements'],rows);
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.seller_account_assignment_history t; result:=jsonb_set(result,ARRAY['state','sellerAssignments'],rows);
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY "createdAt",id),'[]'::jsonb) INTO rows FROM public.epic_friendship_requests t; result:=jsonb_set(result,ARRAY['state','friendshipRequests'],rows);
RETURN result;END $$;
CREATE FUNCTION public.commit_store_state(expected_revision bigint,changes jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE original jsonb;BEGIN
 original:=changes-'identityPlatforms'-'sellerAccounts'-'requirementConfigs'-'gamingIdentities'-'orderRequirements'-'sellerAssignments'-'friendshipRequests';
 IF NOT public.legacy_commit_store_state(expected_revision,original) THEN RETURN false;END IF;
IF changes ? 'identityPlatforms' THEN INSERT INTO public.gaming_identity_platforms SELECT * FROM jsonb_populate_recordset(null::public.gaming_identity_platforms,changes->'identityPlatforms') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","code"=excluded."code","name"=excluded."name","icon"=excluded."icon","placeholder"=excluded."placeholder","isEnabled"=excluded."isEnabled","sortOrder"=excluded."sortOrder" WHERE to_jsonb(gaming_identity_platforms) IS DISTINCT FROM to_jsonb(excluded); END IF;
IF changes ? 'sellerAccounts' THEN INSERT INTO public.seller_epic_accounts SELECT * FROM jsonb_populate_recordset(null::public.seller_epic_accounts,changes->'sellerAccounts') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","label"=excluded."label","displayName"=excluded."displayName","status"=excluded."status","accountReference"=excluded."accountReference","lastCheckedAt"=excluded."lastCheckedAt","region"=excluded."region","notes"=excluded."notes","isEnabled"=excluded."isEnabled","isActive"=excluded."isActive","isPrimary"=excluded."isPrimary","acceptNewOrders"=excluded."acceptNewOrders","priority"=excluded."priority" WHERE to_jsonb(seller_epic_accounts) IS DISTINCT FROM to_jsonb(excluded); END IF;
IF changes ? 'requirementConfigs' THEN INSERT INTO public.product_requirement_configs SELECT * FROM jsonb_populate_recordset(null::public.product_requirement_configs,changes->'requirementConfigs') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","requireEpicUsername"=excluded."requireEpicUsername","allowPlayStationUsername"=excluded."allowPlayStationUsername","allowXboxUsername"=excluded."allowXboxUsername","allowNintendoUsername"=excluded."allowNintendoUsername","allowAdditionalPlatformIdentities"=excluded."allowAdditionalPlatformIdentities","requireFriendRequest"=excluded."requireFriendRequest","requireFriendshipWait"=excluded."requireFriendshipWait","requireTelegramUsername"=excluded."requireTelegramUsername","showGiftingWarning"=excluded."showGiftingWarning","name"=excluded."name","productType"=excluded."productType","fulfillmentMode"=excluded."fulfillmentMode","productId"=excluded."productId","isEnabled"=excluded."isEnabled" WHERE to_jsonb(product_requirement_configs) IS DISTINCT FROM to_jsonb(excluded); END IF;
IF changes ? 'gamingIdentities' THEN INSERT INTO public.order_gaming_identities SELECT * FROM jsonb_populate_recordset(null::public.order_gaming_identities,changes->'gamingIdentities') ON CONFLICT(id) DO UPDATE SET "username"=excluded."username","platformNameSnapshot"=excluded."platformNameSnapshot","createdAt"=excluded."createdAt","customPlatformName"=excluded."customPlatformName","isPrimary"=excluded."isPrimary","orderId"=excluded."orderId","platformId"=excluded."platformId" WHERE to_jsonb(order_gaming_identities) IS DISTINCT FROM to_jsonb(excluded); END IF;
IF changes ? 'orderRequirements' THEN INSERT INTO public.order_requirement_snapshots SELECT * FROM jsonb_populate_recordset(null::public.order_requirement_snapshots,changes->'orderRequirements') ON CONFLICT(id) DO UPDATE SET "identityConfirmedAt"=excluded."identityConfirmedAt","createdAt"=excluded."createdAt","requireEpicUsername"=excluded."requireEpicUsername","allowPlayStationUsername"=excluded."allowPlayStationUsername","allowXboxUsername"=excluded."allowXboxUsername","allowNintendoUsername"=excluded."allowNintendoUsername","allowAdditionalPlatformIdentities"=excluded."allowAdditionalPlatformIdentities","requireFriendRequest"=excluded."requireFriendRequest","requireFriendshipWait"=excluded."requireFriendshipWait","requireTelegramUsername"=excluded."requireTelegramUsername","showGiftingWarning"=excluded."showGiftingWarning","friendshipWaitHours"=excluded."friendshipWaitHours","orderId"=excluded."orderId","configId"=excluded."configId","suggestedSellerAccountId"=excluded."suggestedSellerAccountId" WHERE to_jsonb(order_requirement_snapshots) IS DISTINCT FROM to_jsonb(excluded); END IF;
IF changes ? 'sellerAssignments' THEN INSERT INTO public.seller_account_assignment_history SELECT * FROM jsonb_populate_recordset(null::public.seller_account_assignment_history,changes->'sellerAssignments') ON CONFLICT(id) DO UPDATE SET "reason"=excluded."reason","createdAt"=excluded."createdAt","changedByAdminId"=excluded."changedByAdminId","orderId"=excluded."orderId","previousSellerAccountId"=excluded."previousSellerAccountId","newSellerAccountId"=excluded."newSellerAccountId" WHERE to_jsonb(seller_account_assignment_history) IS DISTINCT FROM to_jsonb(excluded); END IF;
IF changes ? 'friendshipRequests' THEN INSERT INTO public.epic_friendship_requests SELECT * FROM jsonb_populate_recordset(null::public.epic_friendship_requests,changes->'friendshipRequests') ON CONFLICT(id) DO UPDATE SET "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","customerEpicUsernameSnapshot"=excluded."customerEpicUsernameSnapshot","sellerDisplayNameSnapshot"=excluded."sellerDisplayNameSnapshot","status"=excluded."status","sentAt"=excluded."sentAt","estimatedEligibleAt"=excluded."estimatedEligibleAt","verifiedAt"=excluded."verifiedAt","orderId"=excluded."orderId","sellerEpicAccountId"=excluded."sellerEpicAccountId" WHERE to_jsonb(epic_friendship_requests) IS DISTINCT FROM to_jsonb(excluded); END IF;
IF changes ? 'friendshipRequests' THEN DELETE FROM public.epic_friendship_requests WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'friendshipRequests') x); END IF;
IF changes ? 'sellerAssignments' THEN DELETE FROM public.seller_account_assignment_history WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'sellerAssignments') x); END IF;
IF changes ? 'orderRequirements' THEN DELETE FROM public.order_requirement_snapshots WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'orderRequirements') x); END IF;
IF changes ? 'gamingIdentities' THEN DELETE FROM public.order_gaming_identities WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'gamingIdentities') x); END IF;
IF changes ? 'requirementConfigs' THEN DELETE FROM public.product_requirement_configs WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'requirementConfigs') x); END IF;
IF changes ? 'sellerAccounts' THEN DELETE FROM public.seller_epic_accounts WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'sellerAccounts') x); END IF;
IF changes ? 'identityPlatforms' THEN DELETE FROM public.gaming_identity_platforms WHERE id NOT IN (SELECT x->>'id' FROM jsonb_array_elements(changes->'identityPlatforms') x); END IF;
RETURN true;END $$;
REVOKE ALL ON FUNCTION public.read_store_state(),public.commit_store_state(bigint,jsonb),public.legacy_read_store_state(),public.legacy_commit_store_state(bigint,jsonb) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.read_store_state(),public.commit_store_state(bigint,jsonb) TO service_role;
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON public.order_gaming_identities FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON public.order_requirement_snapshots FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
CREATE TRIGGER immutable_history BEFORE UPDATE OR DELETE ON public.seller_account_assignment_history FOR EACH ROW EXECUTE FUNCTION public.prevent_history_edits();
