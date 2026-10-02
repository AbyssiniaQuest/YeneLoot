-- Keep a transfer reference unique within its receiving namespace, even if
-- a future writer submits different letter case or surrounding whitespace.
CREATE UNIQUE INDEX IF NOT EXISTS payment_reference_normalized
ON public.payment_verifications (
  upper(btrim(data->>'provider')),
  upper(btrim(data->>'transactionReference'))
)
WHERE nullif(btrim(data->>'transactionReference'), '') IS NOT NULL;
