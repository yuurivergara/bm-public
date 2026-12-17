import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Pasta da mídia da caixa de entrada no servidor de e2e (o seed grava arquivos nela). */
export const E2E_MEDIA_DIR = join(tmpdir(), 'bm-e2e-inbox-media');
