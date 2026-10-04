-- Private Realtime channels for the order chat.
--
-- The browser used to join the PUBLIC broadcast channel "order-chat-<id>": anyone
-- who knew a conversation id and the public anon key could send fake "typing" or
-- "new_message" events to it. The client now joins it as a PRIVATE channel, and
-- these policies on realtime.messages only let the conversation's customer and
-- staff receive (SELECT) or send (INSERT) broadcasts on it.
--
-- Message rows themselves were already protected by table RLS; this only
-- secures the broadcast side. If these policies are missing or the client has
-- no session, the private join fails and the chat keeps working through the row
-- subscription and polling (typing indicators are simply not shown).
--
-- realtime.messages exists on Supabase only; skip silently elsewhere (tests,
-- plain Postgres).
DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NULL THEN
    RAISE NOTICE 'realtime.messages not found; skipping private chat policies';
    RETURN;
  END IF;
  EXECUTE 'DROP POLICY IF EXISTS order_chat_broadcast_read ON realtime.messages';
  EXECUTE 'DROP POLICY IF EXISTS order_chat_broadcast_write ON realtime.messages';
  -- Topic is "order-chat-" (11 characters) followed by the conversation id.
  EXECUTE $p$
    CREATE POLICY order_chat_broadcast_read ON realtime.messages
    FOR SELECT TO authenticated
    USING (
      realtime.messages.extension = 'broadcast'
      AND (SELECT realtime.topic()) LIKE 'order-chat-%'
      AND public.portal_conversation_access(substring((SELECT realtime.topic()) from 12))
    )
  $p$;
  EXECUTE $p$
    CREATE POLICY order_chat_broadcast_write ON realtime.messages
    FOR INSERT TO authenticated
    WITH CHECK (
      realtime.messages.extension = 'broadcast'
      AND (SELECT realtime.topic()) LIKE 'order-chat-%'
      AND public.portal_conversation_access(substring((SELECT realtime.topic()) from 12))
    )
  $p$;
END $$;
