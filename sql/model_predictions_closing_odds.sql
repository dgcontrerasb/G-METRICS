-- G-METRICS · Backtesting contra cuotas de cierre reales de ESPN
-- Ejecutar UNA sola vez en Supabase > SQL Editor, después de model_predictions.sql.
-- Solo añade columnas: no borra ni modifica ningún registro existente.

ALTER TABLE public.model_predictions
  -- true: odds_at_pick es la cuota de una casa. false/null: es la cuota justa del modelo.
  ADD COLUMN IF NOT EXISTS odds_is_real BOOLEAN NULL,
  -- Versión del motor que emitió el pick (null = anterior a esta migración)
  ADD COLUMN IF NOT EXISTS model_version TEXT NULL,
  ADD COLUMN IF NOT EXISTS kickoff_at TIMESTAMPTZ NULL,
  -- 'espn_close' solo cuando odds_at_close / close_fair_prob vienen del cierre real de ESPN
  ADD COLUMN IF NOT EXISTS close_source TEXT NULL,
  ADD COLUMN IF NOT EXISTS close_fair_prob NUMERIC NULL
    CHECK (close_fair_prob IS NULL OR (close_fair_prob > 0 AND close_fair_prob < 1)),
  ADD COLUMN IF NOT EXISTS close_line NUMERIC NULL,
  ADD COLUMN IF NOT EXISTS close_checked_at TIMESTAMPTZ NULL;

-- Cola de picks liquidados a los que aún no se les ha buscado el cierre
CREATE INDEX IF NOT EXISTS idx_model_predictions_close_queue
  ON public.model_predictions (created_at DESC)
  WHERE actual_result IS NOT NULL AND close_checked_at IS NULL;
