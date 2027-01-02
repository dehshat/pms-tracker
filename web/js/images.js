const PHOTO = { side: 2000, quality: 0.85 };  // for reading and proof
const THUMB = { side: 900, quality: 0.6 };    // for the Excel row

/** Turns picked files into [{photo, thumb}] as base64 JPEG. Each PDF page becomes one report. */
export async function readFiles(files, onError) {
  const out = [];
  for (const file of files) {
    try {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) out.push(...await readPdf(file));
      else {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        out.push(pack(bitmap, bitmap.width, bitmap.height));
        bitmap.close();
      }
    } catch (e) {
      console.error(e);
      onError(file.name);
    }
  }
  return out;
}

async function readPdf(file) {
  const pdfjs = await import('../vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), wasmUrl: '/vendor/pdf-wasm/' });
  const doc = await task.promise, pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PHOTO.side / Math.max(size.width, size.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      pages.push(pack(canvas, canvas.width, canvas.height));
    }
  } finally { await task.destroy(); }
  return pages;
}

/** Turns a stored photo upright: `turns` quarter turns clockwise. */
export async function turnPhoto(photo, turns) {
  const img = new Image();
  img.src = 'data:image/jpeg;base64,' + photo;
  await img.decode();
  const canvas = document.createElement('canvas'), w = img.naturalWidth, h = img.naturalHeight;
  canvas.width = turns % 2 ? h : w;
  canvas.height = turns % 2 ? w : h;
  const ctx = canvas.getContext('2d');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(turns * Math.PI / 2);
  ctx.drawImage(img, -w / 2, -h / 2);
  return pack(canvas, canvas.width, canvas.height);
}

function pack(source, width, height) {
  return { photo: jpeg(source, width, height, PHOTO), thumb: jpeg(source, width, height, THUMB) };
}

function jpeg(source, width, height, { side, quality }) {
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality).split(',')[1];
}
