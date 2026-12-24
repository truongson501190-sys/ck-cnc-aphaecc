BEGIN;

CREATE TABLE IF NOT EXISTS public.ocr_learned_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type TEXT NOT NULL,
  field_path TEXT NOT NULL,
  wrong_value TEXT NOT NULL,
  correct_value TEXT NOT NULL,
  count INT NOT NULL DEFAULT 1,
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ocr_learned_corrections_unique
    UNIQUE (doc_type, field_path, wrong_value, correct_value)
);

CREATE INDEX IF NOT EXISTS idx_ocr_learned_corrections_popular
  ON public.ocr_learned_corrections (doc_type, count DESC, last_seen DESC);

ALTER TABLE public.ocr_learned_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ocr_learned_corrections FROM anon, authenticated;
GRANT SELECT ON TABLE public.ocr_learned_corrections TO service_role;

CREATE OR REPLACE FUNCTION public.upsert_ocr_learned_corrections(
  p_corrections JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_corrections) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Corrections must be a JSON array' USING ERRCODE = '22023';
  END IF;

  IF jsonb_array_length(p_corrections) > 200 THEN
    RAISE EXCEPTION 'Too many OCR corrections' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.ocr_learned_corrections (
    doc_type,
    field_path,
    wrong_value,
    correct_value
  )
  SELECT DISTINCT
    correction.doc_type,
    correction.field_path,
    correction.wrong_value,
    correction.correct_value
  FROM jsonb_to_recordset(p_corrections) AS correction(
    doc_type TEXT,
    field_path TEXT,
    wrong_value TEXT,
    correct_value TEXT
  )
  ON CONFLICT (doc_type, field_path, wrong_value, correct_value)
  DO UPDATE SET
    count = public.ocr_learned_corrections.count + 1,
    last_seen = now();
END;
$function$;

REVOKE ALL ON FUNCTION public.upsert_ocr_learned_corrections(JSONB)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_ocr_learned_corrections(JSONB)
  TO authenticated;

COMMIT;
