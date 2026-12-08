BEGIN;

CREATE OR REPLACE FUNCTION public.prevent_negative_stock_ledger_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_on_hand NUMERIC;
BEGIN
  IF NEW.qty_delta >= 0
     OR NEW.movement_type NOT IN ('OUT', 'OIL_OUT', 'TRANSFER_OUT', 'ADJUSTMENT') THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.warehouse_id || '|' || NEW.product_id, 0)
  );

  IF EXISTS (
    SELECT 1
      FROM public.stock_ledger
     WHERE idempotency_key = NEW.idempotency_key
  ) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(SUM(qty_delta), 0)
    INTO v_on_hand
    FROM public.stock_ledger
   WHERE warehouse_id = NEW.warehouse_id
     AND product_id = NEW.product_id;

  IF v_on_hand + NEW.qty_delta < 0 THEN
    RAISE EXCEPTION
      'insufficient stock: warehouse=% product=% current=% delta=%',
      NEW.warehouse_id,
      NEW.product_id,
      v_on_hand,
      NEW.qty_delta
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stock_ledger_prevent_negative_balance ON public.stock_ledger;
CREATE TRIGGER stock_ledger_prevent_negative_balance
  BEFORE INSERT ON public.stock_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_negative_stock_ledger_entry();

COMMENT ON FUNCTION public.prevent_negative_stock_ledger_entry() IS
  'Allows negative adjustment deltas when they do not make warehouse stock negative.';

COMMIT;
