CREATE TABLE gf.auth_state(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),instance_id uuid NOT NULL DEFAULT gen_random_uuid(),generation uuid NOT NULL DEFAULT gen_random_uuid(),bootstrapped boolean NOT NULL DEFAULT false);
INSERT INTO gf.auth_state(singleton) VALUES(true);
CREATE TABLE gf.users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),username text COLLATE "C" NOT NULL UNIQUE CHECK(username ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),display_name gf.label NOT NULL,role text NOT NULL CHECK(role IN ('admin','user')),password_hash text NOT NULL CHECK(password_hash LIKE '$argon2id$%'),active boolean NOT NULL DEFAULT true,must_change_password boolean NOT NULL DEFAULT true,temporary_expires_at timestamptz,last_login_at timestamptz,version bigint NOT NULL DEFAULT 1 CHECK(version>0),created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE gf.sessions(token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),user_id uuid NOT NULL REFERENCES gf.users,context uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),generation uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL,revoked_at timestamptz,persistent boolean NOT NULL DEFAULT false,CHECK(expires_at>created_at));
CREATE INDEX sessions_user ON gf.sessions(user_id);
CREATE INDEX sessions_expiry ON gf.sessions(expires_at) WHERE revoked_at IS NULL;
CREATE TABLE gf.login_rate_limits(key text PRIMARY KEY CHECK(key ~ '^[a-f0-9]{64}$'),attempts integer NOT NULL CHECK(attempts>0),until timestamptz NOT NULL);
CREATE INDEX login_limits_expiry ON gf.login_rate_limits(until);
CREATE TABLE gf.user_preferences(user_id uuid PRIMARY KEY REFERENCES gf.users,value jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(value)='object' AND pg_column_size(value)<=8192),version bigint NOT NULL DEFAULT 1);
ALTER TABLE gf.idempotency_records ADD COLUMN actor_user_id uuid REFERENCES gf.users;
ALTER TABLE gf.inventory_operations ADD COLUMN actor_user_id uuid REFERENCES gf.users;
ALTER TABLE gf.command_cancellations ADD COLUMN actor_user_id uuid REFERENCES gf.users;
CREATE INDEX receipt_actor ON gf.idempotency_records(actor_user_id);
CREATE INDEX operation_actor ON gf.inventory_operations(actor_user_id);
CREATE INDEX cancellation_actor ON gf.command_cancellations(actor_user_id);
CREATE FUNCTION gf.bind_command_actor() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
DECLARE actor uuid;
BEGIN
 actor:=nullif(current_setting('gf.actor_id',true),'')::uuid;
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM gf.users WHERE id=actor AND active AND NOT must_change_password) THEN RAISE EXCEPTION 'authenticated actor required' USING ERRCODE='42501'; END IF;
 NEW.actor_user_id:=actor;
 RETURN NEW;
END $$;
CREATE TRIGGER receipt_actor BEFORE INSERT ON gf.idempotency_records FOR EACH ROW EXECUTE FUNCTION gf.bind_command_actor();
CREATE TRIGGER operation_actor BEFORE INSERT ON gf.inventory_operations FOR EACH ROW EXECUTE FUNCTION gf.bind_command_actor();
CREATE TRIGGER cancellation_actor BEFORE INSERT ON gf.command_cancellations FOR EACH ROW EXECUTE FUNCTION gf.bind_command_actor();
CREATE FUNCTION gf.protect_last_admin() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'deactivate accounts instead'; END IF;
 IF NEW.username<>OLD.username THEN RAISE EXCEPTION 'login names are immutable'; END IF;
 IF OLD.active AND OLD.role='admin' AND (NOT NEW.active OR NEW.role<>'admin') THEN
  PERFORM pg_advisory_xact_lock(470100,1);
  IF NOT EXISTS(SELECT 1 FROM gf.users WHERE active AND role='admin' AND id<>OLD.id) THEN RAISE EXCEPTION 'last active administrator'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_admin BEFORE UPDATE OR DELETE ON gf.users FOR EACH ROW EXECUTE FUNCTION gf.protect_last_admin();
REVOKE ALL ON gf.auth_state,gf.users,gf.sessions,gf.login_rate_limits,gf.user_preferences FROM PUBLIC;
REVOKE ALL ON FUNCTION gf.bind_command_actor(),gf.protect_last_admin() FROM PUBLIC;
GRANT SELECT ON gf.auth_state,gf.users,gf.sessions,gf.login_rate_limits,gf.user_preferences TO gf_runtime,gf_backup;
GRANT UPDATE(password_hash,must_change_password,temporary_expires_at,last_login_at,version) ON gf.users TO gf_runtime;
GRANT INSERT,UPDATE,DELETE ON gf.sessions,gf.login_rate_limits TO gf_runtime;
GRANT INSERT,UPDATE ON gf.user_preferences TO gf_runtime;
GRANT EXECUTE ON FUNCTION gf.bind_command_actor(),gf.protect_last_admin() TO gf_runtime;
