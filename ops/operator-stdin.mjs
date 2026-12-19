// Host may read the original root-owned secret; the container stays UID 1000.
import { writeFile, unlink } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
const [tool, ...args] = process.argv.slice(2);
if (
  (!['operator', 'proof'].includes(tool) &&
    !(tool === 'worker' && process.env.GF_PG_DISPOSABLE === '1')) ||
  process.getuid?.() !== 1000
)
  throw Error('Non-root operator/proof required');
const file = '/tmp/gf-operator-' + randomUUID() + '.json';
let size = 0;
const chunks = [];
for await (const chunk of process.stdin) {
  size += chunk.length;
  if (size > 16384) throw Error('Credential input too large');
  chunks.push(chunk);
}
const contents = Buffer.concat(chunks);
try {
  JSON.parse(contents.toString('utf8'));
} catch {
  throw Error('Invalid private credential input');
}
try {
  await writeFile(file, contents, { mode: 0o600, flag: 'wx' });
  const child = spawn(
    process.execPath,
    [
      tool === 'proof'
        ? 'ops/cluster-proof.mts'
        : tool === 'worker'
          ? 'tests/standalone/m5-worker.mts'
          : 'ops/operator.mts',
      ...args,
    ],
    {
      env: { ...process.env, GF_OPERATOR_CONFIG_FILE: file },
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
  const terminate = () => child.kill('SIGTERM'),
    interrupt = () => child.kill('SIGINT');
  process.on('SIGTERM', terminate);
  process.on('SIGINT', interrupt);
  try {
    process.exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code) => resolve(code ?? 1));
    });
  } finally {
    process.off('SIGTERM', terminate);
    process.off('SIGINT', interrupt);
  }
} finally {
  contents.fill(0);
  await unlink(file).catch(() => {});
}
