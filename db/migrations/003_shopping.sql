-- Explicit v3; no stock, catalog, history or manual demand is replaced.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM gf.shopping_lists WHERE active) AND EXISTS(SELECT 1 FROM gf.shopping_entries) THEN RAISE EXCEPTION 'inactive shopping data requires operator review; refusing empty replacement list'; END IF;
END $$;
INSERT INTO gf.shopping_lists(active) SELECT true WHERE NOT EXISTS(SELECT 1 FROM gf.shopping_lists WHERE active);
INSERT INTO gf.shopping_entries(list_id,kind,type_id)
 SELECT l.id,'type',t.id FROM gf.product_types t CROSS JOIN gf.shopping_lists l
 WHERE l.active AND t.minimum>0 AND NOT EXISTS(SELECT 1 FROM gf.shopping_entries e WHERE e.list_id=l.id AND e.type_id=t.id);
ALTER TABLE gf.idempotency_records DROP CONSTRAINT inventory_actions;
ALTER TABLE gf.idempotency_records ADD CONSTRAINT supported_actions CHECK(action IN ('inventory.purchase','inventory.consume','inventory.initial_balance','type.create','type.minimum','type.assign','shopping.demand','shopping.text','shopping.check','shopping.finish')) NOT VALID;
CREATE OR REPLACE FUNCTION gf.inventory_receipt_check() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM gf.command_epoch WHERE epoch=NEW.epoch AND active) OR NEW.receipt->>'epoch' IS DISTINCT FROM NEW.epoch::text OR NEW.receipt->>'protocol' IS DISTINCT FROM '1' OR NEW.receipt->>'commandId' IS DISTINCT FROM NEW.command_id::text OR NEW.receipt->>'action' IS DISTINCT FROM NEW.action::text THEN RAISE EXCEPTION 'command receipt shape/epoch mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.action LIKE 'inventory.%' THEN
  IF NOT EXISTS(SELECT 1 FROM gf.inventory_operations WHERE command_id=NEW.command_id AND id::text=NEW.receipt->>'operationId') THEN RAISE EXCEPTION 'inventory receipt operation mismatch' USING ERRCODE='23514'; END IF;
 ELSE
  IF jsonb_typeof(NEW.receipt->'result') IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM gf.inventory_operations WHERE command_id=NEW.command_id) THEN RAISE EXCEPTION 'noninventory receipt mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NULL;
END $$;
