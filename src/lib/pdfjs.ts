import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let configured = false;

/**
 * Configures PDF.js to use the local bundled worker (zero CDN URLs).
 */
export function ensurePdfjsWorker(): typeof pdfjsLib {
  if (!configured && typeof window !== 'undefined') {
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
    configured = true;
  }
  return pdfjsLib;
}

/**
 * Opens a PDF.js document from bytes safely by cloning the buffer so the
 * caller's Uint8Array is never detached when transferred to the worker.
 */
export function loadPdfDocument(bytes: Uint8Array, password?: string) {
  const lib = ensurePdfjsWorker();
  return lib.getDocument({
    data: bytes.slice(),
    password,
    useSystemFonts: true,
  });
}

export { pdfjsLib };
