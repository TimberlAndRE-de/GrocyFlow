import { describe, it, expect, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { ImageStore, ImageFailure } from '../src/lib/server/catalog/images';
describe('immutable private image boundary', () => {
  it('classifies invalid sources and download failures without exposing provider diagnostics', async () => {
    await expect(
      new ImageStore(tmpdir()).prepare('http://127.0.0.1/private'),
    ).rejects.toMatchObject({ failureClass: 'invalid' });
    const fetcher = async () => {
      throw Error('private upstream diagnostics');
    };
    const error = await new ImageStore(tmpdir(), fetcher)
      .prepare('https://images.openfoodfacts.org/images/products/a.png')
      .catch((e) => e);
    expect(error).toBeInstanceOf(ImageFailure);
    expect(error.failureClass).toBe('download');
    expect(error.message).not.toContain('private');
  });
  it('classifies decoder failure separately from unavailable provider', async () => {
    const store = new ImageStore(
      tmpdir(),
      async () =>
        new Response('not image', { headers: { 'Content-Type': 'image/png' } }),
    );
    await expect(
      store.prepare('https://images.openfoodfacts.org/images/products/a.png'),
    ).rejects.toMatchObject({ failureClass: 'invalid' });
  });
  it('classifies local durable publication failure as storage', async () => {
    const root = await mkdtemp(join(tmpdir(), 'grocyflow-image-fault-'));
    try {
      const file = join(root, 'not-a-directory');
      await writeFile(file, 'synthetic');
      const png = await sharp({
        create: { width: 1, height: 1, channels: 3, background: '#38a' },
      })
        .png()
        .toBuffer();
      await expect(
        new ImageStore(
          file,
          async () =>
            new Response(png, { headers: { 'Content-Type': 'image/png' } }),
        ).prepare('https://images.openfoodfacts.org/images/products/a.png'),
      ).rejects.toMatchObject({ failureClass: 'storage' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  it('bounds optional image work without queueing accepted stock operations', async () => {
    const resolve: Array<(response: Response) => void> = [];
    const request = vi.fn<typeof fetch>(
      () => new Promise<Response>((r) => resolve.push(r)),
    );
    const store = new ImageStore(tmpdir(), request),
      source = 'https://images.openfoodfacts.org/images/products/a.png';
    const first = store.prepare(source).catch(() => null),
      second = store.prepare(source).catch(() => null);
    await expect(store.prepare(source)).rejects.toThrow('ausgelastet');
    expect(request).toHaveBeenCalledTimes(2);
    resolve.forEach((r) => r(new Response(null, { status: 503 })));
    await Promise.all([first, second]);
  });
  it.each([
    'http://images.openfoodfacts.org/images/products/a.png',
    'https://127.0.0.1/images/products/a.png',
    'https://images.openfoodfacts.org.evil.test/images/products/a.png',
    'https://x@images.openfoodfacts.org/images/products/a.png',
    'https://images.openfoodfacts.org/images/products/a.png?url=http://localhost',
    'https://images.openfoodfacts.org/api/test',
  ])('refuses SSRF source %s before network', async (source) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(
      new ImageStore(tmpdir(), fetcher).prepare(source),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects MIME deception and malformed image bytes', async () => {
    const store = new ImageStore(
      tmpdir(),
      async () =>
        new Response('<svg/>', { headers: { 'Content-Type': 'image/png' } }),
    );
    await expect(
      store.prepare('https://images.openfoodfacts.org/images/products/a.png'),
    ).rejects.toThrow();
  });
  it('refuses redirects instead of following their location', async () => {
    const fetcher = vi.fn<typeof fetch>(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'http://127.0.0.1/' },
        }),
    );
    await expect(
      new ImageStore(tmpdir(), fetcher).prepare(
        'https://images.openfoodfacts.org/images/products/a.png',
      ),
    ).rejects.toThrow();
    expect(fetcher.mock.calls[0][1]?.redirect).toBe('error');
  });
  it('fully decodes, strips metadata and verifies content addressed files; unsupported directory fsync fails closed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'grocyflow-image-test-'));
    try {
      const png = await sharp({
        create: { width: 24, height: 24, channels: 3, background: '#38a' },
      })
        .png()
        .toBuffer();
      const store = new ImageStore(
        root,
        async () =>
          new Response(png, { headers: { 'Content-Type': 'image/png' } }),
      );
      const prepared = store.prepare(
        'https://images.openfoodfacts.org/images/products/a.png',
      );
      if (process.platform === 'win32') {
        await expect(prepared).rejects.toThrow();
      } else {
        const image = await prepared;
        expect(image.mime).toBe('image/webp');
        expect((await store.read(image.sha256)).length).toBe(
          Number(image.bytes),
        );
        await writeFile(join(root, image.file_key), 'tampered');
        await expect(store.read(image.sha256)).rejects.toThrow();
      }
      await expect(store.read('../../outside')).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
