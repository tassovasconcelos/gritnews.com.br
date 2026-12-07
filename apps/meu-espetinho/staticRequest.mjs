import path from 'node:path';

export function isInsideStaticRoot(root, file) {
  const relative = path.relative(root, file);
  return Boolean(relative) && !path.isAbsolute(relative)
    && relative !== '..' && !relative.startsWith('..' + path.sep);
}

export function parseRequestPath(target) {
  // Accept only origin-form request targets, with one decoding pass.
  if (!target.startsWith('/') || target.startsWith('//')) return null;
  try {
    const rawPath = target.split('?', 1)[0];
    const decoded = decodeURIComponent(rawPath);
    if (/[\x00-\x1f\x7f\\#]/.test(decoded) || decoded.startsWith('//')) return null;

    const parts = decoded.split('/').filter(Boolean);
    if (parts.some(part => part.startsWith('.'))) return null;

    const url = new URL(target, 'http://localhost');
    return { url, pathname: '/' + parts.join('/'), relative: parts.join('/') || 'index.html' };
  } catch {
    return null;
  }
}
