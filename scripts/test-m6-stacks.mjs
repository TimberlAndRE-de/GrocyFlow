import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
const id = 'gfm6' + randomBytes(6).toString('hex');
function run(args, input) {
  const r = spawnSync('docker', args, { input, encoding: 'utf8' });
  if (r.status !== 0) throw Error(r.stderr.slice(-1400));
  return r.stdout.trim();
}
const households = [1, 2].map((n) => {
  const p = randomBytes(32).toString('hex'),
    name = id + n,
    origin = 'http://house' + n + '.invalid:3000';
  const config = JSON.stringify({
    services: {
      'db-m5': {
        image: 'postgres:18-trixie',
        pull_policy: 'never',
        restart: 'no',
        environment: { POSTGRES_PASSWORD: p, POSTGRES_DB: 'grocyflow' },
        volumes: ['db:/var/lib/postgresql'],
        healthcheck: {
          test: [
            'CMD',
            'pg_isready',
            '-h',
            '127.0.0.1',
            '-U',
            'postgres',
            '-d',
            'grocyflow',
          ],
          interval: '2s',
          retries: 30,
        },
      },
      app: {
        image: 'grocyflow:m6-runtime',
        pull_policy: 'never',
        restart: 'no',
        read_only: true,
        cap_drop: ['ALL'],
        security_opt: ['no-new-privileges:true'],
        environment: {
          GF_DATABASE_URL: 'postgres://gf_app:' + p + '@db-m5:5432/grocyflow',
          GF_IMAGE_DIR: '/data/images',
          GF_HOUSEHOLD_NAME: 'Fixture-' + n,
          ORIGIN: origin,
        },
        volumes: ['images:/data/images'],
        networks: { default: { aliases: ['house' + n + '.invalid'] } },
      },
    },
    volumes: { db: {}, images: {} },
    networks: { default: { internal: true } },
  });
  const compose = (...args) =>
    run(['compose', '-p', name, '-f', '-', ...args], config);
  function operator(action) {
    return run(
      [
        'run',
        '--rm',
        '--network',
        name + '_default',
        '--cap-drop',
        'ALL',
        '-v',
        name + '_images:/data/images',
        '-v',
        name + '_sets:/data/sets',
        '-i',
        '--entrypoint',
        'node',
        'grocyflow:m6-operator',
        '--input-type=module',
      ],
      `
import assert from 'node:assert/strict';
import {bootstrap,restore,validateCurrent,acknowledge} from './ops/operator.mts';
import {backup,verifyBackup} from './ops/backup.mts';
import {migrate} from './scripts/db-migrate.mts';
import {client,url} from './ops/shared.mts';
import {Identity,provisionAdmin} from './src/lib/server/identity.ts';
import {Database} from './src/lib/server/database/database.ts';
import {InventoryEngine} from './src/lib/server/inventory/engine.ts';
import {withActor} from './src/lib/server/auth-context.ts';
import {ImageStore} from './src/lib/server/catalog/images.ts';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
const p='${p}',n=${n},c={version:1,host:'db-m5',database:'grocyflow',adminPassword:p,runtimePassword:p,migrationPassword:p,backupPassword:p,backupKey:p},images='/data/images';
` + action,
    )
      .split('\n')
      .at(-1);
  }
  function probe(own, other, foreign = '') {
    return run(
      ['exec', '-i', compose('ps', '-q', 'app'), 'node', '--input-type=module'],
      `
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const base=process.env.ORIGIN;
let page;
for(let i=0;i<60;i++){try{page=await fetch(base+'/login');break}catch{await new Promise(r=>setTimeout(r,300))}}
assert.equal(page.status,200);
assert.ok(!(await page.text()).includes('Fixture-'));
const pre=page.headers.getSetCookie().find(c=>c.startsWith('__Host-grocyflow-login=')).split(';')[0];
const login=await fetch(base+'/login',{method:'POST',headers:{Origin:base,Accept:'text/html',Cookie:pre},body:new URLSearchParams({username:'test.admin',password:'Synthetic personal password',csrf:pre.split('=')[1]}),redirect:'manual'});
assert.equal(login.status,303);
const cookie=login.headers.getSetCookie().find(c=>c.startsWith('__Host-grocyflow-v1=')).split(';')[0];
const headers={Cookie:cookie},home=await fetch(base+'/',{headers});
assert.equal(home.status,200);
const html=await home.text();assert.ok(html.includes('Fixture-${n}'));assert.ok(!html.includes('Fixture-${3 - n}'));
const url=base+'/api/images/${own}';
const res=await fetch(url,{headers});
assert.equal(res.status,200);
assert.equal(res.headers.get('cache-control'),'private, no-cache');
assert.equal(createHash('sha256').update(new Uint8Array(await res.arrayBuffer())).digest('hex'),'${own}');
assert.equal((await fetch(url,{headers:{...headers,'If-None-Match':res.headers.get('etag')}})).status,304);
assert.equal((await fetch(base+'/api/images/${other}',{headers})).status,404);
assert.equal((await fetch(url,{headers:{Cookie:'${foreign}'}})).status,401);
console.log(cookie);
`,
    )
      .split('\n')
      .at(-1);
  }
  return { name, compose, operator, probe };
});
const [a, b] = households;
const created = [];
try {
  for (const h of households) {
    h.compose('up', '-d', '--wait', 'db-m5');
    created.push(h);
    run(['volume', 'create', h.name + '_sets']);
    run([
      'run',
      '--rm',
      '--network',
      'none',
      '--user',
      '0',
      '--entrypoint',
      'chown',
      '-v',
      h.name + '_sets:/sets',
      'grocyflow:m6-operator',
      '1000:1000',
      '/sets',
    ]);
    h.hash = h.operator(`
await bootstrap(c);await migrate(url(c,'migration'),9);
const m=await client(c,'migration');await m.query('SET ROLE gf_migration');
const admin={username:'test.admin',displayName:'Test Admin',password:'Synthetic initial password'};
await provisionAdmin(m,admin);await assert.rejects(provisionAdmin(m,admin));await m.end();
const db=new Database(url(c,'runtime'),4,{schemaVersion:9}),identity=new Identity(db);
async function login(password){const l=await identity.login(admin.username,password,'127.0.0.1',true);return identity.session(l.token)}
const first=await login(admin.password);assert.equal(first.mustChangePassword,true);await identity.changePassword(first,admin.password,'Synthetic personal password');
const actor=await login('Synthetic personal password');assert.equal(actor.mustChangePassword,false);
const stock=new InventoryEngine(db),unit=(await db.read("SELECT id::text FROM gf.quantity_units WHERE code='g'"))[0].id,locationId=(await db.read("SELECT id::text FROM gf.locations LIMIT 1"))[0].id,epoch=await stock.epoch();
await withActor(actor,()=>stock.execute({protocol:1,commandId:randomUUID(),epoch,action:'inventory.purchase',payload:{barcode:'0000000000017',draft:{name:'Same product',stockUnitId:unit,packageUnitId:unit,packageAmount:n+'.25',locationId,ownerConfirmed:true},due:{date:null,kind:'unknown'}}}));
const png=await sharp({create:{width:16,height:16,channels:3,background:n===1?'red':'blue'}}).png().toBuffer();
const i=await new ImageStore(images,async()=>new Response(png,{headers:{'Content-Type':'image/png'}})).prepare('https://images.openfoodfacts.org/images/products/synthetic.png');
await db.transaction(async x=>{await x.query('INSERT INTO gf.product_images(sha256,file_key,mime,bytes,width,height,source,license,credit) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[i.sha256,i.file_key,i.mime,i.bytes,i.width,i.height,i.source,i.license,i.credit]);await x.query('UPDATE gf.products SET image_id=(SELECT id FROM gf.product_images WHERE sha256=$1)',[i.sha256])});
await db.close();console.log(i.sha256)`);
    assert.match(h.hash, /^[a-f0-9]{64}$/);
    h.compose('up', '-d', 'app');
  }
  assert.notEqual(a.hash, b.hash);
  const ca = a.probe(a.hash, b.hash),
    cb = b.probe(b.hash, a.hash, ca);
  a.probe(a.hash, b.hash, cb);
  console.log('PASS isolated cookies and images', a.hash, b.hash);
  for (const h of households) {
    h.path = h.operator(
      "const path=await backup(c,'/data/sets',images);await verifyBackup(c,path);console.log(path)",
    );
    assert.match(h.path, /^\/data\/sets\/[a-zA-Z0-9_.-]+$/);
  }
  b.operator("await assert.rejects(verifyBackup(c,'" + a.path + "'))");
  a.compose('restart', 'app');
  a.probe(a.hash, b.hash, cb);
  a.compose('down', '--volumes');
  a.compose('up', '-d', '--wait', 'db-m5');
  a.operator(
    `await bootstrap(c);const path='${a.path}';const manifest=await verifyBackup(c,path);await restore(c,path,images);await validateCurrent(c,images);await acknowledge(c,images,manifest.id)`,
  );
  a.compose('up', '-d', 'app');
  a.probe(a.hash, b.hash, ca);
  b.probe(b.hash, a.hash, ca);
  for (const h of households)
    h.operator(
      "const db=new Database(url(c,'runtime'),4,{schemaVersion:9});assert.equal((await db.read('SELECT amount FROM gf.stock_totals'))[0].amount,n+'.25');await db.close()",
    );
  console.log('PASS A restart and fresh restore, B unchanged');
} finally {
  for (const h of created) {
    h.compose('down', '--volumes');
    run(['volume', 'rm', h.name + '_sets']);
  }
}
