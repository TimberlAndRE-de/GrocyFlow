-- Forward-only M2 migration; foundation SQL is unchanged.
-- Row-locking needs UPDATE privilege; expose only this fixed lock, never epoch writes.
CREATE FUNCTION gf.lock_command_epoch(expected uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,gf AS $$
BEGIN
 PERFORM 1 FROM gf.command_epoch WHERE epoch=expected AND active FOR SHARE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION gf.lock_command_epoch(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gf.lock_command_epoch(uuid) TO gf_runtime;
-- Refuse pre-existing inconsistent M1 development state rather than repairing/discarding it.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM gf.stock_batches b LEFT JOIN (SELECT batch_id,sum(delta) amount FROM gf.inventory_movements GROUP BY batch_id) m ON m.batch_id=b.id WHERE b.remaining<>coalesce(m.amount,0)) THEN RAISE EXCEPTION 'inconsistent pre-M2 inventory; operator review required'; END IF;
 IF EXISTS(SELECT 1 FROM gf.products p WHERE p.state='active' AND NOT EXISTS(SELECT 1 FROM gf.inventory_movements m JOIN gf.inventory_operations o ON o.id=m.operation_id WHERE m.product_id=p.id AND m.delta>0 AND o.kind IN ('purchase','initial_balance'))) THEN RAISE EXCEPTION 'unconfirmed pre-M2 active product; operator review required'; END IF;
END $$;
ALTER TABLE gf.inventory_operations ALTER COLUMN command_id SET NOT NULL;
ALTER TABLE gf.idempotency_records ADD CONSTRAINT inventory_actions CHECK(action IN ('inventory.purchase','inventory.consume','inventory.initial_balance')) NOT VALID;
-- Old generic receipts are retained; all new commands must use the supported protocol.
CREATE FUNCTION gf.inventory_balance_check() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
DECLARE batch bigint; balance numeric; movement_total numeric; product_state text;
BEGIN
 IF TG_TABLE_NAME='stock_batches' THEN batch=NEW.id; ELSE batch=NEW.batch_id; END IF;
 SELECT b.remaining,p.state INTO balance,product_state FROM gf.stock_batches b JOIN gf.products p ON p.id=b.product_id WHERE b.id=batch;
 SELECT coalesce(sum(delta),0) INTO movement_total FROM gf.inventory_movements WHERE batch_id=batch;
 IF balance IS NULL OR balance<>movement_total OR (balance>0 AND product_state<>'active') THEN RAISE EXCEPTION 'inventory movement/balance mismatch' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER batch_balance AFTER INSERT OR UPDATE ON gf.stock_batches DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gf.inventory_balance_check();
CREATE CONSTRAINT TRIGGER movement_balance AFTER INSERT ON gf.inventory_movements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gf.inventory_balance_check();
CREATE FUNCTION gf.inventory_operation_check() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
DECLARE op bigint; op_kind text; key uuid; result jsonb; act text;
BEGIN
 IF TG_TABLE_NAME='inventory_operations' THEN op=NEW.id; ELSE op=NEW.operation_id; END IF;
 SELECT o.kind,o.command_id,r.receipt,r.action INTO op_kind,key,result,act FROM gf.inventory_operations o LEFT JOIN gf.idempotency_records r ON r.command_id=o.command_id WHERE o.id=op;
 IF result IS NULL OR result->>'operationId' IS DISTINCT FROM op::text OR result->>'commandId' IS DISTINCT FROM key::text OR result->>'action' IS DISTINCT FROM act OR act IS DISTINCT FROM ('inventory.' || CASE WHEN op_kind='consume' THEN 'consume' ELSE op_kind END) THEN RAISE EXCEPTION 'inventory operation/receipt mismatch' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM gf.inventory_movements WHERE operation_id=op) OR EXISTS(SELECT 1 FROM gf.inventory_movements WHERE operation_id=op AND ((op_kind='consume' AND delta>=0) OR (op_kind<>'consume' AND delta<=0))) THEN RAISE EXCEPTION 'inventory movement direction mismatch' USING ERRCODE='23514'; END IF;
 IF jsonb_typeof(result->'movements') IS DISTINCT FROM 'array' OR jsonb_array_length(result->'movements')<>(SELECT count(*) FROM gf.inventory_movements WHERE operation_id=op) OR EXISTS(
  SELECT 1 FROM gf.inventory_movements m WHERE m.operation_id=op AND (
   result->>'productId' IS DISTINCT FROM m.product_id::text OR result->>'unitId' IS DISTINCT FROM m.unit_id::text OR NOT EXISTS(
    SELECT 1 FROM jsonb_array_elements(result->'movements') item WHERE item->>'batchId'=m.batch_id::text AND jsonb_typeof(item->'delta')='string' AND (item->>'delta')::gf.quantity=m.delta
   )
  )
 ) THEN RAISE EXCEPTION 'inventory receipt/effects mismatch' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER operation_receipt AFTER INSERT ON gf.inventory_operations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gf.inventory_operation_check();
CREATE CONSTRAINT TRIGGER movement_operation AFTER INSERT ON gf.inventory_movements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gf.inventory_operation_check();
CREATE FUNCTION gf.inventory_receipt_check() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM gf.inventory_operations WHERE command_id=NEW.command_id AND id::text=NEW.receipt->>'operationId') OR NOT EXISTS(SELECT 1 FROM gf.command_epoch WHERE epoch=NEW.epoch AND active) OR NEW.receipt->>'epoch' IS DISTINCT FROM NEW.epoch::text OR NEW.receipt->>'protocol' IS DISTINCT FROM '1' THEN RAISE EXCEPTION 'inventory receipt shape/epoch mismatch' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER receipt_operation AFTER INSERT ON gf.idempotency_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gf.inventory_receipt_check();
CREATE FUNCTION gf.inventory_activation_check() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM gf.products WHERE id=NEW.id AND state='active') AND NOT EXISTS(SELECT 1 FROM gf.inventory_movements m JOIN gf.inventory_operations o ON o.id=m.operation_id WHERE m.product_id=NEW.id AND o.kind IN ('purchase','initial_balance') AND m.delta>0) THEN RAISE EXCEPTION 'active product requires confirmed first inventory' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER product_activation AFTER INSERT OR UPDATE ON gf.products DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gf.inventory_activation_check();
REVOKE ALL ON FUNCTION gf.inventory_balance_check(),gf.inventory_operation_check(),gf.inventory_receipt_check(),gf.inventory_activation_check() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gf.inventory_balance_check(),gf.inventory_operation_check(),gf.inventory_receipt_check(),gf.inventory_activation_check() TO gf_runtime;
