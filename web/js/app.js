import * as auth from './auth.js';
import { api } from './api.js';
import * as store from './drafts.js';
import { readFiles, turnPhoto } from './images.js';
import { readOnDevice, warmUp } from './reader.js';
import { buildWorkbook, readMachines } from './excel.js';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const AMC = ['', 'Warranty', 'AMC', 'CAMC', 'AMC/CMC', 'Free AMC', 'Out of Warranty'];
// [key, label, options]. Labels match the claim sheet.
const GROUPS = [
  ['Report', [
    ['complaintNo', 'Complaint No', { required: true, upper: true, hint: 'Service Notification Number, like PM2610012345' }],
    ['tsrNo', 'TSR No', { required: true, upper: true, hint: 'Report No. stamped at the top' }],
    ['tsrDate', 'TSR Date', { required: true, type: 'date' }]]],
  ['Machine', [
    ['serialNo', 'Serial No', { required: true, upper: true, lookup: true }],
    ['modelNo', 'Model No', { required: true, upper: true, lookup: true, list: 'models' }],
    ['product', 'Product Description', {}],
    ['installDate', 'Installation Date', { hint: 'DD-MM-YYYY. Not printed on the report.', mode: 'numeric' }],
    ['amcStatus', 'AMC / Warranty Status', { choices: AMC }]]],
  ['Customer', [
    ['hospital', 'Hospital Name', { required: true, wide: true }],
    ['city', 'Taluk/City', {}], ['state', 'State', { upper: true }],
    ['contact', 'Contact Person', { wide: true }],
    ['phone', 'Telephone', { type: 'tel' }], ['altPhone', 'Alternate No', { type: 'tel' }],
    ['address', 'Address', { wide: true, rows: 3 }]]]
];
const FIELDS = GROUPS.flatMap(g => g[1]);
const MODELS = ['MEK-1301K', 'MEK-1305K', 'MEK-6420K', 'MEK-6420P', 'MEK-6510K', 'MEK-6550K'];

const root = document.getElementById('app');
let person = null, me = null, drafts = [], working = false, view = 0;

/* ---------------------------------------------------------------- helpers */

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return fill(el, kids);
}

/** Replaces what is inside an element, skipping empty and false items. */
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(2).filter(x => x !== null && x !== undefined && x !== false));
  return el;
}

let toastTimer;
function toast(text, bad) {
  const box = document.getElementById('toast');
  box.textContent = text;
  box.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.className = ''; }, bad ? 7000 : 3500);
}

/** A button that shows it is busy and reports errors. */
function action(label, work, props = {}) {
  const button = h('button', { type: 'button', ...props }, label);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await work(button); } catch (e) { console.error(e); toast(e.message, true); } finally { button.disabled = false; }
  });
  return button;
}

const monthName = m => MONTHS[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4);
const niceDate = iso => iso ? iso.slice(0, 10).split('-').reverse().join('-') : '';
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const go = hash => { if (location.hash === hash) render(); else location.hash = hash; };

/* ---------------------------------------------------------------- sign in */

function signInScreen(error) {
  let creating = false;
  const box = h('div', { className: 'signin' });
  const draw = () => {
    const name = h('input', { autocomplete: 'name', required: true, maxLength: 80 });
    const email = h('input', { type: 'email', autocomplete: 'email', required: true });
    const password = h('input', { type: 'password', required: true, minLength: creating ? 8 : 1,
      autocomplete: creating ? 'new-password' : 'current-password' });
    const submit = h('button', { className: 'main' }, creating ? 'Create account' : 'Sign in');
    fill(box, 
      h('div', { className: 'sheets', 'aria-hidden': true }, h('i'), h('i'), h('i')),
      h('h1', {}, 'PMS Tracker'),
      h('p', { className: 'lead' }, 'Photograph the service report, check the details, and it goes into the claim sheet.'),
      error && h('p', { className: 'note bad', role: 'alert' }, error),
      action('Continue with Google', () => auth.google(), { className: 'google' }),
      h('p', { className: 'or' }, 'or use email'),
      h('form', { onsubmit: async e => {
        e.preventDefault();
        submit.disabled = true;
        try {
          if (creating) await auth.register(name.value.trim(), email.value.trim(), password.value);
          else await auth.signIn(email.value.trim(), password.value);
        } catch (err) { toast(err.message, true); } finally { submit.disabled = false; }
      } },
      creating && label('Your name', name), label('Email', email), label('Password', password), submit),
      h('div', { className: 'links' },
        h('button', { type: 'button', className: 'link', onclick: () => { creating = !creating; draw(); } },
          creating ? 'I already have an account' : 'Create an account'),
        !creating && action('Forgot password', async () => {
          if (!email.value.trim()) { email.focus(); throw new Error('Type your email first.'); }
          await auth.resetPassword(email.value.trim());
          toast('If that email has an account, a reset link is on its way.');
        }, { className: 'link' })));
  };
  draw();
  fill(root, box);
}

const label = (text, input) => h('label', {}, h('span', {}, text), input);

function gate(title, text, ...buttons) {
  fill(root, h('div', { className: 'signin' },
    h('div', { className: 'sheets', 'aria-hidden': true }, h('i'), h('i'), h('i')),
    h('h1', {}, title), h('p', { className: 'lead' }, text), ...buttons,
    h('button', { type: 'button', className: 'link', onclick: signOut }, 'Sign out')));
}

async function signOut() {
  if (drafts.length && !confirm(plural(drafts.length, 'report') + ' not saved yet. They stay on this device for when you sign in again. Sign out?')) return;
  localStorage.removeItem('pms-me');
  await auth.signOut();
}

async function enter() {
  if (!person.verified) {
    return gate('Confirm your email', 'We sent a link to ' + person.email + '. Open it, then come back here.',
      action('I have opened the link', async () => {
        if (!await auth.recheck()) throw new Error('Not confirmed yet. Check your spam folder too.');
        person.verified = true;
        await enter();
      }, { className: 'main' }),
      action('Send the link again', async () => { await auth.resend(); toast('Sent.'); }));
  }
  const email = person.email.toLowerCase();
  try {
    me = await api('me');
    localStorage.setItem('pms-me', JSON.stringify(me));
  } catch (e) {
    const saved = JSON.parse(localStorage.getItem('pms-me') || 'null');
    if (e.code !== 'NETWORK' || !saved || saved.email !== email) {
      return gate('Could not open the app', e.message, action('Try again', enter, { className: 'main' }));
    }
    me = saved;
  }
  if (!me.name || !me.phone) return profileGate();
  if (me.status === 'blocked') return gate('Access turned off', 'Your admin has turned off access for ' + me.email + '.');
  if (me.status !== 'active') {
    return gate('Waiting for approval', 'Your admin needs to approve ' + me.email + '. Ask them to open Team in the app.',
      action('Check again', enter, { className: 'main' }));
  }
  drafts = await store.load(email);
  for (const d of drafts) if (d.state === 'reading') d.state = 'waiting';
  render();
  work();
}

function profileGate() {
  fill(root, h('div', { className: 'signin' }, h('h1', {}, 'About you'),
    h('p', { className: 'lead' }, 'Your name goes next to every report you upload.'), profileForm('Continue', enter)));
}

function profileForm(text, done) {
  const name = h('input', { value: me.name || person.name, required: true, maxLength: 80, autocomplete: 'name' });
  const phone = h('input', { type: 'tel', value: me.phone, required: true, maxLength: 20, autocomplete: 'tel' });
  const place = h('input', { value: me.location, maxLength: 80, placeholder: 'City or region you cover' });
  const submit = h('button', { className: 'main' }, text);
  return h('form', { onsubmit: async e => {
    e.preventDefault();
    submit.disabled = true;
    try {
      me = await api('updateProfile', { name: name.value, phone: phone.value, location: place.value });
      await done();
    } catch (err) { toast(err.message, true); } finally { submit.disabled = false; }
  } }, label('Name', name), label('Mobile number', phone), label('Work location', place), submit);
}

/* ------------------------------------------------------------------ frame */

function tabs() {
  return [['upload', 'Upload'], ['reports', 'Reports'], ['stats', 'Numbers'],
    me.role === 'admin' && ['team', 'Team'], ['me', 'Me']].filter(Boolean);
}

function render() {
  if (!me || me.status !== 'active') return;
  const [tab, id] = (location.hash.slice(1) || 'upload').split('/');
  const screens = { upload: uploadScreen, check: checkScreen, reports: reportsScreen, report: reportScreen,
    stats: statsScreen, team: teamScreen, me: meScreen };
  const main = h('main', { id: 'main' });
  const here = { check: 'upload', report: 'reports' }[tab] || tab;
  fill(root, h('div', { className: 'frame' },
    h('nav', { 'aria-label': 'Sections' }, h('strong', {}, 'PMS Tracker'),
      tabs().map(([key, text]) => h('a', { href: '#' + key, 'aria-current': key === here ? 'page' : null }, text,
        key === 'upload' && drafts.length ? h('b', { title: 'Not saved yet' }, String(drafts.length)) : null))),
    main));
  const stamp = ++view;
  // Screens that load data must not draw over a screen the person has since moved to.
  Promise.resolve((screens[tab] || uploadScreen)(main, () => stamp === view, id)).catch(e => {
    if (stamp === view) fill(main, h('p', { className: 'note bad', role: 'alert' }, e.message), action('Try again', render));
  });
  scrollTo(0, 0);
}

/* ----------------------------------------------------------------- upload */

function uploadScreen(main) {
  const pick = (text, props, className) => {
    const input = h('input', { type: 'file', className: 'hidden', onchange: () => addFiles([...input.files]).finally(() => { input.value = ''; }), ...props });
    return h('label', { className: 'pick ' + className }, text, input);
  };
  main.append(
    h('header', {}, h('h1', {}, 'Upload reports')),
    h('div', { className: 'picks' },
      pick('Take a photo', { accept: 'image/*', capture: 'environment' }, 'main'),
      pick('Choose photos or PDFs', { accept: 'image/*,application/pdf', multiple: true }, '')),
    h('p', { className: 'quiet' }, 'Pick as many as you like. Lay the report flat, in good light, with all four corners in the photo.'),
    h('section', { id: 'queue', 'aria-live': 'polite' }));
  drawQueue();
  warmUp();
}

async function addFiles(files) {
  if (!files.length) return;
  toast('Preparing ' + plural(files.length, 'file') + '…');
  const images = await readFiles(files, name => toast('Could not open ' + name + '. Use a JPG, PNG or PDF.', true));
  for (const image of images) {
    const draft = { id: crypto.randomUUID(), email: me.email, addedAt: Date.now() + drafts.length, state: 'waiting', ...image };
    drafts.push(draft);
    await store.save(draft);
  }
  drawQueue();
  work();
  const ready = drafts[drafts.length - 1];
  if (images.length === 1 && ready) toast('Reading the report…');
}

const STATE = { waiting: 'Waiting to be read', reading: 'Reading…', ready: 'Check details' };

function drawQueue() {
  const badge = document.querySelector('nav b');
  if (badge && drafts.length) badge.textContent = drafts.length;
  else if (badge) badge.remove();
  const queue = document.getElementById('queue');
  if (!queue) return;
  if (!drafts.length) {
    fill(queue, h('div', { className: 'empty' }, h('h2', {}, 'Nothing waiting'),
      h('p', {}, 'Photos you add show up here until you have checked and saved them.')));
    return;
  }
  fill(queue, h('h2', {}, plural(drafts.length, 'report') + ' to check'),
    h('ul', { className: 'queue' }, drafts.map(d => h('li', { className: d.state },
      h('a', { href: '#check/' + d.id },
        h('img', { src: 'data:image/jpeg;base64,' + d.thumb, alt: '' }),
        h('span', {}, h('strong', {}, (d.fields && (d.fields.hospital || d.fields.complaintNo)) || 'New report'),
          h('small', {}, d.note || STATE[d.state]))),
      h('button', { type: 'button', className: 'link', 'aria-label': 'Remove this photo', onclick: () => discard(d) }, 'Remove')))));
}

async function discard(d) {
  if (!confirm('Remove this photo? It has not been saved.')) return;
  await drop(d);
  if (location.hash.startsWith('#check')) go('#upload'); else drawQueue();
}

async function drop(d) {
  drafts = drafts.filter(x => x !== d);
  await store.remove(d.id);
  drawQueue();
}

/** Reads waiting photos one after another. */
async function work() {
  if (working) return;
  working = true;
  try {
    let d;
    while ((d = drafts.find(x => x.state === 'waiting'))) {
      d.state = 'reading'; d.note = '';
      refresh(d);
      try {
        if (d.device === undefined) {
          d.device = await readOnDevice(d.photo);
          if (d.device && d.device.turned) {
            Object.assign(d, await turnPhoto(d.photo, d.device.turned));
            refresh(d);
          }
          if (drafts.includes(d)) await store.save(d.state === 'reading' ? { ...d, state: 'waiting' } : d);
        }
        if (d.state !== 'reading') continue; // the person chose to type it
        const r = await api('extract', { photo: d.photo, device: d.device });
        if (d.state !== 'reading') continue;
        Object.assign(d, { state: 'ready', fields: r.fields, original: { ...r.fields }, source: r.source, warnings: r.warnings, reader: r.reader, check: r.check || [] });
      } catch (e) {
        if (d.state !== 'reading') continue;
        if (e.code === 'NETWORK') {
          Object.assign(d, { state: 'waiting', note: 'Waiting for internet' });
          refresh(d);
          return;
        }
        Object.assign(d, byHand(d), { warnings: [e.message + ' You can type the details yourself.'] });
      }
      if (drafts.includes(d)) await store.save(d);
      refresh(d);
    }
  } finally { working = false; }
}

/** Starts the form without the server: with what this phone read, if anything, and the rest to be typed. */
function byHand(d) {
  const seen = d.device || { fields: {}, sure: {} }, fields = { verified: 'Verified' };
  for (const [key] of FIELDS) if (seen.fields[key]) fields[key] = seen.fields[key];
  return { state: 'ready', fields, original: { ...fields }, source: {}, warnings: [], reader: d.device ? 'device' : 'none',
    check: Object.keys(fields).filter(k => seen.sure[k] < 0.9) };
}

function refresh(d) {
  drawQueue();
  if (location.hash === '#check/' + d.id) render();
}

/* -------------------------------------------------- check, view and edit */

function photoPane(src) {
  let zoom = 1;
  const mark = h('i', { hidden: true }), sheet = h('div', { className: 'sheet' }, h('img', { src, alt: 'Photo of the service report' }), mark);
  const scroll = h('div', { className: 'scroll', tabIndex: 0, 'aria-label': 'Report photo' }, sheet);
  const set = z => { zoom = Math.min(4, Math.max(1, z)); sheet.style.width = zoom * 100 + '%'; };
  const pane = h('div', { className: 'photo' }, scroll,
    h('div', { className: 'zoom' },
      h('button', { type: 'button', 'aria-label': 'Zoom out', onclick: () => set(zoom - 0.75) }, '−'),
      h('button', { type: 'button', 'aria-label': 'Zoom in', onclick: () => set(zoom + 0.75) }, '+')));
  /** Moves to a part of the photo, given as [left, top, right, bottom] from 0 to 1, and outlines it. */
  pane.show = ([x0, y0, x1, y1]) => {
    set(Math.min(3, 0.85 / Math.max(0.1, x1 - x0)));
    Object.assign(mark.style, { left: x0 * 100 + '%', top: y0 * 100 + '%', width: (x1 - x0) * 100 + '%', height: (y1 - y0) * 100 + '%' });
    mark.hidden = false;
    scroll.scrollTo({ left: (x0 + x1) / 2 * sheet.offsetWidth - scroll.clientWidth / 2, top: (y0 + y1) / 2 * sheet.offsetHeight - scroll.clientHeight / 2 });
  };
  return pane;
}

/** The claim-sheet form. `fields` is changed in place as the person types. */
function reportForm({ fields, source = {}, check = [], onLook = () => {}, submitText, onChange = () => {}, onSubmit, extra = [] }) {
  const inputs = {}, hints = {}, touched = new Set();
  const showSource = key => {
    const doubt = check.includes(key);
    hints[key].textContent = doubt ? (fields[key] ? 'Hard to read. Compare with the photo.' : 'Could not read this. Look at the photo.')
      : { register: 'Filled from the machine list', report: '' }[source[key]] || FIELDS.find(f => f[0] === key)[2].hint || '';
    hints[key].classList.toggle('register', !doubt && source[key] === 'register');
    inputs[key].classList.toggle('doubt', doubt);
  };
  const clear = key => { if (check.includes(key)) check.splice(check.indexOf(key), 1); };
  const set = (key, value) => { fields[key] = value; inputs[key].value = value; };

  const findMachine = async () => {
    const asked = fields.serialNo + '|' + fields.modelNo;
    if (!fields.serialNo) return;
    const m = await api('findMachine', { serialNo: fields.serialNo, modelNo: fields.modelNo }).catch(() => null);
    if (!m || asked !== fields.serialNo + '|' + fields.modelNo) return;
    let filled = 0;
    for (const key of Object.keys(m)) {
      if (key === 'serialNo' || !m[key] || touched.has(key) || fields[key] === m[key]) continue;
      set(key, m[key]); source[key] = 'register'; clear(key); showSource(key); filled++;
    }
    if (filled) { onChange(); toast('Customer details filled from the machine list. Check them.'); }
  };

  const field = ([key, text, o]) => {
    const common = { id: 'f-' + key, value: fields[key] || '', required: o.required, autocomplete: 'off' };
    const input = inputs[key] = o.choices
      ? h('select', { ...common }, [...new Set([...o.choices, fields[key] || ''])].map(c => h('option', { value: c }, c || 'Not known')))
      : o.rows ? h('textarea', { ...common, rows: o.rows, maxLength: 300 })
        : h('input', { ...common, type: o.type || 'text', inputMode: o.mode, maxLength: 120, list: o.list,
          autocapitalize: o.upper ? 'characters' : 'words', spellcheck: false });
    input.value = fields[key] || '';
    input.addEventListener('input', () => {
      fields[key] = o.upper ? input.value.toUpperCase() : input.value;
      touched.add(key); source[key] = ''; clear(key); showSource(key); onChange();
    });
    input.addEventListener('focus', () => onLook(key));
    if (o.lookup) input.addEventListener('change', findMachine);
    input.setAttribute('aria-describedby', 'h-' + key);
    hints[key] = h('small', { id: 'h-' + key });
    showSource(key);
    return h('div', { className: 'field' + (o.wide ? ' wide' : '') },
      h('label', { htmlFor: 'f-' + key }, text, o.required && h('span', { className: 'must' }, ' needed')), input, hints[key]);
  };

  const sure = h('fieldset', { className: 'sure' }, h('legend', {}, 'Are these details right?'),
    [['Verified', 'Yes, verified'], ['Doubt', 'Not sure about something']].map(([value, text]) =>
      h('label', {}, h('input', { type: 'radio', name: 'verified', value, checked: (fields.verified || 'Verified') === value,
        onchange: () => { fields.verified = value; onChange(); } }), h('span', {}, text))));

  const submit = h('button', { className: 'main' }, submitText);
  return h('form', { className: 'report', onsubmit: async e => {
    e.preventDefault();
    submit.disabled = true;
    submit.textContent = 'Saving…'; // Google can take 10 seconds or more
    try { await onSubmit(); } catch (err) { toast(err.message, true); } finally {
      submit.disabled = false;
      submit.textContent = submitText;
    }
  } },
  h('datalist', { id: 'models' }, MODELS.map(m => h('option', { value: m }))),
  GROUPS.map(([title, list]) => h('section', {}, h('h2', {}, title), h('div', { className: 'grid' }, list.map(field)))),
  sure, h('div', { className: 'end' }, submit, extra));
}

function checkScreen(main, current, id) {
  const d = drafts.find(x => x.id === id);
  if (!d) { go('#upload'); return; }
  const pane = photoPane('data:image/jpeg;base64,' + d.photo);
  const place = drafts.indexOf(d) + 1;
  const head = h('header', {}, h('a', { href: '#upload' }, 'Back to list'),
    h('h1', {}, 'Check the details'), h('p', { className: 'quiet' }, 'Report ' + place + ' of ' + drafts.length));
  if (d.state !== 'ready') {
    main.append(head, h('div', { className: 'check' }, pane, h('div', {},
      h('p', { className: 'note' }, d.state === 'reading' ? 'Reading the report. This takes a few seconds…' : d.note || 'Waiting for its turn to be read.'),
      h('button', { type: 'button', onclick: () => {
        Object.assign(d, byHand(d));
        store.save(d); render();
      } }, 'Type the details instead'))));
    return;
  }
  let timer;
  const saveSoon = () => { clearTimeout(timer); timer = setTimeout(() => { if (drafts.includes(d)) store.save(d); }, 400); };
  main.append(head, h('div', { className: 'check' }, pane, h('div', {},
    (d.warnings || []).map(w => h('p', { className: 'note warn' }, w)),
    d.check && d.check.length > 0 && h('p', { className: 'note doubt' }, plural(d.check.length, 'yellow field') + ' to compare with the photo. Tap a field to see it on the photo.'),
    reportForm({ fields: d.fields, source: d.source, check: d.check, submitText: 'Save to claim sheet', onChange: saveSoon,
      onLook: key => { const spot = d.device && d.device.spots && d.device.spots[key]; if (spot) pane.show(spot); },
      onSubmit: async () => {
        const corrected = FIELDS.filter(([k]) => (d.original[k] || '') !== (d.fields[k] || '')).length;
        await api('saveReport', { clientId: d.id, fields: d.fields, photo: d.photo, thumb: d.thumb, reader: d.reader, corrected });
        clearTimeout(timer);
        await drop(d);
        toast('Saved ' + d.fields.complaintNo + '.');
        const next = drafts.find(x => x.state === 'ready');
        if (current()) go(next ? '#check/' + next.id : '#upload');
      },
      extra: h('button', { type: 'button', className: 'link', onclick: () => discard(d) }, 'Remove this photo') }))));
}

/* ---------------------------------------------------------------- reports */

let lastMonth = '', lastSearch = '';

async function reportsScreen(main, current) {
  main.append(h('header', {}, h('h1', {}, 'Reports')), h('p', { className: 'quiet' }, 'Loading…'));
  const { months, month, reports } = await api('listReports', { month: lastMonth });
  if (!current()) return;
  const admin = me.role === 'admin';
  const body = h('div');
  const search = h('input', { type: 'search', value: lastSearch, placeholder: 'Hospital, complaint, serial or engineer', 'aria-label': 'Search reports' });
  const draw = () => {
    lastSearch = search.value;
    const q = lastSearch.trim().toLowerCase();
    const list = reports.filter(r => !q || [r.complaintNo, r.tsrNo, r.serialNo, r.modelNo, r.hospital, r.city, r.name].join(' ').toLowerCase().includes(q));
    fill(body, list.length
      ? h('div', { className: 'tablewrap' }, h('table', { className: 'cards' },
        h('thead', {}, h('tr', {}, ['Hospital', 'Complaint No', 'TSR No', 'TSR Date', 'Machine', 'Status', admin && 'Engineer'].filter(Boolean).map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, list.map(r => h('tr', {},
          h('td', {}, h('a', { href: '#report/' + r.id, onclick: () => { openReport = r; } }, r.hospital), h('small', {}, r.city)),
          h('td', { 'data-l': 'Complaint No' }, r.complaintNo), h('td', { 'data-l': 'TSR No' }, r.tsrNo),
          h('td', { 'data-l': 'TSR Date' }, niceDate(r.tsrDate)), h('td', { 'data-l': 'Machine' }, r.modelNo + ' / ' + r.serialNo),
          h('td', { 'data-l': 'Status' }, h('span', { className: 'tag ' + r.verified.toLowerCase() }, r.verified)),
          admin && h('td', { 'data-l': 'Engineer' }, r.name))))))
      : h('div', { className: 'empty' }, h('h2', {}, reports.length ? 'No match' : 'No reports yet'),
        h('p', {}, reports.length ? 'Try a different word.' : 'Saved reports show up here.')));
  };
  search.addEventListener('input', draw);
  const choose = h('select', { 'aria-label': 'Month', onchange: () => { lastMonth = choose.value; render(); } },
    months.map(m => h('option', { value: m, selected: m === month }, monthName(m))),
    months.length > 1 && h('option', { value: 'all', selected: month === 'all' }, 'All months'));
  fill(main, h('header', {}, h('h1', {}, 'Reports'), h('p', { className: 'quiet' }, plural(reports.length, 'report') + (admin ? '' : ' of yours'))),
    h('div', { className: 'tools' }, months.length > 0 && choose, search,
      admin && reports.length > 0 && action('Download Excel', b => downloadExcel(month, reports, b), { className: 'main' })), body);
  draw();
}

async function downloadExcel(month, reports, button) {
  const title = month === 'all' ? 'ALL' : monthName(month);
  try {
    const oldest = [...reports].reverse();
    const { buffer, missing } = await buildWorkbook(title, oldest, (n, all) => { button.textContent = 'Adding photos ' + n + '/' + all; });
    const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    h('a', { href: url, download: 'PMS Claim ' + title + '.xlsx' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    if (missing.length) toast('Photo not found for ' + missing.join(', '), true);
  } finally { button.textContent = 'Download Excel'; }
}

let openReport = null;

async function reportScreen(main, current, id) {
  const back = h('a', { href: '#reports' }, 'Back to reports');
  main.append(h('header', {}, back, h('h1', {}, 'Report')), h('p', { className: 'quiet' }, 'Loading…'));
  let r = openReport && openReport.id === id ? openReport : (await api('listReports', { month: 'all' })).reports.find(x => x.id === id);
  if (!current()) return;
  if (!r) { fill(main, back, h('p', { className: 'note' }, 'That report was not found.')); return; }
  const pane = h('div', { className: 'photo' }, h('p', { className: 'quiet' }, 'Loading photo…'));
  const fields = Object.fromEntries([...FIELDS.map(f => f[0]), 'verified'].map(k => [k, r[k]]));
  fill(main, h('header', {}, back, h('h1', {}, r.complaintNo),
    h('p', { className: 'quiet' }, 'Uploaded by ' + r.name + ' on ' + niceDate(r.createdAt) + r.createdAt.slice(10, 16))),
  h('div', { className: 'check' }, pane, h('div', {}, reportForm({ fields, submitText: 'Save changes', onSubmit: async () => {
    openReport = await api('updateReport', { id, fields });
    toast('Changes saved.');
    if (current()) go('#reports');
  }, extra: me.role === 'admin' && action('Delete report', async () => {
    if (!confirm('Take ' + r.complaintNo + ' out of the claim sheet? The photo and a record of it are kept.')) return;
    await api('deleteReport', { id });
    toast('Report deleted.');
    go('#reports');
  }, { className: 'link danger' }) }))));
  const photo = await api('getPhoto', { id });
  if (current()) pane.replaceWith(photoPane('data:image/jpeg;base64,' + photo));
}

/* ---------------------------------------------------------------- numbers */

async function statsScreen(main, current) {
  main.append(h('header', {}, h('h1', {}, 'Numbers')), h('p', { className: 'quiet' }, 'Loading…'));
  const s = await api('stats');
  if (!current()) return;
  const admin = me.role === 'admin';
  const tile = (n, text) => h('div', { className: 'tile' }, h('strong', {}, String(n)), h('span', {}, text));
  const months = Object.keys(s.byMonth).sort().slice(-12);
  const top = Math.max(1, ...months.map(m => s.byMonth[m]));
  const thisClaim = months[months.length - 1];
  fill(main, 
    h('header', {}, h('h1', {}, 'Numbers'), h('p', { className: 'quiet' }, admin ? 'Everyone in the team' : 'Your own uploads')),
    h('div', { className: 'tiles' }, tile(s.total, 'Reports uploaded'), tile(s.thisMonth, 'Uploaded this month'), tile(s.today, 'Uploaded today'),
      tile(s.doubt, 'Marked as doubt')),
    months.length > 0 && h('section', {}, h('h2', {}, 'Reports by claim month'),
      h('div', { className: 'bars', role: 'list' }, months.map(m => {
        const bar = h('i');
        bar.style.height = Math.max(2, s.byMonth[m] / top * 160) + 'px';
        return h('div', { role: 'listitem', tabIndex: 0, title: monthName(m) + ': ' + plural(s.byMonth[m], 'report') }, h('span', {}, String(s.byMonth[m])), bar,
          h('small', {}, monthName(m)));
      }))),
    admin && s.people.length > 0 && h('section', {}, h('h2', {}, 'By engineer'),
      h('div', { className: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {},
        ['Engineer', 'Total', monthName(thisClaim), 'Doubt', 'Fields corrected per report', 'Last upload'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, s.people.map(p => h('tr', {}, h('td', {}, p.name), h('td', {}, String(p.total)),
        h('td', {}, String(p.byMonth[thisClaim] || 0)), h('td', {}, String(p.doubt)),
        h('td', {}, (p.corrected / p.total).toFixed(1)), h('td', {}, niceDate(p.last)))))))),
    !s.total && h('div', { className: 'empty' }, h('h2', {}, 'No numbers yet'), h('p', {}, 'They start with the first saved report.')));
}

/* ------------------------------------------------------------------- team */

async function teamScreen(main, current) {
  if (me.role !== 'admin') { go('#upload'); return; }
  main.append(h('header', {}, h('h1', {}, 'Team')), h('p', { className: 'quiet' }, 'Loading…'));
  const [users, info] = await Promise.all([api('listUsers'), api('adminInfo')]);
  if (!current()) return;
  const change = (u, text, what, props) => action(text, async () => { await api('setUser', { email: u.email, ...what }); if (current()) render(); }, props);
  const row = u => h('li', {},
    h('div', {}, h('strong', {}, u.name || u.email), h('small', {}, [u.email, u.phone, u.location].filter(Boolean).join(', ')),
      h('small', {}, plural(u.total, 'report') + (u.lastUpload ? ', last on ' + niceDate(u.lastUpload) : ''))),
    h('div', { className: 'buttons' }, u.owner ? h('span', { className: 'tag' }, 'Owner') : u.email === me.email ? h('span', { className: 'tag' }, 'You') : [
      u.status !== 'active' && change(u, u.status === 'blocked' ? 'Give access back' : 'Approve', { status: 'active' }, { className: 'main' }),
      u.status === 'active' && change(u, u.role === 'admin' ? 'Make engineer' : 'Make admin', { role: u.role === 'admin' ? 'engineer' : 'admin' }),
      u.status !== 'blocked' && change(u, u.status === 'pending' ? 'Refuse' : 'Block', { status: 'blocked' })]));
  const group = (title, status) => {
    const list = users.filter(u => u.status === status);
    return list.length > 0 && h('section', {}, h('h2', {}, title), h('ul', { className: 'people' }, list.map(row)));
  };
  const input = h('input', { type: 'file', accept: '.xlsx', className: 'hidden', onchange: async () => {
    const file = input.files[0];
    if (!file) return;
    try {
      toast('Reading ' + file.name + '…');
      const rows = await readMachines(file);
      if (!rows.length) throw new Error('No machines found. The sheet needs SERIAL NO and Model No columns.');
      const r = await api('importMachines', { rows });
      toast(plural(r.added, 'machine') + ' added, ' + r.updated + ' updated.');
      if (current()) render();
    } catch (e) { console.error(e); toast(e.message, true); } finally { input.value = ''; }
  } });
  fill(main, h('header', {}, h('h1', {}, 'Team')),
    group('Waiting for approval', 'pending'), group('Active', 'active'), group('Blocked', 'blocked'),
    h('section', {}, h('h2', {}, 'Claim sheet'), h('p', {}, 'Only the owner Google account can open it. Engineers never see it.'),
      h('a', { className: 'button', href: info.claimsUrl, target: '_blank', rel: 'noopener' }, 'Open in Google Sheets')),
    h('section', {}, h('h2', {}, 'Machine list'),
      h('p', {}, plural(info.machines, 'machine') + ' known. When a serial number matches, the app fills in the customer, address and installation date. Add more from any past claim Excel.'),
      h('label', { className: 'button' }, 'Add from claim Excel', input)));
}

function meScreen(main) {
  main.append(h('header', {}, h('h1', {}, 'Me'), h('p', { className: 'quiet' }, me.email)),
    h('div', { className: 'narrow' }, profileForm('Save', () => { localStorage.setItem('pms-me', JSON.stringify(me)); toast('Saved.'); }),
      h('button', { type: 'button', onclick: signOut }, 'Sign out')));
}

/* ------------------------------------------------------------------ start */

addEventListener('hashchange', render);
addEventListener('online', () => { if (me && me.status === 'active') work(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(console.error);

if (!auth.configured) {
  fill(root, h('div', { className: 'signin' }, h('h1', {}, 'Almost there'),
    h('p', { className: 'lead' }, 'This site still needs its settings. Follow docs/SETUP.md in the project.')));
} else {
  auth.start((who, error) => {
    person = who;
    if (!who) { me = null; drafts = []; signInScreen(error); return; }
    enter().catch(e => gate('Could not open the app', e.message, action('Try again', enter, { className: 'main' })));
  });
}
