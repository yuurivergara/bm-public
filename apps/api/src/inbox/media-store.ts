import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/;

/**
 * Arquivos da caixa de entrada no disco: `<tenant>/<media>`, sem extensão (o tipo fica no banco).
 * A interface é a mesma que um armazenamento de objetos (R2) teria, para trocar depois.
 */
export class MediaStore {
  constructor(private readonly dir: string) {}

  private path(key: string) {
    if (!KEY.test(key)) throw new Error('chave de mídia inválida');
    return join(this.dir, key);
  }

  async put(tenantId: string, mediaId: string, data: Buffer): Promise<string> {
    const key = `${tenantId}/${mediaId}`;
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, data, { mode: 0o600 });
    return key;
  }

  open(key: string): ReadStream {
    return createReadStream(this.path(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}
