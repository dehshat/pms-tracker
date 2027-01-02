// Reads a photo of the service report on this device. Nothing leaves the phone from here.
// This worker finds the form and decides; a few helper workers (the same file) run the letter models side by side.
import * as ort from './model-1/ort.wasm.min.mjs';
import { locate } from './form.js';
import { readFields, readStatus } from './fields.js';

const FILES = new URL('./model-1/', import.meta.url).href;
ort.env.wasm.wasmPaths = FILES;
ort.env.wasm.numThreads = 1; // more threads need page isolation, which would break Google sign-in

const bytes = async name => {
  const res = await fetch(FILES + name);
  if (!res.ok) throw new Error(name + ' ' + res.status);
  return res.arrayBuffer();
};

async function open(model) {
  const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
  return async (input, dims) => {
    const out = (await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, dims) }))[session.outputNames[0]];
    return { data: out.data, dims: out.dims };
  };
}

/* helper side */

let own;
async function help({ id, files, model, input, dims }) {
  if (files) {
    ort.env.wasm.wasmBinary = files.engine;
    own = { fast: await open(files.fast), careful: await open(files.careful) };
    return postMessage({ id });
  }
  const out = await own[model](input, dims);
  postMessage({ id, out }, [out.data.buffer]);
}

/* main side */

async function startHelpers(files) {
  const cores = navigator.hardwareConcurrency || 2, memory = navigator.deviceMemory || 4;
  const count = typeof Worker !== 'function' ? 0 : memory < 3 ? 1 : Math.max(1, Math.min(4, cores >> 1));
  const jobs = [], idle = [];
  const next = () => {
    while (jobs.length && idle.length) {
      const h = idle.pop(), job = jobs.shift();
      h.job = job;
      h.postMessage(job.message, [job.message.input.buffer]);
    }
  };
  const start = () => new Promise((done, fail) => {
    const h = new Worker(import.meta.url, { type: 'module', name: 'helper' });
    h.onerror = e => { fail(e); if (h.job) h.job.fail(new Error('A helper stopped')); };
    h.onmessage = ({ data }) => {
      if (data.error) { fail(new Error(data.error)); if (h.job) h.job.fail(new Error(data.error)); } else if (h.job) h.job.done(data.out); else done();
      h.job = null;
      idle.push(h);
      next();
    };
    h.postMessage({ files });
  });
  const ready = (await Promise.allSettled(Array.from({ length: count }, start))).some(r => r.status === 'fulfilled');
  if (!ready) return { fast: await open(files.fast), careful: await open(files.careful) };
  const run = model => (input, dims) => new Promise((done, fail) => { jobs.push({ message: { model, input, dims }, done, fail }); next(); });
  return { fast: run('fast'), careful: run('careful') };
}

let models;
function ready() {
  models = models || (async () => {
    const [engine, find, fast, careful, chars] = await Promise.all([bytes('ort-wasm-simd-threaded.wasm'), bytes('find.onnx'), bytes('fast.onnx'), bytes('careful.onnx'),
      fetch(FILES + 'chars.json').then(r => r.json())]);
    ort.env.wasm.wasmBinary = engine;
    const finder = await open(find), letters = await startHelpers({ engine, fast, careful });
    return { find: async (input, dims) => (await finder(input, dims)).data, ...letters, fastChars: chars, carefulChars: chars };
  })();
  models.catch(() => { models = null; });
  return models;
}

async function read({ pixels, width, height }) {
  const m = await ready();
  const { img, form, turned } = await locate(m, { data: new Uint8ClampedArray(pixels), width, height });
  if (!form.map) return null; // not this form, or far too blurred
  const r = await readFields(m, img, form), status = readStatus(img, form);
  r.fields.amcStatus = status.value;
  r.sure.amcStatus = status.sure;
  return { fields: r.fields, sure: r.sure, serialOptions: r.serialOptions, spots: r.spots, turned };
}

async function serve(data) {
  const result = data.pixels ? await read(data) : (await ready(), null);
  postMessage({ id: data.id, result });
}

// One thing at a time.
let queue = Promise.resolve();
const work = self.name === 'helper' ? help : serve;
onmessage = ({ data }) => { queue = queue.then(() => work(data)).catch(e => postMessage({ id: data.id, error: String(e && e.message || e) })); };
