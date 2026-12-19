import { spawnSync } from 'node:child_process';
const image = process.argv[2];
if (!image || !/^[a-z0-9./:@_-]+$/.test(image))
  throw new Error('Image-Name fehlt oder ist ungültig.');
const script = `
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
assert.notEqual(process.getuid(),0);
assert.equal(existsSync('/usr/local/bin/npm'),false);
assert.equal(existsSync('./ops/journal.ts'),false);
const app=spawn(process.execPath,['build'],{stdio:'inherit'});
try {
 let ready=false;
 for(let i=0;i<100;i++){try{if((await fetch('http://localhost:3000/login')).status===200){ready=true;break;}}catch{} await new Promise(r=>setTimeout(r,100));}
 assert.ok(ready);
 const base='http://localhost:3000';
 for(const path of ['/api/standalone/stock','/api/images/'+ 'a'.repeat(64)])assert.equal((await fetch(base+path)).status,401);
 const login=await fetch(base+'/login',{method:'POST',headers:{Origin:base,Accept:'text/html','Content-Type':'application/x-www-form-urlencoded'},body:'password=smoke-test-only',redirect:'manual'});
 assert.equal(login.status,303);
 const value=login.headers.get('set-cookie');
 for(const flag of ['__Host-grocyflow=','Secure','HttpOnly','SameSite=Lax'])assert.ok(value.includes(flag));
 const cookie=value.split(';')[0];
 assert.equal((await fetch(base+'/',{headers:{Cookie:cookie},redirect:'manual'})).status,200);
 assert.equal((await fetch(base+'/api/add',{method:'POST',headers:{Origin:'https://evil.test',Cookie:cookie,'Content-Type':'application/json'},body:'{}'})).status,403);
 assert.equal((await fetch(base+'/logout',{method:'POST',headers:{Origin:base,Cookie:cookie},redirect:'manual'})).status,303);
 assert.equal((await fetch(base+'/api/standalone/stock',{headers:{Cookie:cookie}})).status,401);
 console.log('Container smoke passed: non-root, login, cookies, private routes, CSRF and logout.');
}finally{app.kill();}
`;
const result = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '-i',
    '--read-only',
    '--tmpfs',
    '/tmp:size=16m',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    '-e',
    'GROCY_URL=http://127.0.0.1:9',
    '-e',
    'GROCY_API_KEY=smoke-test-only',
    '-e',
    'GROCYFLOW_PASSWORD=smoke-test-only',
    '-e',
    'GROCYFLOW_SESSION_SECRET=smoke-test-only-secret-more-than-32-characters',
    '-e',
    'ORIGIN=http://localhost:3000',
    '--entrypoint',
    'node',
    image,
    '--input-type=module',
  ],
  { input: script, encoding: 'utf8', timeout: 60000 },
);
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
