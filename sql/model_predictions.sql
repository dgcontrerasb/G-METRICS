-- G-METRICS · Módulo de Backtesting y Calibración (Brier Score & CLV)
-- Ejecutar UNA sola vez en Supabase > SQL Editor (Free Tier · Costo $0 USD).
-- RLS estricto: solo el rol `service_role` del backend puede leer/escribir.
-- El navegador (`anon` / `authenticated`) NO tiene acceso directo a esta tabla.

CREATE TABLE IF NOT EXISTS public.model_predictions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id TEXT NOT NULL,
  market TEXT NOT NULL,
  predicted_probability NUMERIC NOT NULL CHECK (predicted_probability >= 0 AND predicted_probability <= 1),
  odds_at_pick NUMERIC NOT NULL CHECK (odds_at_pick > 1.0),
  odds_at_close NUMERIC NULL CHECK (odds_at_close IS NULL OR odds_at_close > 1.0),
  actual_result SMALLINT NULL CHECK (actual_result IS NULL OR actual_result IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Un solo registro inmutable por (partido, mercado): el primer sellado pre-partido prevalece
CREATE UNIQUE INDEX IF NOT EXISTS uq_model_predictions_match_market
  ON public.model_predictions (match_id, market);

CREATE INDEX IF NOT EXISTS idx_model_predictions_created
  ON public.model_predictions (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_model_predictions_market
  ON public.model_predictions (market);

ALTER TABLE public.model_predictions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  DROP POLICY IF EXISTS "service_role_only_model_predictions" ON public.model_predictions;
  CREATE POLICY "service_role_only_model_predictions"
    ON public.model_predictions
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);
END $$;
