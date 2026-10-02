-- Order chats are available for questions before payment; delivery stays gated.
update public.order_conversations
set data = jsonb_set(data, '{status}', '"OPEN"'::jsonb)
where data->>'orderId' is not null and data->>'status' = 'LOCKED';
