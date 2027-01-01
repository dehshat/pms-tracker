import { api } from './api.js';

const COLUMNS = [
  ['S. No', 6], ['Complaint No', 14, 'complaintNo'], ['TSR NO', 10, 'tsrNo'], ['TSR DATE', 12, 'tsrDate'],
  ['SERIAL NO', 11, 'serialNo'], ['Model No', 11, 'modelNo'], ['Verified', 11, 'verified'],
  ['Product Description', 24, 'product'], ['AMOUNT', 11], ['Installation Date', 16, 'installDate'],
  ['AMC / Warranty Status', 16, 'amcStatus'], ['Hospital Name', 36, 'hospital'], ['Taluk/City', 15, 'city'], ['', 3],
  ['Contact Person', 26, 'contact'], ['Telephone', 14, 'phone'], ['Alternate No', 14, 'altPhone'],
  ['Address', 50, 'address'], ['State', 15, 'state'], ['PMS Report Photo', 26], ['Uploaded By', 20, 'name'],
  ['Uploaded On', 19, 'createdAt']
];
const PHOTO_COL = COLUMNS.findIndex(c => c[0] === 'PMS Report Photo');
const ROW_HEIGHT = 190;  // points

async function library() {
  if (!window.ExcelJS) {
    await new Promise((done, fail) => {
      const tag = document.createElement('script');
      tag.src = '/vendor/exceljs.min.js';
      tag.onload = done;
      tag.onerror = () => fail(new Error('Could not load the Excel tool. Try again.'));
      document.head.append(tag);
    });
  }
  return window.ExcelJS;
}

/** Builds the claim workbook with each report photo inside its own row. */
export async function buildWorkbook(month, reports, onProgress) {
  const ExcelJS = await library();
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(month + ' PMS', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = COLUMNS.map(([header, width]) => ({ header, width }));
  sheet.getRow(1).font = { bold: true };
  const missing = [];
  for (let i = 0; i < reports.length; i += 10) {
    onProgress(i, reports.length);
    const batch = reports.slice(i, i + 10);
    const thumbs = await api('getThumbs', { ids: batch.map(r => r.id) });
    batch.forEach((r, j) => {
      const number = i + j + 2;
      const row = sheet.getRow(number);
      COLUMNS.forEach(([, , key], c) => { if (key && r[key]) row.getCell(c + 1).value = r[key]; });
      row.getCell(1).value = number - 1;
      if (/^\d+$/.test(r.tsrNo)) row.getCell(3).value = Number(r.tsrNo);
      const [y, m, d] = r.tsrDate.split('-').map(Number);
      row.getCell(4).value = new Date(Date.UTC(y, m - 1, d));
      row.getCell(4).numFmt = 'dd-mm-yyyy';
      row.height = ROW_HEIGHT;
      row.alignment = { vertical: 'middle', wrapText: true };
      if (!thumbs[r.id]) { missing.push(r.complaintNo); return; }
      const { width, height } = jpegSize(thumbs[r.id]);
      const scale = Math.min(178 / width, (ROW_HEIGHT * 4 / 3 - 8) / height);
      sheet.addImage(book.addImage({ base64: thumbs[r.id], extension: 'jpeg' }), {
        tl: { col: PHOTO_COL + 0.03, row: number - 1 + 0.02 },
        ext: { width: width * scale, height: height * scale }, editAs: 'oneCell'
      });
    });
  }
  return { buffer: await book.xlsx.writeBuffer(), missing };
}

function jpegSize(base64) {
  const b = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  let i = 2;
  while (i < b.length) {
    const marker = b[i + 1];
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
      return { height: b[i + 5] * 256 + b[i + 6], width: b[i + 7] * 256 + b[i + 8] };
    }
    i += 2 + b[i + 2] * 256 + b[i + 3];
  }
  return { width: 640, height: 900 };
}

/** Reads machines out of a past claim workbook, whatever order its columns are in. */
export async function readMachines(file) {
  const ExcelJS = await library();
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const names = { 'serial no': 'serialNo', 'model no': 'modelNo', 'product description': 'product',
    'installation date': 'installDate', 'amc / warranty status': 'amcStatus', 'hospital name': 'hospital',
    'taluk/city': 'city', 'contact person': 'contact', 'telephone': 'phone', 'alternate no': 'altPhone',
    'address': 'address', 'state': 'state' };
  const rows = [];
  book.eachSheet(sheet => {
    const map = {};
    sheet.getRow(1).eachCell((cell, c) => {
      const key = names[cell.text.trim().toLowerCase().replace(/\s+/g, ' ')];
      if (key) map[c] = key;
    });
    if (!Object.values(map).includes('serialNo') || !Object.values(map).includes('modelNo')) return;
    sheet.eachRow((row, n) => {
      if (n === 1) return;
      const item = {};
      for (const c in map) {
        const v = row.getCell(Number(c)).value;
        item[map[c]] = v instanceof Date ? v.toISOString().slice(0, 10) : row.getCell(Number(c)).text.trim();
      }
      if (item.serialNo && item.modelNo) rows.push(item);
    });
  });
  return rows;
}
