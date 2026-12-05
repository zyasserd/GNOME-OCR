// Filled in at build time (see ../package.nix). Without a build step (e.g. installed
// from a zip), the helper is looked up on $PATH instead.

/** The OCR helper: `screen-text-ocr --raw W H STRIDE CHANNELS --dpi N < pixels`. */
export const OCR_HELPER = '@ocrHelper@';
