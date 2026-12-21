CREATE FUNCTION gf.activity_generation() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog,gf AS $$ SELECT generation FROM gf.auth_state WHERE singleton $$;
REVOKE ALL ON FUNCTION gf.activity_generation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gf.activity_generation() TO gf_runtime;
CREATE TABLE gf.activity_groups (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 command_id uuid UNIQUE REFERENCES gf.idempotency_records(command_id) DEFERRABLE INITIALLY DEFERRED,
 scope text NOT NULL CHECK(scope IN ('business','admin')),
 action text NOT NULL CHECK(length(action) BETWEEN 1 AND 80),
 actor_user_id uuid REFERENCES gf.users,
 actor_name gf.label NOT NULL,
 actor_kind text NOT NULL CHECK(actor_kind IN ('user','system')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 writer_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),writer_generation uuid NOT NULL DEFAULT gf.activity_generation()
);
CREATE TABLE gf.activity_changes (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 group_id bigint NOT NULL REFERENCES gf.activity_groups ON DELETE CASCADE,
 object_type text NOT NULL CHECK(length(object_type)<=40),object_id text NOT NULL CHECK(length(object_id)<=64),
 object_name gf.label NOT NULL,product_id bigint REFERENCES gf.products,
 operation_id bigint REFERENCES gf.inventory_operations,UNIQUE(group_id,object_type,object_id),
 before_value jsonb,after_value jsonb,
 CHECK((before_value IS NULL OR (jsonb_typeof(before_value)='object' AND pg_column_size(before_value)<=65536)) AND (after_value IS NULL OR (jsonb_typeof(after_value)='object' AND pg_column_size(after_value)<=65536)))
);
ALTER TABLE gf.inventory_operations ADD COLUMN history_visible_xid xid8 NOT NULL DEFAULT pg_current_xact_id();
ALTER TABLE gf.inventory_operations ADD COLUMN history_generation uuid NOT NULL DEFAULT gf.activity_generation();
-- A labelled adoption-time reference, not fabricated historical event data.
CREATE TABLE gf.activity_legacy_labels(product_id bigint PRIMARY KEY REFERENCES gf.products,name gf.label NOT NULL,captured_at timestamptz NOT NULL DEFAULT clock_timestamp());
INSERT INTO gf.activity_legacy_labels(product_id,name) SELECT DISTINCT p.id,p.name FROM gf.products p JOIN gf.inventory_movements m ON m.product_id=p.id;
REVOKE ALL ON gf.activity_legacy_labels FROM PUBLIC;
GRANT SELECT ON gf.activity_legacy_labels TO gf_runtime,gf_backup;
CREATE INDEX activity_legacy_search ON gf.activity_legacy_labels(lower(name) text_pattern_ops,product_id);
CREATE INDEX activity_time ON gf.activity_groups(scope,occurred_at DESC,id DESC);
CREATE INDEX activity_actor_time ON gf.activity_groups(scope,actor_user_id,occurred_at DESC,id DESC);
CREATE INDEX activity_action_time ON gf.activity_groups(scope,action,occurred_at DESC,id DESC);
CREATE INDEX activity_change_group ON gf.activity_changes(group_id,id);
CREATE INDEX activity_product ON gf.activity_changes(product_id,group_id);
CREATE INDEX activity_search ON gf.activity_changes(lower(object_name) text_pattern_ops,group_id);
CREATE INDEX legacy_operation_time ON gf.inventory_operations(occurred_at DESC,id DESC);
CREATE INDEX legacy_operation_actor ON gf.inventory_operations(actor_user_id,occurred_at DESC,id DESC);
CREATE INDEX legacy_movement_product ON gf.inventory_movements(product_id,operation_id);
REVOKE ALL ON gf.activity_groups,gf.activity_changes FROM PUBLIC;
GRANT SELECT ON gf.activity_groups,gf.activity_changes TO gf_runtime,gf_backup;
GRANT USAGE ON SEQUENCE gf.activity_groups_id_seq,gf.activity_changes_id_seq TO gf_runtime;
GRANT SELECT ON SEQUENCE gf.activity_groups_id_seq,gf.activity_changes_id_seq TO gf_backup;

-- Fixed projections: no raw requests, remote metadata, credentials or profile email.
CREATE FUNCTION gf.activity_profile_projection(j jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,gf AS $$
 SELECT coalesce(jsonb_object_agg(k,jsonb_build_object('state',coalesce(j->k->>'state','unknown'),'value',CASE
 WHEN k='nutrition' AND jsonb_typeof(j->k->'value')='object' THEN (SELECT coalesce(jsonb_object_agg(n,to_jsonb(v#>>'{}')),'{}') FROM jsonb_each(j->k->'value') nutrient(n,v) WHERE n IN ('energy-kj_100g','energy-kcal_100g','fat_100g','saturated-fat_100g','carbohydrates_100g','sugars_100g','fiber_100g','proteins_100g','salt_100g','sodium_100g') AND jsonb_typeof(v) IN ('number','string') AND length(v#>>'{}')<=100)
 WHEN jsonb_typeof(j->k->'value')='string' THEN to_jsonb(left(j->k->>'value',512)||CASE WHEN length(j->k->>'value')>512 THEN ' … (gekürzt)' ELSE '' END) WHEN jsonb_typeof(j->k->'value') IN ('number','boolean','null') THEN to_jsonb(j->k->>'value') WHEN j->k ? 'value' THEN to_jsonb('Strukturierte Angabe (nicht kopiert)'::text) ELSE NULL END)),'{}') FROM unnest(ARRAY['name','brands','generic','packaging','ingredients','allergens','quantity','nutrition','nutritionBasis','nutritionPreparedBasis','nutriscore']) k WHERE j ? k
$$;
REVOKE ALL ON FUNCTION gf.activity_profile_projection(jsonb) FROM PUBLIC;
CREATE FUNCTION gf.activity_labels(j jsonb) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,gf AS $$ SELECT j||jsonb_strip_nulls(jsonb_build_object('unit',(SELECT name FROM gf.quantity_units WHERE id=coalesce(j->>'stock_unit_id',j->>'unit_id')::bigint),'location',(SELECT name FROM gf.locations WHERE id=coalesce(j->>'default_location_id',j->>'location_id')::bigint),'productType',(SELECT name FROM gf.product_types WHERE id=(j->>'type_id')::bigint),'category',(SELECT coalesce(display_name,labels->>'de',labels->>'default','Kategorie') FROM gf.categories WHERE id=(j->>'category_id')::bigint))) $$;
REVOKE ALL ON FUNCTION gf.activity_labels(jsonb) FROM PUBLIC;
CREATE FUNCTION gf.activity_capture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,gf AS $$
DECLARE a text:=nullif(current_setting('gf.history_action',true),''); cmd uuid:=nullif(current_setting('gf.history_command',true),'')::uuid;
 actor uuid:=nullif(current_setting('gf.actor_id',true),'')::uuid; gid bigint; oldj jsonb; newj jsonb; keys text[]:=TG_ARGV[0]::text[];
 obj text; label_value text; pid bigint; op bigint; scope_value text:=coalesce(nullif(current_setting('gf.history_scope',true),''),'business');
BEGIN
 IF a IS NULL THEN RETURN NULL; END IF;
 IF (actor IS NULL AND NOT(a='system.planning' AND current_setting('gf.history_actor_kind',true)='system' AND scope_value='business' AND cmd IS NULL)) OR nullif(current_setting('gf.history_actor_name',true),'') IS NULL THEN RAISE EXCEPTION 'authenticated history actor required'; END IF;
 IF scope_value='admin' AND current_setting('gf.history_actor_role',true)<>'admin' AND a NOT IN ('security.password.change','security.session.revoke') THEN RAISE EXCEPTION 'administrator required'; END IF;
 IF TG_OP<>'INSERT' THEN SELECT jsonb_object_agg(k,CASE WHEN k IN ('remaining','minimum','package_amount','numerator','denominator','delta') THEN to_jsonb(to_jsonb(OLD)->>k) ELSE to_jsonb(OLD)->k END) INTO oldj FROM unnest(keys) k; END IF;
 IF TG_OP<>'DELETE' THEN SELECT jsonb_object_agg(k,CASE WHEN k IN ('remaining','minimum','package_amount','numerator','denominator','delta') THEN to_jsonb(to_jsonb(NEW)->>k) ELSE to_jsonb(NEW)->k END) INTO newj FROM unnest(keys) k; END IF;
 IF TG_TABLE_NAME='household_preferences' THEN
  IF oldj IS NOT NULL THEN oldj:=jsonb_build_object('value',(SELECT coalesce(jsonb_object_agg(k,oldj->'value'->k),'{}') FROM unnest(ARRAY['due','leadDays','off','minimum','toasts','shoppingView']) k WHERE oldj->'value' ? k)); END IF;
  IF newj IS NOT NULL THEN newj:=jsonb_build_object('value',(SELECT coalesce(jsonb_object_agg(k,newj->'value'->k),'{}') FROM unnest(ARRAY['due','leadDays','off','minimum','toasts','shoppingView']) k WHERE newj->'value' ? k)); END IF;
 END IF;
 IF TG_TABLE_NAME='product_profile' THEN
  IF oldj IS NOT NULL THEN oldj:=oldj||jsonb_build_object('metadata',gf.activity_profile_projection(oldj->'metadata')); END IF;
  IF newj IS NOT NULL THEN newj:=newj||jsonb_build_object('metadata',gf.activity_profile_projection(newj->'metadata')); END IF;
 END IF;
 IF oldj IS NOT DISTINCT FROM newj THEN RETURN NULL; END IF;
 oldj:=gf.activity_labels(oldj); newj:=gf.activity_labels(newj);
 obj:=coalesce(to_jsonb(NEW)->>'id',to_jsonb(OLD)->>'id',to_jsonb(NEW)->>'entry_id',to_jsonb(OLD)->>'entry_id',to_jsonb(NEW)->>'product_id',to_jsonb(OLD)->>'product_id',to_jsonb(NEW)->>'key',to_jsonb(OLD)->>'key','household');
 IF TG_TABLE_NAME='product_categories' THEN obj:=coalesce(to_jsonb(NEW)->>'product_id',to_jsonb(OLD)->>'product_id')||':'||coalesce(to_jsonb(NEW)->>'category_id',to_jsonb(OLD)->>'category_id')||':'||coalesce(to_jsonb(NEW)->>'origin',to_jsonb(OLD)->>'origin'); END IF;
 IF TG_TABLE_NAME='products' THEN pid:=obj::bigint;
 ELSIF TG_TABLE_NAME IN ('stock_batches','barcodes','product_profile','product_categories','inventory_movements','quantity_conversions') THEN pid:=coalesce(to_jsonb(NEW)->>'product_id',to_jsonb(OLD)->>'product_id')::bigint;
 END IF;
 IF pid IS NOT NULL THEN SELECT name INTO label_value FROM gf.products WHERE id=pid; END IF;
 IF TG_TABLE_NAME='inventory_movements' THEN
  op:=(to_jsonb(NEW)->>'operation_id')::bigint;
  -- Numeric values are text, never JSON floating point.
  newj:=newj||jsonb_build_object('delta',NEW.delta::text,'unit', (SELECT name FROM gf.quantity_units WHERE id=NEW.unit_id),'location',(SELECT name FROM gf.locations WHERE id=NEW.location_id));
 END IF;
 IF TG_TABLE_NAME='stock_batches' THEN
  IF oldj IS NOT NULL THEN oldj:=oldj||jsonb_build_object('remaining',OLD.remaining::text,'location',(SELECT name FROM gf.locations WHERE id=OLD.location_id)); END IF;
  IF newj IS NOT NULL THEN newj:=newj||jsonb_build_object('remaining',NEW.remaining::text,'unit',(SELECT name FROM gf.quantity_units WHERE id=NEW.unit_id),'location',(SELECT name FROM gf.locations WHERE id=NEW.location_id)); END IF;
 END IF;
 IF TG_TABLE_NAME='users' THEN label_value:=coalesce(to_jsonb(NEW)->>'display_name',to_jsonb(OLD)->>'display_name'); END IF;
 IF TG_TABLE_NAME='shopping_entries' THEN label_value:=coalesce(to_jsonb(NEW)->>'text',to_jsonb(OLD)->>'text',(SELECT name FROM gf.product_types WHERE id=coalesce(to_jsonb(NEW)->>'type_id',to_jsonb(OLD)->>'type_id')::bigint)); END IF;
 IF TG_TABLE_NAME='manual_shopping_demand' THEN
  label_value:=coalesce((SELECT coalesce(e.text,t.name) FROM gf.shopping_entries e LEFT JOIN gf.product_types t ON t.id=e.type_id WHERE e.id=obj::bigint),'Einkaufsbedarf');
  oldj:=oldj||jsonb_build_object('unit',(SELECT u.name FROM gf.shopping_entries e JOIN gf.product_types t ON t.id=e.type_id JOIN gf.quantity_units u ON u.id=t.unit_id WHERE e.id=obj::bigint));
  newj:=newj||jsonb_build_object('unit',(SELECT u.name FROM gf.shopping_entries e JOIN gf.product_types t ON t.id=e.type_id JOIN gf.quantity_units u ON u.id=t.unit_id WHERE e.id=obj::bigint));
 END IF;
 label_value:=left(coalesce(label_value,to_jsonb(NEW)->>'name',to_jsonb(OLD)->>'name',to_jsonb(NEW)->>'display_name',to_jsonb(OLD)->>'display_name',TG_ARGV[1]),200);
 IF TG_OP='UPDATE' THEN
  SELECT jsonb_object_agg(k,oldj->k),jsonb_object_agg(k,newj->k) INTO oldj,newj FROM (SELECT jsonb_object_keys(oldj||newj) k) changed WHERE oldj->k IS DISTINCT FROM newj->k OR k IN ('unit','location','numerator','denominator');
 END IF;
 gid:=nullif(current_setting('gf.history_group',true),'')::bigint;
 IF gid IS NULL THEN
  INSERT INTO gf.activity_groups(command_id,scope,action,actor_user_id,actor_name,actor_kind) VALUES(cmd,scope_value,a,actor,current_setting('gf.history_actor_name'),current_setting('gf.history_actor_kind')) RETURNING id INTO gid;
  PERFORM set_config('gf.history_group',gid::text,true);
 END IF;
 INSERT INTO gf.activity_changes(group_id,object_type,object_id,object_name,product_id,operation_id,before_value,after_value) VALUES(gid,TG_TABLE_NAME,obj,label_value,pid,op,oldj,newj)
 ON CONFLICT(group_id,object_type,object_id) DO UPDATE SET before_value=CASE WHEN gf.activity_changes.before_value IS NULL THEN NULL ELSE excluded.before_value||gf.activity_changes.before_value END,after_value=CASE WHEN excluded.after_value IS NULL THEN NULL ELSE coalesce(gf.activity_changes.after_value,'{}')||excluded.after_value END;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gf.activity_capture() FROM PUBLIC;
CREATE TRIGGER activity_products AFTER INSERT OR UPDATE OR DELETE ON gf.products FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{name,state,stock_unit_id,purchase_unit_id,consume_unit_id,default_location_id,type_id,image_id}','Produkt');
CREATE TRIGGER activity_batches AFTER INSERT OR UPDATE OR DELETE ON gf.stock_batches FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{remaining,due_date,date_kind,location_id,unit_id}','Charge');
CREATE TRIGGER activity_movements AFTER INSERT ON gf.inventory_movements FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{delta,quantity_snapshot,batch_id,unit_id,location_id}','Bestandsbewegung');
CREATE TRIGGER activity_barcodes AFTER INSERT OR UPDATE OR DELETE ON gf.barcodes FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{code,unit_id,package_amount,archived_at}','Barcode');
CREATE TRIGGER activity_types AFTER INSERT OR UPDATE OR DELETE ON gf.product_types FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{name,unit_id,minimum,category_id,icon,aliases,off_tags,excludes,archived_at}','Produktart');
CREATE TRIGGER activity_categories AFTER INSERT OR UPDATE OR DELETE ON gf.categories FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{display_name,position,app_group,archived_at}','Kategorie');
CREATE TRIGGER activity_rules AFTER INSERT OR UPDATE OR DELETE ON gf.type_suggestion_rules FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{type_id,category_id,conditions,confirmed,enabled}','Zuordnungsregel');
CREATE TRIGGER activity_profile AFTER INSERT OR UPDATE OR DELETE ON gf.product_profile FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{overrides,metadata}','Produktprofil');
CREATE TRIGGER activity_product_categories AFTER INSERT OR UPDATE OR DELETE ON gf.product_categories FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{category_id,origin,excluded}','Produktkategorie');
CREATE TRIGGER activity_conversions AFTER INSERT OR UPDATE OR DELETE ON gf.quantity_conversions FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{from_unit_id,to_unit_id,numerator,denominator}','Umrechnung');
CREATE TRIGGER activity_shopping AFTER INSERT OR UPDATE OR DELETE ON gf.shopping_entries FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{kind,type_id,text,done}','Einkaufsposition');
CREATE TRIGGER activity_demand AFTER INSERT OR UPDATE OR DELETE ON gf.manual_shopping_demand FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{numerator,denominator,package_requests}','Einkaufsbedarf');
CREATE TRIGGER activity_settings AFTER UPDATE ON gf.household_preferences FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{value}','Haushaltseinstellungen');
CREATE TRIGGER activity_application_settings AFTER INSERT OR UPDATE OR DELETE ON gf.application_settings FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{value}','Haushaltseinstellung');
CREATE TRIGGER activity_users AFTER INSERT OR UPDATE ON gf.users FOR EACH ROW EXECUTE FUNCTION gf.activity_capture('{display_name,role,active,must_change_password}','Benutzerkonto');

CREATE FUNCTION gf.activity_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 IF TG_TABLE_NAME='activity_changes' THEN
  IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM gf.activity_groups WHERE id=OLD.group_id AND writer_xid=pg_current_xact_id() AND writer_generation=gf.activity_generation()) THEN RETURN NEW; END IF;
  IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM gf.activity_groups WHERE id=OLD.group_id) THEN RETURN OLD; END IF;
 ELSIF TG_TABLE_NAME='activity_groups' THEN
  IF TG_OP='DELETE' AND OLD.scope='admin' AND OLD.occurred_at<clock_timestamp()-interval '30 days' THEN RETURN OLD; END IF;
 END IF;
 RAISE EXCEPTION 'activity is append-only';
END $$;
CREATE TRIGGER activity_groups_immutable BEFORE UPDATE OR DELETE ON gf.activity_groups FOR EACH ROW EXECUTE FUNCTION gf.activity_immutable();
CREATE TRIGGER activity_changes_immutable BEFORE UPDATE OR DELETE ON gf.activity_changes FOR EACH ROW EXECUTE FUNCTION gf.activity_immutable();
CREATE FUNCTION gf.activity_prune_security() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,gf AS $$ DELETE FROM gf.activity_groups WHERE scope='admin' AND occurred_at<clock_timestamp()-interval '30 days' AND id IN(SELECT id FROM gf.activity_groups WHERE scope='admin' AND occurred_at<clock_timestamp()-interval '30 days' ORDER BY id LIMIT 1000) $$;
REVOKE ALL ON FUNCTION gf.activity_immutable(),gf.activity_prune_security() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gf.activity_prune_security() TO gf_runtime;
CREATE FUNCTION gf.activity_admin_note(target uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,gf AS $$
DECLARE actor uuid:=nullif(current_setting('gf.actor_id',true),'')::uuid; a text:=current_setting('gf.history_action',true); gid bigint:=nullif(current_setting('gf.history_group',true),'')::bigint; target_name text;
BEGIN
 IF a NOT IN ('admin.user.create','admin.user.update','admin.user.reset','admin.user.revoke','security.password.change','security.session.revoke') OR actor IS NULL OR (current_setting('gf.history_actor_role',true)<>'admin' AND a NOT IN ('security.password.change','security.session.revoke')) THEN RAISE EXCEPTION 'admin audit context required'; END IF;
 SELECT display_name INTO target_name FROM gf.users WHERE id=target;
 IF target_name IS NULL THEN RAISE EXCEPTION 'audit target missing'; END IF;
 IF gid IS NULL THEN INSERT INTO gf.activity_groups(scope,action,actor_user_id,actor_name,actor_kind) VALUES('admin',a,actor,current_setting('gf.history_actor_name'),'user') RETURNING id INTO gid; PERFORM set_config('gf.history_group',gid::text,true); END IF;
 INSERT INTO gf.activity_changes(group_id,object_type,object_id,object_name,after_value) VALUES(gid,'users',target::text,target_name,jsonb_build_object('event',a)) ON CONFLICT(group_id,object_type,object_id) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION gf.activity_admin_note(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gf.activity_admin_note(uuid) TO gf_runtime;
CREATE VIEW gf.activity_feed AS
 SELECT g.id,'event'::text AS source,g.scope,g.action,g.actor_user_id,g.actor_name::text,g.actor_kind,g.occurred_at,g.writer_xid,g.writer_generation FROM gf.activity_groups g
 UNION ALL
 SELECT o.id,'legacy'::text,'business'::text,'inventory.'||o.kind,o.actor_user_id,coalesce(u.display_name::text||' (aktueller Name)','Nicht erfasst (Altbestand)'),CASE WHEN o.actor_user_id IS NULL THEN 'legacy' ELSE 'user' END,o.occurred_at,o.history_visible_xid,o.history_generation FROM gf.inventory_operations o LEFT JOIN gf.users u ON u.id=o.actor_user_id WHERE NOT EXISTS(SELECT 1 FROM gf.activity_groups g WHERE g.command_id=o.command_id);
GRANT SELECT ON gf.activity_feed TO gf_runtime,gf_backup;
