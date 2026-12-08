BEGIN;

DROP TRIGGER IF EXISTS stock_ledger_prevent_negative_balance ON public.stock_ledger;
DROP FUNCTION IF EXISTS public.prevent_negative_stock_ledger_entry();

COMMIT;
