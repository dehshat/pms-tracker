// Talks to the on-device report reader (web/reader). Phones that cannot run it use the server's reader alone.
const DEATHS = 'reader-deaths', LIMIT = 120000;
let worker = null, broken = false, next = 1;
const waiting = new Map();

// If the page dies twice in a row while reading, this phone has too little memory for it. Stop trying.
const deaths = () => Number(localStorage.getItem(DEATHS)) || 0;
const supported = () => !broken && deaths() < 2 && typeof Worker === 'function' && typeof WebAssembly === 'object';

function stop(reason) {
  if (worker) worker.terminate();
  worker = null;
  broken = true;
  for (const w of waiting.values()) w.fail(new Error(reason));
  waiting.clear();
}

function ask(message, move) {
  if (!worker) {
    worker = new Worker('/reader/worker.js', { type: 'module' });
    worker.onerror = e => stop(e.message || 'The reader could not start');
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (w) data.error ? w.fail(new Error(data.error)) : w.done(data.result);
    };
  }
  return new Promise((done, fail) => {
    const id = next++;
    waiting.set(id, { done, fail });
    worker.postMessage({ ...message, id }, move);
  });
}

/** Gets the reader ready ahead of the first photo. */
export function warmUp() {
  if (supported()) ask({}, []).catch(e => console.warn('Reader', e));
}

async function pixels(photo) {
  const img = new Image();
  img.src = 'data:image/jpeg;base64,' + photo;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Reads a base64 JPEG. Gives null when this phone cannot, or when no report form is in the photo. */
export async function readOnDevice(photo) {
  if (!supported()) return null;
  let timer;
  localStorage.setItem(DEATHS, deaths() + 1);
  try {
    const { data, width, height } = await pixels(photo);
    const late = new Promise((_, fail) => { timer = setTimeout(() => { stop('Too slow'); fail(new Error('Too slow')); }, LIMIT); });
    return await Promise.race([ask({ pixels: data.buffer, width, height }, [data.buffer]), late]);
  } catch (e) {
    console.warn('Reader', e);
    return null;
  } finally {
    clearTimeout(timer);
    localStorage.removeItem(DEATHS);
  }
}
