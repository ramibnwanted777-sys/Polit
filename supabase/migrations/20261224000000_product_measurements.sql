-- Optional physical product measurements (never derived from image resolution).
-- Safe to run more than once. Existing products keep NULL (unknown) values.
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS length NUMERIC;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS width NUMERIC;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS height NUMERIC;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS depth NUMERIC;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS weight NUMERIC;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS dimension_unit TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS weight_unit TEXT;
