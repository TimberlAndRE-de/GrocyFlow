import sharp from 'sharp';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rename, readFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { boundedBody, failureResult, type OffReport } from './off.ts';
export type StoredImage = {
  sha256: string;
  file_key: string;
  mime: 'image/webp';
  bytes: string;
  width: number;
  height: number;
  source: string;
  license: string;
  credit: string;
};
export type ImageFailureClass =
  'download' | 'invalid' | 'storage' | 'unavailable';
export class ImageFailure extends Error {
  readonly failureClass: ImageFailureClass;
  constructor(
    failureClass: ImageFailureClass,
    message = 'Optionaler Bildabruf fehlgeschlagen',
  ) {
    super(message);
    this.failureClass = failureClass;
  }
}
export class ImageStore {
  readonly root: string;
  private request: typeof fetch;
  private inFlight = 0;
  constructor(root: string, request: typeof fetch = fetch) {
    this.root = resolve(root);
    this.request = request;
  }
  async prepare(source: string, report?: OffReport): Promise<StoredImage> {
    if (this.inFlight >= 2) {
      report?.('rate_limited');
      throw new ImageFailure('unavailable', 'Bildverarbeitung ausgelastet');
    }
    this.inFlight++;
    const stage: { failureClass: ImageFailureClass; status?: number } = {
      failureClass: 'invalid',
    };
    try {
      const image = await this.download(source, stage);
      report?.('found', stage.status);
      return image;
    } catch (e) {
      report?.(failureResult(e, stage.status), stage.status);
      throw new ImageFailure(stage.failureClass);
    } finally {
      this.inFlight--;
    }
  }
  private async download(
    source: string,
    stage: { failureClass: ImageFailureClass; status?: number },
  ): Promise<StoredImage> {
    const url = new URL(source);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'images.openfoodfacts.org' ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      !url.pathname.startsWith('/images/products/')
    )
      throw new Error('Unzulässige Bildquelle');
    stage.failureClass = 'download';
    const response = await this.request(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    stage.status = response.status;
    if (!response.ok) throw new Error('Bild nicht verfügbar');
    stage.failureClass = 'invalid';
    const supplied = response.headers.get('content-type')?.split(';')[0];
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(supplied ?? ''))
      throw new Error('Unzulässiges Bildformat');
    stage.failureClass = 'download';
    const body = await boundedBody(response, 5242880);
    stage.failureClass = 'invalid';
    const decoder = sharp(body, {
        failOn: 'warning',
        limitInputPixels: 16777216,
      }),
      metadata = await decoder.metadata();
    if (
      !metadata.width ||
      !metadata.height ||
      metadata.width > 4096 ||
      metadata.height > 4096 ||
      (metadata.pages ?? 1) !== 1 ||
      !['jpeg', 'png', 'webp'].includes(metadata.format ?? '') ||
      supplied !==
        `image/${metadata.format === 'jpeg' ? 'jpeg' : metadata.format}`
    )
      throw new Error('Ungültiger Bildinhalt');
    const { data, info } = await decoder
      .rotate()
      .resize({
        width: 1000,
        height: 1000,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 85 })
      .toBuffer({ resolveWithObject: true });
    const sha256 = createHash('sha256').update(data).digest('hex'),
      file_key = `${sha256}.webp`;
    stage.failureClass = 'storage';
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const temporary = join(this.root, `.pending-${randomUUID()}`);
    let file;
    try {
      file = await open(temporary, 'wx', 0o600);
      await file.writeFile(data);
      await file.sync();
      await file.close();
      file = undefined;
      await rename(temporary, join(this.root, file_key));
      const directory = await open(this.root, 'r');
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    } catch (e) {
      await file?.close().catch(() => {});
      await unlink(temporary).catch(() => {});
      throw e;
    }
    return {
      sha256,
      file_key,
      mime: 'image/webp',
      bytes: String(data.length),
      width: info.width,
      height: info.height,
      source: url.toString(),
      license: 'CC-BY-SA-3.0',
      credit: 'Open Food Facts contributors',
    };
  }
  async read(hash: string) {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Bild nicht gefunden');
    const body = await readFile(join(this.root, `${hash}.webp`));
    if (
      body.length > 5242880 ||
      createHash('sha256').update(body).digest('hex') !== hash
    )
      throw new Error('Bildintegrität verletzt');
    return body;
  }
}
