-- Additive notification facts and delivery state. No historical event backfill.
CREATE TABLE gf.notification_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 source_kind text NOT NULL CHECK(source_kind IN ('notice','command')),
 source_key text NOT NULL CHECK(length(source_key) BETWEEN 1 AND 200),
 kind text NOT NULL CHECK(kind IN ('due','minimum','off','backupSuccess','backupFailure','stockChanged','exhausted','shoppingCompleted')),
 scope text NOT NULL CHECK(scope IN ('business','admin')),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 writer_generation uuid NOT NULL DEFAULT gf.activity_generation(),
 facts jsonb NOT NULL CHECK(jsonb_typeof(facts)='object' AND octet_length(facts::text)<=16384),
 projected_at timestamptz, quarantined_at timestamptz,
 UNIQUE(source_kind,source_key,kind)
);
CREATE INDEX notification_events_pending ON gf.notification_events(id) WHERE projected_at IS NULL AND quarantined_at IS NULL;
CREATE TABLE gf.smtp_config (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 enabled boolean NOT NULL DEFAULT false,
 host text NOT NULL DEFAULT '' CHECK(length(host)<=253 AND host !~ '[[:cntrl:][:space:]/@]'),
 port integer NOT NULL DEFAULT 587 CHECK(port BETWEEN 1 AND 65535),
 tls_mode text NOT NULL DEFAULT 'starttls' CHECK(tls_mode IN ('starttls','implicit')),
 relay boolean NOT NULL DEFAULT false, username text NOT NULL DEFAULT '' CHECK(length(username)<=254 AND username !~ '[[:cntrl:]]'),
 sender_name text NOT NULL DEFAULT 'GrocyFlow' CHECK(length(sender_name)<=200 AND sender_name !~ '[[:cntrl:]]'),
 sender_address text NOT NULL DEFAULT '' CHECK(length(sender_address)<=254 AND sender_address !~ '[[:cntrl:]]'),
 password_cipher jsonb CHECK(password_cipher IS NULL OR (jsonb_typeof(password_cipher)='object' AND octet_length(password_cipher::text)<=8192)),
 verified_version bigint, verified_at timestamptz, status text NOT NULL DEFAULT 'unconfigured'
);
INSERT INTO gf.smtp_config(singleton) VALUES(true);
CREATE TABLE gf.mail_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 approved_generation uuid NOT NULL DEFAULT gf.activity_generation(),
 paused boolean NOT NULL DEFAULT true, reason text NOT NULL DEFAULT 'not_enabled',
 lease_owner uuid, lease_until timestamptz,
 activated_at timestamptz
);
INSERT INTO gf.mail_control(singleton) VALUES(true);
CREATE TABLE gf.mail_preferences (
 user_id uuid PRIMARY KEY REFERENCES gf.users,
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>0),
 enabled boolean NOT NULL DEFAULT false,
 events jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(events)='object' AND octet_length(events::text)<=1024),
 frequency text NOT NULL DEFAULT 'daily' CHECK(frequency IN ('immediate','daily','weekly')),
 local_time text NOT NULL DEFAULT '08:00' CHECK(local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 timezone text NOT NULL CHECK(length(timezone) BETWEEN 1 AND 100),
 weekday integer NOT NULL DEFAULT 1 CHECK(weekday BETWEEN 0 AND 6),
 confirmed_address text, confirmed_revision bigint, confirmed_generation uuid, confirmed_at timestamptz
);
CREATE TABLE gf.mail_schedule (
 user_id uuid PRIMARY KEY REFERENCES gf.users, revision bigint NOT NULL,
 next_due timestamptz NOT NULL, last_slot text
);
CREATE TABLE gf.mail_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES gf.users,
 job_kind text NOT NULL CHECK(job_kind IN ('digest','test')), logical_slot text NOT NULL CHECK(length(logical_slot)<=200),
 recipient text NOT NULL CHECK(length(recipient)<=254 AND recipient !~ '[[:cntrl:]]'),
 preference_revision bigint NOT NULL, config_version bigint NOT NULL,
 writer_generation uuid NOT NULL DEFAULT gf.activity_generation(),
 message_id text NOT NULL UNIQUE CHECK(length(message_id)<=200),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','leased','dispatching','accepted','retry_wait','failed','unknown','suppressed','quarantined')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), next_due timestamptz NOT NULL DEFAULT clock_timestamp(),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 lease_owner uuid, lease_until timestamptz, attempt_id uuid,
 subject text CHECK(length(subject)<=200 AND subject !~ '[[:cntrl:]]'),
 body text CHECK(octet_length(body)<=65536), last_error text CHECK(length(last_error)<=80),
 finished_at timestamptz, UNIQUE(user_id,job_kind,logical_slot)
);
CREATE INDEX mail_outbox_due ON gf.mail_outbox(next_due,id) WHERE state IN ('pending','retry_wait');
CREATE INDEX mail_outbox_user ON gf.mail_outbox(user_id,created_at DESC);
CREATE TABLE gf.notification_delivery_state (
 user_id uuid NOT NULL REFERENCES gf.users,
 event_id bigint NOT NULL REFERENCES gf.notification_events,
 channel text NOT NULL CHECK(channel IN ('email','inApp')),
 consent_revision bigint NOT NULL, logical_slot text NOT NULL,
 outbox_id uuid REFERENCES gf.mail_outbox,
 PRIMARY KEY(user_id,event_id,channel)
);
CREATE INDEX notification_delivery_event ON gf.notification_delivery_state(event_id);
CREATE INDEX notification_delivery_outbox ON gf.notification_delivery_state(outbox_id);
CREATE TABLE gf.mail_outbox_items (
 outbox_id uuid NOT NULL REFERENCES gf.mail_outbox ON DELETE CASCADE,
 event_id bigint NOT NULL REFERENCES gf.notification_events,
 PRIMARY KEY(outbox_id,event_id)
);
CREATE INDEX mail_items_event ON gf.mail_outbox_items(event_id);
ALTER TABLE gf.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE gf.notifications ADD CONSTRAINT notifications_kind_check CHECK(kind IN ('due','minimum','off','backupSuccess','backupFailure','stockChanged','exhausted','shoppingCompleted'));
ALTER TABLE gf.notifications ADD COLUMN source_event_id bigint UNIQUE;
-- Existing INSERT conditions are the source; projection must not recursively recapture itself.
CREATE FUNCTION gf.mail_notice_fact() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 IF NEW.source_event_id IS NULL THEN
  INSERT INTO gf.notification_events(source_kind,source_key,kind,scope,facts)
  VALUES('notice',NEW.id::text,NEW.kind,CASE WHEN NEW.kind IN ('backupSuccess','backupFailure') THEN 'admin' ELSE 'business' END,
   jsonb_build_object('noticeId',NEW.id::text,'key',NEW.key,'generation',NEW.generation::text,'title',NEW.title,'target',NEW.target));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER mail_notice_fact AFTER INSERT ON gf.notifications FOR EACH ROW EXECUTE FUNCTION gf.mail_notice_fact();
-- Called after successful business work while its product locks are still held.
-- Aggregate exact NUMERIC across every batch and location; no recipient access.
CREATE FUNCTION gf.mail_command_facts(command uuid, action_name text) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
DECLARE item record; total numeric; before_total numeric;
BEGIN
 IF action_name IN ('inventory.purchase','inventory.consume','inventory.initial_balance') THEN
  FOR item IN SELECT m.product_id,m.unit_id,sum(m.delta) AS delta,p.name,u.name AS unit
   FROM gf.inventory_operations o JOIN gf.inventory_movements m ON m.operation_id=o.id
   JOIN gf.products p ON p.id=m.product_id JOIN gf.quantity_units u ON u.id=m.unit_id
   WHERE o.command_id=command GROUP BY m.product_id,m.unit_id,p.name,u.name ORDER BY m.product_id LOOP
   SELECT coalesce(sum(remaining),0) INTO total FROM gf.stock_batches WHERE product_id=item.product_id AND unit_id=item.unit_id;
   before_total:=total-item.delta;
   INSERT INTO gf.notification_events(source_kind,source_key,kind,scope,facts)
   VALUES('command',command::text||':'||item.product_id::text,'stockChanged','business',
    jsonb_build_object('commandId',command,'productId',item.product_id::text,'name',item.name,'unit',item.unit,'delta',item.delta::text,'before',before_total::text,'after',total::text)) ON CONFLICT DO NOTHING;
   IF (before_total>0 AND total=0) OR total>0 THEN
    PERFORM gf.record_notice('exhausted:'||item.product_id::text,'exhausted','info',item.name||': Produkt vollständig aufgebraucht',
     jsonb_build_object('productId',item.product_id::text,'unit',item.unit,'before',before_total::text,'after',total::text),total=0,'empty');
   END IF;
  END LOOP;
 ELSIF action_name='shopping.finish' THEN
  INSERT INTO gf.notification_events(source_kind,source_key,kind,scope,facts)
   SELECT 'command',command::text,'shoppingCompleted','business',jsonb_build_object('commandId',command,'historyGroupId',id::text,'title','Einkauf abgeschlossen') FROM gf.activity_groups WHERE command_id=command ON CONFLICT DO NOTHING;
 END IF;
END $$;
-- User changes invalidate current consent atomically, including operator actions.
CREATE FUNCTION gf.mail_invalidate_user() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 IF NEW.email IS DISTINCT FROM OLD.email OR NEW.active IS DISTINCT FROM OLD.active OR NEW.role IS DISTINCT FROM OLD.role THEN
  UPDATE gf.mail_preferences SET confirmed_address=NULL,confirmed_revision=NULL,confirmed_generation=NULL,confirmed_at=NULL,revision=revision+1 WHERE user_id=NEW.id;
  UPDATE gf.mail_outbox SET state='suppressed',finished_at=clock_timestamp(),last_error='recipient_changed' WHERE user_id=NEW.id AND state IN ('pending','leased','retry_wait');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER mail_invalidate_user AFTER UPDATE ON gf.users FOR EACH ROW EXECUTE FUNCTION gf.mail_invalidate_user();
-- Fixed administrative journal entries; never copy addresses, host credentials,
-- message bodies, ciphertext or provider responses into M3 history.
CREATE FUNCTION gf.mail_admin_note(action_name text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,gf AS $$
DECLARE actor uuid:=nullif(current_setting('gf.actor_id',true),'')::uuid; actor_label text; gid bigint;
BEGIN
 IF action_name NOT IN ('admin.smtp.save','admin.smtp.verify','admin.smtp.test','admin.smtp.enable','admin.smtp.pause','admin.smtp.reactivate') THEN RAISE EXCEPTION 'Invalid mail audit action'; END IF;
 SELECT display_name INTO actor_label FROM gf.users WHERE id=actor AND active AND role='admin' AND NOT must_change_password;
 IF actor_label IS NULL THEN RAISE EXCEPTION 'Administrator required'; END IF;
 INSERT INTO gf.activity_groups(scope,action,actor_user_id,actor_name,actor_kind) VALUES('admin',action_name,actor,actor_label,'user') RETURNING id INTO gid;
 INSERT INTO gf.activity_changes(group_id,object_type,object_id,object_name,after_value) VALUES(gid,'smtp','configuration','SMTP und Benachrichtigungen',jsonb_build_object('event',action_name));
END $$;
REVOKE ALL ON gf.notification_events,gf.smtp_config,gf.mail_control,gf.mail_preferences,gf.mail_schedule,gf.mail_outbox,gf.notification_delivery_state,gf.mail_outbox_items FROM PUBLIC;
REVOKE ALL ON FUNCTION gf.mail_notice_fact(),gf.mail_command_facts(uuid,text),gf.mail_invalidate_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION gf.mail_admin_note(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gf.mail_admin_note(text) TO gf_runtime;
GRANT SELECT ON gf.notification_events,gf.smtp_config,gf.mail_control,gf.mail_preferences,gf.mail_schedule,gf.mail_outbox,gf.notification_delivery_state,gf.mail_outbox_items TO gf_runtime,gf_backup;
GRANT INSERT,UPDATE,DELETE ON gf.notification_events,gf.mail_preferences,gf.mail_schedule,gf.mail_outbox,gf.notification_delivery_state,gf.mail_outbox_items TO gf_runtime;
GRANT UPDATE ON gf.smtp_config,gf.mail_control TO gf_runtime;
GRANT INSERT ON gf.notifications TO gf_runtime;
GRANT USAGE ON SEQUENCE gf.notification_events_id_seq TO gf_runtime;
GRANT SELECT ON SEQUENCE gf.notification_events_id_seq TO gf_backup;
GRANT EXECUTE ON FUNCTION gf.mail_notice_fact(),gf.mail_command_facts(uuid,text),gf.mail_invalidate_user() TO gf_runtime;
