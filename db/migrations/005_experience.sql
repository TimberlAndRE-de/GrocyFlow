-- Additive organizational metadata; provider taxonomy rows remain untouched.
ALTER TABLE gf.categories ADD COLUMN app_group boolean NOT NULL DEFAULT false,
 ADD COLUMN display_name gf.label, ADD COLUMN position integer NOT NULL DEFAULT 0 CHECK(position BETWEEN 0 AND 10000),
 ADD COLUMN version bigint NOT NULL DEFAULT 1 CHECK(version>0);
ALTER TABLE gf.product_types ADD COLUMN catalog_key text UNIQUE,
 ADD COLUMN category_id bigint REFERENCES gf.categories,
 ADD COLUMN icon text NOT NULL DEFAULT 'fallback',
 ADD COLUMN aliases text[] NOT NULL DEFAULT '{}',
 ADD COLUMN off_tags text[] NOT NULL DEFAULT '{}',
 ADD COLUMN excludes text[] NOT NULL DEFAULT '{}';
CREATE INDEX types_category ON gf.product_types(category_id);
CREATE TABLE gf.catalog_seed_decisions(key text PRIMARY KEY, type_id bigint REFERENCES gf.product_types, conflict_ids bigint[] NOT NULL DEFAULT '{}', catalog_version integer NOT NULL);
CREATE INDEX catalog_decisions_type ON gf.catalog_seed_decisions(type_id);
CREATE TABLE gf.household_preferences(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 value jsonb NOT NULL DEFAULT '{"due":true,"leadDays":3,"off":true,"minimum":false,"backupSuccess":false,"backupFailure":true,"toasts":"relevant","shoppingView":"tiles"}' CHECK(jsonb_typeof(value)='object' AND pg_column_size(value)<=8192));
INSERT INTO gf.household_preferences(singleton) VALUES(true);
CREATE TABLE gf.notification_conditions(key text PRIMARY KEY, active boolean NOT NULL, fingerprint text NOT NULL, generation bigint NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE gf.notifications(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, key text NOT NULL, generation bigint NOT NULL,
 kind text NOT NULL CHECK(kind IN ('due','minimum','off','backupSuccess','backupFailure')),
 severity text NOT NULL CHECK(severity IN ('info','success','warning','error')), title gf.label NOT NULL,
 target jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(target)='object' AND pg_column_size(target)<=2048),
 created_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz, occurrences integer NOT NULL DEFAULT 1 CHECK(occurrences>0), UNIQUE(key,generation));
CREATE INDEX notifications_unread ON gf.notifications(seen_at,created_at);
CREATE TABLE gf.product_image_status(product_id bigint PRIMARY KEY REFERENCES gf.products, state text NOT NULL CHECK(state IN ('unknown','missing','stored','failed')), error_class text, updated_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION gf.record_notice(k text, kind_value text, severity_value text, title_value text, target_value jsonb, is_active boolean, fp text)
RETURNS void LANGUAGE plpgsql SET search_path=gf,pg_temp AS $$
DECLARE old gf.notification_conditions; next_generation bigint; enabled boolean;
BEGIN
 IF length(k)>200 OR length(fp)>500 THEN RAISE EXCEPTION 'Invalid notice key'; END IF;
 SELECT coalesce((value->>kind_value)::boolean,false) INTO enabled FROM gf.household_preferences WHERE singleton;
 IF NOT enabled THEN is_active:=false; END IF;
 -- One deterministic row lock per condition. Advisory lock protects first insertion.
 PERFORM pg_advisory_xact_lock(470051,hashtext(k));
 SELECT * INTO old FROM gf.notification_conditions WHERE key=k FOR UPDATE;
 IF NOT FOUND THEN
  IF NOT is_active THEN RETURN; END IF;
  INSERT INTO gf.notification_conditions(key,active,fingerprint) VALUES(k,true,fp);
  next_generation:=1;
 ELSIF old.active=is_active AND old.fingerprint=fp THEN RETURN;
 ELSE
  next_generation:=old.generation + CASE WHEN is_active THEN 1 ELSE 0 END;
  UPDATE gf.notification_conditions SET active=is_active,fingerprint=fp,generation=next_generation,updated_at=now() WHERE key=k;
 END IF;
 IF is_active THEN
  INSERT INTO gf.notifications(key,generation,kind,severity,title,target) VALUES(k,next_generation,kind_value,severity_value,title_value,target_value);
 END IF;
END $$;
REVOKE ALL ON FUNCTION gf.record_notice(text,text,text,text,jsonb,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gf.record_notice(text,text,text,text,jsonb,boolean,text) TO gf_runtime;
GRANT SELECT ON gf.catalog_seed_decisions,gf.household_preferences,gf.notification_conditions,gf.notifications,gf.product_image_status TO gf_runtime,gf_backup;
GRANT INSERT,UPDATE,DELETE ON gf.notification_conditions,gf.notifications TO gf_runtime;
GRANT UPDATE ON gf.household_preferences TO gf_runtime;
GRANT INSERT,UPDATE ON gf.product_image_status TO gf_runtime;
GRANT UPDATE(display_name,position,version,app_group,archived_at) ON gf.categories TO gf_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA gf TO gf_runtime;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA gf TO gf_backup;
ALTER TABLE gf.idempotency_records DROP CONSTRAINT supported_actions;
ALTER TABLE gf.idempotency_records ADD CONSTRAINT supported_actions CHECK(action IN ('inventory.purchase','inventory.consume','inventory.initial_balance','type.create','type.minimum','type.assign','shopping.demand','shopping.text','shopping.check','shopping.finish','catalog.profile','catalog.rule','catalog.image','batch.date','master.type','master.category','master.rule','preferences.set','notifications.read')) NOT VALID;
