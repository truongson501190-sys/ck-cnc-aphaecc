-- Rollback 045. Chỉ chạy khi CHƯA có ledger thuộc phiếu đã post.
DROP FUNCTION IF EXISTS public.post_stock_document_atomic(TEXT);
