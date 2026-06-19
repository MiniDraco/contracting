/* =========================================================================
 * Field-Flow · photos.js
 * Photo capture/upload helper. Takes a File (from <input type="file"
 * accept="image/*" capture="environment">) and returns a compressed JPEG
 * dataURL suitable for embedding in state.
 *
 * Why compress? In the prototype, photos are stored inline in state. With
 * the localStorage adapter that's bounded by ~5MB total. With Firestore the
 * doc limit is 1MB. Phone photos are typically 3-5MB so we shrink them to
 * ~800px on the long edge at JPEG quality 0.85, which keeps them sharp on
 * a printed PDF invoice but lands each one well under 200KB.
 *
 * In production the right answer is to upload originals to Firebase Storage
 * (or S3) and store a reference URL in state. The README covers that swap.
 *
 * Usage:
 *   const dataUrl = await CFF.photos.fileToDataURL(file);
 *   // -> "data:image/jpeg;base64,..."
 * ========================================================================= */
(function () {
  const CFF = (window.CFF = window.CFF || {});

  /**
   * Read a File into an HTMLImageElement so we can draw it to a canvas.
   * Wrapping FileReader+Image in a Promise keeps callers tidy.
   */
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read file.'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Failed to decode image.'));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /**
   * Compress an HTMLImageElement to a JPEG dataURL.
   * @param {HTMLImageElement} img
   * @param {number} maxDim   Max length of the longer edge in pixels.
   * @param {number} quality  0..1 JPEG quality.
   */
  function compressToDataURL(img, maxDim = 800, quality = 0.85) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const targetW = Math.round(w * scale);
    const targetH = Math.round(h * scale);

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    // White background — JPEG can't do alpha; without this PNG-with-transparency
    // sources show up as black where they should be paper-white.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', quality);
  }

  /**
   * Convenience wrapper: File -> compressed JPEG dataURL.
   */
  async function fileToDataURL(file, opts = {}) {
    if (!file) throw new Error('No file supplied.');
    if (!file.type || !file.type.startsWith('image/')) {
      throw new Error('Not an image file.');
    }
    const img = await loadImage(file);
    return compressToDataURL(img, opts.maxDim ?? 800, opts.quality ?? 0.85);
  }

  /** Approximate byte size of a dataURL payload. */
  function dataUrlBytes(dataUrl) {
    if (!dataUrl) return 0;
    const i = dataUrl.indexOf(',');
    if (i < 0) return 0;
    const b64 = dataUrl.slice(i + 1);
    // base64 expands 3 bytes to 4 chars; padding accounts for the rounding.
    return Math.floor(b64.length * 3 / 4);
  }

  CFF.photos = { fileToDataURL, loadImage, compressToDataURL, dataUrlBytes };
})();
