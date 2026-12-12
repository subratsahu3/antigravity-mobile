import { del, get, list, put } from '@vercel/blob';

/**
 * Thin wrapper around Private Vercel Blob storage for serverless persistence.
 */
export async function readPrivateBlobText(pathname: string): Promise<string | null> {
  const result = await get(pathname, { access: 'private', useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) {
    return null;
  }
  return await new Response(result.stream).text();
}

export async function writePrivateBlobText(pathname: string, content: string): Promise<void> {
  await put(pathname, content, {
    access: 'private',
    allowOverwrite: true,
    addRandomSuffix: false,
    contentType: 'text/plain; charset=utf-8',
  });
}

export async function listPrivateBlobs(prefix: string): Promise<Array<{ pathname: string; url: string; size: number }>> {
  const results: Array<{ pathname: string; url: string; size: number }> = [];
  let cursor: string | undefined;

  do {
    const page = await list({
      prefix,
      limit: 1000,
      ...(cursor ? { cursor } : {}),
    });
    for (const blob of page.blobs) {
      results.push({ pathname: blob.pathname, url: blob.url, size: blob.size });
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  return results;
}

export async function deletePrivateBlob(urlOrPathname: string): Promise<void> {
  await del(urlOrPathname);
}

export async function deletePrivateBlobPrefix(prefix: string): Promise<void> {
  const blobs = await listPrivateBlobs(prefix);
  if (blobs.length === 0) return;
  await del(blobs.map((b) => b.url));
}
