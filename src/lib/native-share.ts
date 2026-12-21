import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file blob'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Downloads a Blob on web or writes it to the Android cache and opens the native Share sheet.
 */
export async function saveOrShareBlob(blob: Blob, fileName: string, title?: string): Promise<void> {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');

  if (Capacitor.isNativePlatform()) {
    const base64Data = await blobToBase64(blob);
    const cachePath = `shared/${Date.now()}_${safeName}`;

    await Filesystem.writeFile({
      path: cachePath,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });

    const { uri } = await Filesystem.getUri({
      directory: Directory.Cache,
      path: cachePath,
    });

    await Share.share({
      title: title || safeName,
      url: uri,
      dialogTitle: title || `Share ${safeName}`,
    });
    return;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Opens the native Share sheet for a URL on Android/iOS, or copies to clipboard on web.
 */
export async function shareLinkOrCopy(
  url: string,
  title: string,
  text?: string
): Promise<'shared' | 'copied'> {
  if (Capacitor.isNativePlatform()) {
    await Share.share({ title, text, url, dialogTitle: title });
    return 'shared';
  }

  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return 'shared';
    } catch {
      // User cancelled or share unsupported; fall back to clipboard
    }
  }

  await navigator.clipboard.writeText(url);
  return 'copied';
}
