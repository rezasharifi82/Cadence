import { Hono } from 'hono';
import type { AppVariables, Env } from '../types';
import { requireAuth } from '../middleware/auth';
import { err, ok } from '../lib/response';

export const fileRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

const R2_QUOTA_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB free allowance
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_EXTRACTED_TEXT_BYTES = 128 * 1024; // 128 KB searchable text per file

const TEXT_EXTENSIONS = new Set(['md', 'csv', 'txt', 'json', 'html', 'xml', 'log', 'tsv']);

function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'file';
}

function isTextFile(name: string, contentType: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (TEXT_EXTENSIONS.has(ext)) return true;
  if (contentType.startsWith('text/') || contentType === 'application/json') return true;
  return false;
}

export interface StoredFileMeta {
  id: string;
  key: string;
  name: string;
  contentType: string;
  size: number;
  uploadedAt: string;
  hasText: boolean;
}

export async function listStoredFiles(bucket: R2Bucket): Promise<{
  files: StoredFileMeta[];
  totalBytes: number;
}> {
  const listed = await bucket.list({
    prefix: 'files/',
    include: ['customMetadata', 'httpMetadata'],
  } as R2ListOptions);
  let totalBytes = 0;
  const files: StoredFileMeta[] = [];

  for (const obj of listed.objects) {
    totalBytes += obj.size;
    const meta = obj.customMetadata ?? {};
    files.push({
      id: meta.id ?? obj.key.split('/')[1] ?? obj.key,
      key: obj.key,
      name: meta.name ?? obj.key.split('/').pop() ?? 'file',
      contentType: meta.contentType ?? obj.httpMetadata?.contentType ?? 'application/octet-stream',
      size: obj.size,
      uploadedAt: meta.uploadedAt ?? obj.uploaded.toISOString(),
      hasText: meta.hasText === '1',
    });
  }

  files.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  return { files, totalBytes };
}

fileRoutes.get('/api/files', requireAuth, async (c) => {
  const { files, totalBytes } = await listStoredFiles(c.env.FILES);
  return ok(c, { files, totalBytes, quotaBytes: R2_QUOTA_BYTES });
});

fileRoutes.post('/api/files', requireAuth, async (c) => {
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return err(c, 'Expected multipart/form-data', 400);
  }

  const rawEntry = form.get('file') as unknown;
  if (
    !rawEntry ||
    typeof rawEntry !== 'object' ||
    typeof (rawEntry as { arrayBuffer?: unknown }).arrayBuffer !== 'function'
  ) {
    return err(c, 'Form field "file" is required', 400);
  }
  const file = rawEntry as {
    name: string;
    type: string;
    size: number;
    arrayBuffer: () => Promise<ArrayBuffer>;
  };
  if (file.size > MAX_UPLOAD_BYTES) {
    return err(c, 'File exceeds 10 MB limit', 400);
  }

  const id = crypto.randomUUID();
  const safeName = safeFileName(file.name);
  const contentType = file.type || 'application/octet-stream';
  const uploadedAt = new Date().toISOString();
  const key = `files/${id}/${safeName}`;

  const rawBytes = await file.arrayBuffer();

  let extractedText = '';
  const suppliedText = form.get('extracted_text');
  if (typeof suppliedText === 'string' && suppliedText.trim()) {
    extractedText = suppliedText.trim();
  } else if (isTextFile(file.name, contentType)) {
    extractedText = new TextDecoder().decode(rawBytes);
  }
  if (extractedText.length > MAX_EXTRACTED_TEXT_BYTES) {
    extractedText = extractedText.slice(0, MAX_EXTRACTED_TEXT_BYTES);
  }

  const hasText = extractedText.length > 0;
  await c.env.FILES.put(key, rawBytes, {
    httpMetadata: { contentType },
    customMetadata: {
      id,
      name: file.name.slice(0, 120),
      contentType,
      size: String(file.size),
      uploadedAt,
      hasText: hasText ? '1' : '0',
    },
  });

  if (hasText) {
    await c.env.FILES.put(`files_text/${id}.txt`, extractedText, {
      httpMetadata: { contentType: 'text/plain; charset=utf-8' },
      customMetadata: { id, name: file.name.slice(0, 120) },
    });
  }

  return ok(
    c,
    {
      id,
      key,
      name: file.name,
      contentType,
      size: file.size,
      uploadedAt,
      hasText,
    },
    201,
  );
});

fileRoutes.get('/api/files/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const listed = await c.env.FILES.list({ prefix: `files/${id}/` });
  const obj = listed.objects[0];
  if (!obj) return err(c, 'File not found', 404);

  const meta = obj.customMetadata ?? {};
  const textObj = await c.env.FILES.get(`files_text/${id}.txt`);
  const text = textObj ? (await textObj.text()).slice(0, 24_000) : '';

  return ok(c, {
    id,
    name: meta.name ?? obj.key.split('/').pop() ?? 'file',
    contentType: meta.contentType ?? 'application/octet-stream',
    size: obj.size,
    uploadedAt: meta.uploadedAt ?? obj.uploaded.toISOString(),
    hasText: text.length > 0,
    text,
  });
});

fileRoutes.delete('/api/files/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const listed = await c.env.FILES.list({ prefix: `files/${id}/` });
  const keys = listed.objects.map((o) => o.key);
  keys.push(`files_text/${id}.txt`);
  await Promise.all(keys.map((k) => c.env.FILES.delete(k)));
  return ok(c, { deleted: true, id });
});
