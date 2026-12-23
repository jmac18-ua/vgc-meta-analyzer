import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const rules = JSON.parse(readFileSync(join(process.cwd(), 'vgc_ai/resources/formats.json'), 'utf8'));
export const showdownUrl: string = process.env.SHOWDOWN_WS_URL || rules.showdownUrl;
export const format: string = process.env.VGC_FORMAT || process.env.VGC_STATS_FORMAT || rules.default;
if (!Object.hasOwn(rules.formats, format)) throw new Error('Reglamento desconocido: ' + format);
export const rooms: string[] = rules.formats[format].rooms;
export const aws = {
  region: 'us-east-1', endpoint: process.env.LOCALSTACK_URL || 'http://localhost:4566',
  credentials: { accessKeyId: 'test', secretAccessKey: 'test' }
};
export const table = 'vgc-battles';
export const queue = process.env.VGC_QUEUE || aws.endpoint + '/000000000000/battle-logs';
