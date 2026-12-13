import { execFileSync } from 'node:child_process';
const name = process.env.GROCY_TEST_CONTAINER || 'grocyflow-v03-tests';
if (!/^grocyflow-v03-[a-z0-9-]+$/.test(name))
  throw Error('Invalid disposable fixture name.');
const info = JSON.parse(
  execFileSync('docker', ['inspect', name], { encoding: 'utf8' }),
)[0];
if (info.Config.Labels?.['com.grocyflow.disposable'] !== 'true')
  throw Error('Refusing to bootstrap an unlabelled container.');
const base = process.env.GROCY_TEST_URL || 'http://127.0.0.1:4184';
const url = new URL(base);
if (
  url.hostname !== '127.0.0.1' ||
  !['4184', '4187', '4193'].includes(url.port)
)
  throw Error('Loopback fixture only.');
if (
  !info.NetworkSettings.Ports?.['80/tcp']?.some(
    (binding) =>
      binding.HostIp === '127.0.0.1' && binding.HostPort === url.port,
  )
)
  throw Error('Fixture port does not match the labelled container.');
let ready = false;
for (let i = 0; i < 120; i++) {
  try {
    if ((await fetch(base)).ok) {
      ready = true;
      break;
    }
  } catch {
    /* Starting. */
  }
  await new Promise((r) => setTimeout(r, 500));
}
if (!ready) throw Error('Fixture not ready.');
// Bootstrap only the labelled disposable DB. Application tests use real HTTP APIs.
execFileSync('docker', [
  'exec',
  name,
  'php',
  '-r',
  '$d=new PDO("sqlite:/config/data/grocy.db");$s=$d->prepare("INSERT INTO api_keys(api_key,user_id,expires,description) VALUES(?,1,?,?)");$s->execute(["fixture-only-v03-key","2999-12-31 23:59:59","GrocyFlow disposable validation"]);',
]);
const response = await fetch(base + '/api/system/info', {
  headers: { 'GROCY-API-KEY': 'fixture-only-v03-key' },
});
const version = await response.json();
if (version.grocy_version?.Version !== '4.7.1')
  throw Error('Wrong fixture version.');
console.log('Disposable Grocy 4.7.1 ready.');
