ALTER TABLE gf.users ADD COLUMN email text CHECK(email IS NULL OR (length(email)<=254 AND email !~ '[[:cntrl:]]' AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'));
ALTER TABLE gf.sessions ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
ALTER TABLE gf.user_preferences ADD CONSTRAINT positive_preferences_version CHECK(version>0);
CREATE TABLE gf.notification_user_state(user_id uuid NOT NULL REFERENCES gf.users,notification_id bigint NOT NULL REFERENCES gf.notifications ON DELETE CASCADE,seen_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,notification_id));
CREATE INDEX notification_state_notice ON gf.notification_user_state(notification_id);
REVOKE ALL ON gf.notification_user_state FROM PUBLIC;
GRANT SELECT ON gf.notification_user_state TO gf_runtime,gf_backup;
GRANT INSERT ON gf.notification_user_state TO gf_runtime;
GRANT INSERT ON gf.users TO gf_runtime;
GRANT UPDATE(display_name,email,role,active) ON gf.users TO gf_runtime;
-- Historical shared seen_at is deliberately not copied to personal state.
INSERT INTO gf.user_preferences(user_id,value) SELECT id,(SELECT value FROM gf.household_preferences WHERE singleton) FROM gf.users ON CONFLICT DO NOTHING;
-- Technical delivery configuration remains household-owned; personal choices
-- only filter presentation and must never suppress underlying business events.
CREATE OR REPLACE FUNCTION gf.record_notice(k text, kind_value text, severity_value text, title_value text, target_value jsonb, is_active boolean, fp text)
RETURNS void LANGUAGE plpgsql SET search_path=gf,pg_temp AS $$
DECLARE old gf.notification_conditions; next_generation bigint;
BEGIN
 IF length(k)>200 OR length(fp)>500 THEN RAISE EXCEPTION 'Invalid notice key'; END IF;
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
ALTER TABLE gf.idempotency_records DROP CONSTRAINT supported_actions;
ALTER TABLE gf.idempotency_records ADD CONSTRAINT supported_actions CHECK(action IN ('inventory.purchase','inventory.consume','inventory.initial_balance','type.create','type.minimum','type.assign','shopping.demand','shopping.text','shopping.check','shopping.finish','catalog.profile','catalog.rule','catalog.image','batch.date','master.type','master.category','master.rule','preferences.set','profile.preferences','notifications.read')) NOT VALID;
