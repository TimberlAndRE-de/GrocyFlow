CREATE DOMAIN gf.label AS text CHECK (length(VALUE) BETWEEN 1 AND 200 AND btrim(VALUE) <> '');
-- Unconstrained NUMERIC plus pre-coercion checks: no typmod rounding.
CREATE DOMAIN gf.quantity AS numeric CHECK (VALUE <> 'NaN'::numeric AND abs(VALUE) <= 1000000000000 AND scale(VALUE) <= 30);
CREATE DOMAIN gf.nonnegative AS gf.quantity CHECK (VALUE >= 0);
CREATE DOMAIN gf.positive AS gf.quantity CHECK (VALUE > 0);
CREATE DOMAIN gf.exact_integer AS numeric CHECK (abs(VALUE) < 1e60::numeric AND scale(VALUE)=0 AND VALUE <> 'NaN'::numeric);
CREATE TABLE gf.schema_contract (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), version integer NOT NULL CHECK(version > 0), migration_sha256 text NOT NULL CHECK(migration_sha256 ~ '^[a-f0-9]{64}$'));
-- Historical epochs remain referenced by immutable receipts after a restore rotation.
CREATE TABLE gf.command_epoch (epoch uuid PRIMARY KEY, active boolean NOT NULL DEFAULT true);
CREATE UNIQUE INDEX one_active_epoch ON gf.command_epoch(active) WHERE active;
INSERT INTO gf.command_epoch(epoch) VALUES(gen_random_uuid());
CREATE TABLE gf.quantity_units (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name gf.label NOT NULL, code text UNIQUE,
 dimension text NOT NULL CHECK(dimension IN ('mass','volume','count')),
 scale_n gf.exact_integer, scale_d gf.exact_integer,
 CHECK ((dimension = 'count' AND scale_n IS NULL AND scale_d IS NULL) OR (dimension <> 'count' AND scale_n IS NOT NULL AND scale_d IS NOT NULL AND scale_n > 0 AND scale_d > 0 AND gcd(scale_n,scale_d)=1))
);
CREATE TABLE gf.locations (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name gf.label NOT NULL, archived_at timestamptz);
INSERT INTO gf.locations(name) VALUES ('Mini-Lädchen');
INSERT INTO gf.quantity_units(name,code,dimension,scale_n,scale_d) VALUES ('Gramm','g','mass',1,1),('Kilogramm','kg','mass',1000,1),('Milliliter','ml','volume',1,1),('Liter','l','volume',1000,1),('Stück','piece','count',NULL,NULL),('Packung','package','count',NULL,NULL);
CREATE TABLE gf.product_types (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name gf.label NOT NULL, unit_id bigint NOT NULL REFERENCES gf.quantity_units, minimum gf.nonnegative NOT NULL DEFAULT 0, version bigint NOT NULL DEFAULT 1 CHECK(version>0), archived_at timestamptz);
CREATE TABLE gf.product_images (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, sha256 text NOT NULL UNIQUE CHECK(sha256 ~ '^[a-f0-9]{64}$'), file_key text NOT NULL UNIQUE CHECK(file_key ~ '^[a-f0-9]{64}\.(jpg|png|webp)$'), mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')), bytes bigint NOT NULL CHECK(bytes BETWEEN 1 AND 10485760), width integer NOT NULL CHECK(width BETWEEN 1 AND 10000), height integer NOT NULL CHECK(height BETWEEN 1 AND 10000), source text NOT NULL, license text NOT NULL, credit text NOT NULL);
CREATE TABLE gf.products (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name gf.label NOT NULL, state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','active','archived')),
 stock_unit_id bigint NOT NULL REFERENCES gf.quantity_units, purchase_unit_id bigint NOT NULL REFERENCES gf.quantity_units, consume_unit_id bigint NOT NULL REFERENCES gf.quantity_units,
 default_location_id bigint NOT NULL REFERENCES gf.locations, type_id bigint REFERENCES gf.product_types, image_id bigint REFERENCES gf.product_images,
 version bigint NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(id,stock_unit_id)
);
CREATE TABLE gf.barcodes (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, code text COLLATE "C" NOT NULL UNIQUE CHECK(length(code) BETWEEN 1 AND 200 AND code !~ '[[:cntrl:]]'), product_id bigint NOT NULL REFERENCES gf.products, unit_id bigint NOT NULL REFERENCES gf.quantity_units, package_amount gf.positive NOT NULL, version bigint NOT NULL DEFAULT 1 CHECK(version>0), archived_at timestamptz);
CREATE TABLE gf.quantity_conversions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, product_id bigint NOT NULL REFERENCES gf.products,
 from_unit_id bigint NOT NULL REFERENCES gf.quantity_units, to_unit_id bigint NOT NULL REFERENCES gf.quantity_units,
 numerator gf.exact_integer NOT NULL CHECK(numerator>0), denominator gf.exact_integer NOT NULL CHECK(denominator>0), evidence jsonb NOT NULL CHECK(jsonb_typeof(evidence)='object'), version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 CHECK(from_unit_id<to_unit_id), CHECK(gcd(numerator,denominator)=1), UNIQUE(product_id,from_unit_id,to_unit_id)
);
CREATE TABLE gf.categories (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, provider text NOT NULL CHECK(provider IN ('off','local')), external_tag text, labels jsonb NOT NULL CHECK(jsonb_typeof(labels)='object'), taxonomy_revision text, archived_at timestamptz, UNIQUE(provider,external_tag));
CREATE TABLE gf.category_edges (parent_id bigint NOT NULL REFERENCES gf.categories, child_id bigint NOT NULL REFERENCES gf.categories, taxonomy_revision text NOT NULL, PRIMARY KEY(parent_id,child_id), CHECK(parent_id<>child_id));
-- Serialize taxonomy edges before checking reachability, including concurrent clients.
CREATE FUNCTION gf.check_category_dag() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(470041,1);
 IF EXISTS (WITH RECURSIVE descendants(id) AS (SELECT NEW.child_id UNION SELECT e.child_id FROM gf.category_edges e JOIN descendants d ON e.parent_id=d.id) SELECT 1 FROM descendants WHERE id=NEW.parent_id) THEN RAISE EXCEPTION 'category cycle' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER category_dag BEFORE INSERT OR UPDATE ON gf.category_edges FOR EACH ROW EXECUTE FUNCTION gf.check_category_dag();
CREATE TABLE gf.product_external_snapshots (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, product_id bigint NOT NULL REFERENCES gf.products, provider text NOT NULL CHECK(provider='off'), code text NOT NULL, api_version text NOT NULL, revision text, retrieved_at timestamptz NOT NULL, response jsonb NOT NULL CHECK(jsonb_typeof(response)='object' AND pg_column_size(response)<=1048576), sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'), source text NOT NULL, license text NOT NULL);
CREATE TABLE gf.product_profile (product_id bigint PRIMARY KEY REFERENCES gf.products, metadata jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(metadata)='object' AND pg_column_size(metadata)<=262144), provenance jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(provenance)='object'), overrides jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(overrides)='object' AND pg_column_size(overrides)<=262144), version bigint NOT NULL DEFAULT 1 CHECK(version>0));
CREATE TABLE gf.product_categories (product_id bigint NOT NULL REFERENCES gf.products, category_id bigint NOT NULL REFERENCES gf.categories, origin text NOT NULL CHECK(origin IN ('off','manual')), snapshot_id bigint REFERENCES gf.product_external_snapshots, excluded boolean NOT NULL DEFAULT false, PRIMARY KEY(product_id,category_id,origin), CHECK(origin<>'off' OR snapshot_id IS NOT NULL));
CREATE TABLE gf.type_suggestion_rules (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, type_id bigint NOT NULL REFERENCES gf.product_types, category_id bigint REFERENCES gf.categories, conditions jsonb NOT NULL CHECK(jsonb_typeof(conditions)='object' AND pg_column_size(conditions)<=16384), confirmed boolean NOT NULL DEFAULT false, enabled boolean NOT NULL DEFAULT false, version bigint NOT NULL DEFAULT 1 CHECK(version>0), CHECK(NOT enabled OR confirmed));
CREATE TABLE gf.idempotency_records (command_id uuid PRIMARY KEY, epoch uuid NOT NULL REFERENCES gf.command_epoch(epoch), action gf.label NOT NULL, request_sha256 text NOT NULL CHECK(request_sha256 ~ '^[a-f0-9]{64}$'), receipt jsonb NOT NULL CHECK(jsonb_typeof(receipt)='object' AND pg_column_size(receipt)<=65536), completed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE gf.stock_batches (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, product_id bigint NOT NULL, unit_id bigint NOT NULL, location_id bigint NOT NULL REFERENCES gf.locations,
 remaining gf.nonnegative NOT NULL, due_date date CHECK(due_date IS NULL OR (isfinite(due_date) AND due_date <> DATE '2999-12-31')), date_kind text NOT NULL DEFAULT 'unknown' CHECK(date_kind IN ('unknown','best_before','use_by')),
 received_at timestamptz NOT NULL DEFAULT now(), version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 FOREIGN KEY(product_id,unit_id) REFERENCES gf.products(id,stock_unit_id), UNIQUE(id,product_id,unit_id,location_id), CHECK(due_date IS NOT NULL OR date_kind='unknown')
);
CREATE TABLE gf.inventory_operations (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('purchase','consume','initial_balance')), command_id uuid UNIQUE REFERENCES gf.idempotency_records DEFERRABLE INITIALLY DEFERRED, occurred_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE gf.inventory_movements (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, operation_id bigint NOT NULL REFERENCES gf.inventory_operations, batch_id bigint NOT NULL, product_id bigint NOT NULL, unit_id bigint NOT NULL, location_id bigint NOT NULL, delta gf.quantity NOT NULL CHECK(delta<>0), quantity_snapshot jsonb NOT NULL CHECK(jsonb_typeof(quantity_snapshot)='object'), FOREIGN KEY(batch_id,product_id,unit_id,location_id) REFERENCES gf.stock_batches(id,product_id,unit_id,location_id));
CREATE TABLE gf.shopping_lists (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, active boolean NOT NULL DEFAULT true, version bigint NOT NULL DEFAULT 1 CHECK(version>0));
CREATE UNIQUE INDEX one_active_list ON gf.shopping_lists(active) WHERE active;
CREATE TABLE gf.shopping_entries (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, list_id bigint NOT NULL REFERENCES gf.shopping_lists, kind text NOT NULL CHECK(kind IN ('type','free')), type_id bigint REFERENCES gf.product_types, text gf.label, done boolean NOT NULL DEFAULT false, version bigint NOT NULL DEFAULT 1 CHECK(version>0), UNIQUE(id,kind), CHECK((kind='type' AND type_id IS NOT NULL AND text IS NULL) OR (kind='free' AND type_id IS NULL AND text IS NOT NULL)));
CREATE UNIQUE INDEX shopping_type ON gf.shopping_entries(list_id,type_id) WHERE type_id IS NOT NULL;
CREATE TABLE gf.manual_shopping_demand (entry_id bigint PRIMARY KEY, kind text NOT NULL DEFAULT 'type' CHECK(kind='type'), numerator gf.exact_integer NOT NULL DEFAULT 0 CHECK(numerator>=0), denominator gf.exact_integer NOT NULL DEFAULT 1 CHECK(denominator>0), package_requests integer NOT NULL DEFAULT 0 CHECK(package_requests BETWEEN 0 AND 10000), FOREIGN KEY(entry_id,kind) REFERENCES gf.shopping_entries(id,kind), CHECK(gcd(numerator,denominator)=1 AND numerator<=1000000000000::numeric*denominator));
CREATE TABLE gf.application_settings (key text PRIMARY KEY CHECK(key IN ('timezone')), value jsonb NOT NULL CHECK(jsonb_typeof(value)='string'), version bigint NOT NULL DEFAULT 1 CHECK(version>0));
-- Protect the meaning of existing type demand; explicit conversion/reassignment is later business work.
CREATE FUNCTION gf.protect_type_unit() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,gf AS $$
BEGIN
 IF NEW.unit_id <> OLD.unit_id AND (EXISTS(SELECT 1 FROM gf.products WHERE type_id=OLD.id) OR EXISTS(SELECT 1 FROM gf.shopping_entries WHERE type_id=OLD.id)) THEN RAISE EXCEPTION 'referenced type unit is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER type_unit BEFORE UPDATE ON gf.product_types FOR EACH ROW EXECUTE FUNCTION gf.protect_type_unit();
CREATE VIEW gf.stock_totals AS SELECT product_id,unit_id,sum(remaining)::text AS amount FROM gf.stock_batches GROUP BY product_id,unit_id;
CREATE INDEX products_name ON gf.products(name,id);
CREATE INDEX types_name ON gf.product_types(name,id);
CREATE INDEX batches_fefo ON gf.stock_batches(product_id,due_date ASC NULLS LAST,received_at,id) WHERE remaining>0;
CREATE INDEX batches_location ON gf.stock_batches(location_id,due_date);
CREATE INDEX snapshot_product_time ON gf.product_external_snapshots(product_id,retrieved_at);
CREATE INDEX entries_list_done ON gf.shopping_entries(list_id,done,id);
CREATE INDEX movements_batch ON gf.inventory_movements(batch_id);
CREATE INDEX receipts_time ON gf.idempotency_records(completed_at);
-- Every referencing key needs an access path for joins and parent integrity checks.
DO $$
DECLARE c record; columns_sql text;
BEGIN
 FOR c IN SELECT k.conname,k.conkey,k.conrelid,t.relname FROM pg_constraint k JOIN pg_class t ON t.oid=k.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE k.contype='f' AND n.nspname='gf' LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.conrelid AND i.indisvalid AND i.indpred IS NULL AND (i.indkey::text || ' ') LIKE (array_to_string(c.conkey,' ') || ' %')) THEN
   SELECT string_agg(quote_ident(a.attname),',' ORDER BY u.ord) INTO columns_sql FROM unnest(c.conkey) WITH ORDINALITY AS u(attnum,ord) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=u.attnum;
   EXECUTE format('CREATE INDEX %I ON gf.%I (%s)','fk_' || md5(c.relname || c.conname),c.relname,columns_sql);
  END IF;
 END LOOP;
END $$;
-- No PUBLIC privileges; runtime cannot administer schemas, mutate receipts/audit/images or taxonomy in place.
REVOKE ALL ON ALL TABLES IN SCHEMA gf FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gf FROM PUBLIC;
GRANT SELECT ON ALL TABLES IN SCHEMA gf TO gf_runtime,gf_backup;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA gf TO gf_runtime;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA gf TO gf_backup;
GRANT INSERT,UPDATE ON gf.locations,gf.product_types,gf.products,gf.barcodes,gf.quantity_conversions,gf.product_profile,gf.product_categories,gf.type_suggestion_rules,gf.stock_batches,gf.shopping_lists,gf.shopping_entries,gf.manual_shopping_demand,gf.application_settings TO gf_runtime;
GRANT DELETE ON gf.shopping_entries,gf.manual_shopping_demand,gf.product_categories TO gf_runtime;
GRANT INSERT ON gf.product_images,gf.product_external_snapshots,gf.inventory_operations,gf.inventory_movements,gf.idempotency_records TO gf_runtime;
GRANT EXECUTE ON FUNCTION gf.check_category_dag() TO gf_runtime;
GRANT EXECUTE ON FUNCTION gf.protect_type_unit() TO gf_runtime;
