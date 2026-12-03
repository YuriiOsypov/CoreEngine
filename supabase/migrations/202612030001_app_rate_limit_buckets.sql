-- Shared fixed-window rate-limit buckets (cross-replica).
-- Used by booking failed-API-key limits; other callers may reuse later.

CREATE TABLE IF NOT EXISTS public.app_rate_limit_buckets (
  bucket_key text PRIMARY KEY,
  fail_count integer NOT NULL DEFAULT 0
    CHECK (fail_count >= 0),
  reset_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS app_rate_limit_buckets_reset_at_idx
  ON public.app_rate_limit_buckets (reset_at);

COMMENT ON TABLE public.app_rate_limit_buckets IS
  'Fixed-window counters shared across BFF replicas (e.g. booking-auth:<ip>).';
