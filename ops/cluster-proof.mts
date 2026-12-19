import assert from 'node:assert/strict';
import pg from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, readdir, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { readConfig, connection, type Config } from './shared.mts';
const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const identifier = (value: string) => '"' + value.replaceAll('"', '""') + '"';
export type Proof = Awaited<ReturnType<typeof clusterProof>>;
export function validateDatabaseCollation(db: {
  datname: string;
  datcollversion: string | null;
  actual: string | null;
}) {
  // initdb deliberately clears template0's recorded version. Keep both null
  // and actual version in the before/after proof; all other DBs stay strict.
  if (db.datcollversion === null && db.datname === 'template0') return;
  assert.equal(
    db.datcollversion,
    db.actual,
    'Database collation mismatch: ' + db.datname,
  );
}
export async function clusterProof(c: Config, imagesRoot: string) {
  const admin = new pg.Client(connection(c, 'admin'));
  await admin.connect();
  const pass = '/tmp/gf-proof-' + randomUUID();
  try {
    await writeFile(pass, `${c.host}:5432:*:postgres:${c.adminPassword}\n`, {
      mode: 0o600,
      flag: 'wx',
    });
    const version = Number(
      (await admin.query("SELECT current_setting('server_version_num') AS v"))
        .rows[0].v,
    );
    assert.ok(version >= 180007 && version < 190000, 'PG18 >=18.7 required');
    const cluster = (
      await admin.query(
        "SELECT system_identifier::text,current_setting('data_directory') AS data_directory FROM pg_control_system()",
      )
    ).rows[0];
    const control = (await admin.query('SELECT * FROM pg_control_init()'))
      .rows[0];
    const roleSettings = hash(
      JSON.stringify(
        (
          await admin.query(
            'SELECT * FROM pg_db_role_setting ORDER BY setdatabase,setrole',
          )
        ).rows,
      ),
    );
    const tablespaces = (
      await admin.query(
        'SELECT spcname,spcowner,spcacl::text,pg_tablespace_location(oid) AS location FROM pg_tablespace ORDER BY spcname',
      )
    ).rows;
    const settings = (
      await admin.query(
        "SELECT name,setting FROM pg_settings WHERE name IN ('fsync','full_page_writes','synchronous_commit','shared_preload_libraries','data_checksums','wal_level','server_encoding','password_encryption') ORDER BY name",
      )
    ).rows;
    const roles = hash(
      JSON.stringify(
        (await admin.query('SELECT * FROM pg_authid ORDER BY rolname')).rows,
      ),
    );
    const memberships = hash(
      JSON.stringify(
        (
          await admin.query(
            'SELECT * FROM pg_auth_members ORDER BY roleid,member,grantor',
          )
        ).rows,
      ),
    );
    const databases = (
      await admin.query(
        'SELECT datname,datdba,encoding,datlocprovider,datcollate,datctype,datlocale,datcollversion,datacl::text,pg_database_collation_actual_version(oid) AS actual FROM pg_database ORDER BY datname',
      )
    ).rows;
    for (const db of databases) validateDatabaseCollation(db);
    const contents: Record<string, unknown> = {};
    for (const db of databases.filter((d) => d.datname !== 'template0')) {
      const client = new pg.Client({
        ...connection(c, 'admin'),
        database: db.datname,
      });
      await client.connect();
      try {
        if (db.datname === c.database)
          assert.equal(
            (await client.query('SELECT version FROM gf.schema_contract'))
              .rows[0]?.version,
            5,
            'Existing schema 5 required',
          );
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const collations = (
          await client.query(
            'SELECT n.nspname,c.collname,c.collprovider,c.collisdeterministic,c.collencoding,c.collcollate,c.collctype,c.colllocale,c.collversion,pg_collation_actual_version(c.oid) AS actual FROM pg_collation c JOIN pg_namespace n ON n.oid=c.collnamespace ORDER BY n.nspname,c.collname,c.collencoding',
          )
        ).rows;
        for (const col of collations)
          if (col.collversion !== null)
            assert.equal(col.collversion, col.actual, 'Collation mismatch');
        const extensions = (
          await client.query(
            'SELECT e.extname,e.extversion,e.extowner,e.extnamespace,EXISTS(SELECT 1 FROM pg_available_extension_versions a WHERE a.name=e.extname AND a.version=e.extversion) AS available FROM pg_extension e ORDER BY extname',
          )
        ).rows;
        assert.ok(
          extensions.every((e) => e.available),
          'Installed extension unavailable in candidate',
        );
        const relations = (
          await client.query(
            "SELECT n.nspname,c.relname,c.relkind,c.relowner,c.relacl::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%' ORDER BY n.nspname,c.relname",
          )
        ).rows;
        const tables: Record<string, unknown> = {};
        assert.ok(
          !relations.some((r) => r.relkind === 'f'),
          'Foreign tables require a separate integrity plan',
        );
        for (const rel of relations) {
          const target =
            identifier(rel.nspname) + '.' + identifier(rel.relname);
          if (['r', 'p', 'm'].includes(rel.relkind)) {
            // Bounded client memory, deterministic byte ordering; no SQL string_agg.
            await client.query(
              `DECLARE gf_proof NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS value FROM ${target} t ORDER BY row_to_json(t)::text COLLATE "C"`,
            );
            const digest = createHash('sha256');
            let rows = 0;
            for (;;) {
              const batch = (await client.query('FETCH 1000 FROM gf_proof'))
                .rows;
              if (!batch.length) break;
              for (const row of batch) {
                digest.update(row.value + '\n');
                rows++;
              }
            }
            await client.query('CLOSE gf_proof');
            tables[target] = { rows, sha256: digest.digest('hex') };
          } else if (rel.relkind === 'S')
            tables[target] = (
              await client.query(
                `SELECT last_value::text,is_called FROM ${target}`,
              )
            ).rows;
        }
        await client.query(
          "DECLARE gf_lo NO SCROLL CURSOR FOR SELECT loid,pageno,encode(data,'hex') AS data FROM pg_largeobject ORDER BY loid,pageno",
        );
        const loDigest = createHash('sha256');
        for (;;) {
          const batch = (await client.query('FETCH 1000 FROM gf_lo')).rows;
          if (!batch.length) break;
          for (const row of batch) loDigest.update(JSON.stringify(row) + '\n');
        }
        await client.query('CLOSE gf_lo');
        const largeObjects = loDigest.digest('hex');
        const largeObjectPermissions = hash(
          JSON.stringify(
            (
              await client.query(
                'SELECT * FROM pg_largeobject_metadata ORDER BY oid',
              )
            ).rows,
          ),
        );
        const defaults = (
          await client.query('SELECT * FROM pg_default_acl ORDER BY oid')
        ).rows;
        const schemas = (
          await client.query(
            "SELECT nspname,nspowner,nspacl::text FROM pg_namespace WHERE nspname NOT LIKE 'pg_temp%' AND nspname NOT LIKE 'pg_toast_temp%' ORDER BY nspname",
          )
        ).rows;
        await client.query('COMMIT');
        const dumped = spawnSync(
          'pg_dump',
          ['--schema-only', '--dbname', db.datname],
          {
            encoding: 'utf8',
            env: {
              ...process.env,
              PGHOST: c.host,
              PGUSER: 'postgres',
              PGPORT: '5432',
              PGPASSFILE: pass,
            },
            maxBuffer: 64 * 1024 * 1024,
          },
        );
        if (dumped.status !== 0) throw Error('Schema dump failed');
        const schema = hash(
          dumped.stdout
            .split('\n')
            .filter(
              (l) =>
                !/^-- Dumped (?:from|by) /.test(l) &&
                !/^\\(?:un)?restrict /.test(l),
            )
            .join('\n'),
        );
        contents[db.datname] = {
          collations,
          extensions,
          relations,
          tables,
          largeObjects,
          largeObjectPermissions,
          defaults,
          schemas,
          schema,
        };
      } finally {
        await client.end();
      }
    }
    const files: Record<string, string> = {};
    async function walk(dir: string, prefix = '') {
      for (const name of (await readdir(dir)).sort()) {
        const path = join(dir, name),
          relative = prefix + name,
          stat = await lstat(path);
        assert.ok(!stat.isSymbolicLink(), 'Image symlink refused');
        if (stat.isDirectory()) await walk(path, relative + '/');
        else {
          assert.ok(stat.isFile());
          files[relative] = hash((await readFile(path)).toString('base64'));
        }
      }
    }
    await walk(imagesRoot);
    return {
      version,
      cluster,
      control,
      roleSettings,
      tablespaces,
      settings,
      roles,
      memberships,
      databases,
      contents,
      files,
    };
  } finally {
    await admin.end();
    await unlink(pass).catch(() => {});
  }
}
export function compareProof(before: Proof, after: Proof) {
  assert.ok(
    after.version >= before.version && after.version < 190000,
    'Minor downgrade/major change refused',
  );
  const { version: oldVersion, ...oldState } = before,
    { version: newVersion, ...newState } = after;
  assert.ok(oldVersion >= 180007 && newVersion >= 180007);
  assert.deepEqual(
    newState,
    oldState,
    'Cluster/data/schema/roles/permissions/files changed',
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [action, file] = process.argv.slice(2);
  if (
    !['capture', 'compare'].includes(action) ||
    !file?.startsWith('/backups/')
  )
    throw Error(
      'Explicit capture/compare and private /backups target required',
    );
  const proof = await clusterProof(
    await readConfig(
      process.env.GF_OPERATOR_CONFIG_FILE || '/run/secrets/operator.json',
    ),
    '/images',
  );
  if (action === 'capture')
    await writeFile(file, JSON.stringify(proof), { mode: 0o600, flag: 'wx' });
  else compareProof(JSON.parse(await readFile(file, 'utf8')), proof);
  console.log('Private cluster proof ' + action + ' passed');
}
