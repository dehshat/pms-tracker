// Runs the whole app on this computer with fake Google services: npm run dev
// Nothing is stored and nobody is contacted. Sign in with any email; owner@example.com is the admin.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { createBackend } = require('./fake-google');

const web = path.join(__dirname, '../web'), port = Number(process.env.PORT) || 5173;
const backend = createBackend();
backend.state.ocrText = process.env.OCR_TEXT ? fs.readFileSync(process.env.OCR_TEXT, 'utf8') : require('./sample-ocr');

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const WORKER_RULES = { 'Content-Security-Policy': require('../firebase.json').hosting.headers.find(h => h.source === '/reader/worker.js').headers[0].value };
const FAKE_CONFIG = `export const firebaseConfig = { apiKey: 'dev' }; export const apiUrl = '/exec';`;
const FAKE_AUTH = `
export const configured = true;
let notify, who = JSON.parse(localStorage.getItem('dev-user') || 'null');
const enter = email => { who = { uid: email, email, name: '', verified: true }; localStorage.setItem('dev-user', JSON.stringify(who)); notify(who); };
export const start = cb => { notify = cb; cb(who); };
export const google = async () => enter('owner@example.com');
export const signIn = async email => enter(email);
export const register = async (name, email) => enter(email);
export const resend = async () => {}; export const resetPassword = async () => {}; export const recheck = async () => true;
export const signOut = async () => { localStorage.removeItem('dev-user'); who = null; notify(null); };
export const token = async () => 'h.' + btoa(JSON.stringify({ email: who.email, exp: Date.now() / 1000 + 3600 })) + '.s';`;

http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...(url === '/reader/worker.js' ? WORKER_RULES : {}) }); res.end(body); };
  if (req.method === 'POST' && url === '/exec') {
    const chunks = [];
    req.on('data', c => chunks.push(c)).on('end', () => {
      const reply = backend.post(JSON.parse(Buffer.concat(chunks)));
      if (reply.code === 'SERVER') console.error(backend.state.lastError);
      setTimeout(() => send(200, 'application/json', JSON.stringify(reply)), 150);
    });
    return;
  }
  if (url === '/js/auth.js') return send(200, TYPES['.js'], FAKE_AUTH);
  if (url === '/js/config.js') return send(200, TYPES['.js'], FAKE_CONFIG);
  const file = path.join(web, url === '/' ? 'index.html' : url);
  if (!file.startsWith(web + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(404, 'text/plain', 'Not found');
  send(200, TYPES[path.extname(file)] || 'application/octet-stream', fs.readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log('http://localhost:' + port));
