import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
let commit = process.env.GF_BUILD_COMMIT || process.env.GITHUB_SHA || '';
if (!commit) {
  try {
    commit = execFileSync(
      'git',
      ['-c', 'safe.directory=*', 'rev-parse', 'HEAD'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  } catch {
    commit = 'unavailable';
  }
}
if (commit !== 'unavailable' && !/^[a-f0-9]{40}$/.test(commit))
  throw Error('Invalid build commit');
export default defineConfig(({ mode }) => ({
  define: {
    __GF_VERSION__: JSON.stringify(version),
    __GF_COMMIT__: JSON.stringify(commit),
  },
  plugins: [
    tailwindcss(),
    sveltekit({
      adapter: adapter({
        out: mode === 'rc3-reference' ? 'build-rc3' : 'build',
      }),
      csrf: { trustedOrigins: [] },
      csp: {
        mode: 'auto',
        directives: {
          'default-src': ['self'],
          'script-src': ['self'],
          'style-src': ['self', 'unsafe-inline'],
          'img-src': ['self', 'data:'],
          'connect-src': ['self'],
          'media-src': ['self', 'blob:'],
          'object-src': ['none'],
          'base-uri': ['self'],
          'frame-ancestors': ['none'],
          'form-action': ['self'],
        },
      },
    }),
  ],
  test: { include: ['tests/**/*.test.ts'] },
}));
