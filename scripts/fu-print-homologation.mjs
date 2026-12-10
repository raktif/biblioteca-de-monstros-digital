import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9342;
const output = 'docs/validation/fu-print-homologation';
const profile = mkdtempSync(join(process.env.TEMP ?? 'C:/Windows/Temp', 'bmd-fu-print-'));
const origin = 'http://127.0.0.1:5173/';
mkdirSync(output, { recursive: true });
const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForEndpoint() {
  for (let i = 0; i < 100; i += 1) {
    try { return await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await delay(100); }
  }
  throw new Error('Edge remote debugging endpoint unavailable');
}
function connect(url) {
  const ws = new WebSocket(url);
  const pending = new Map();
  let id = 0;
  ws.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message)); else entry.resolve(message.result);
  });
  return {
    ready: new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); }),
    close: () => ws.close(),
    send(method, params = {}) { const requestId = ++id; return new Promise((resolve, reject) => { pending.set(requestId, { resolve, reject }); ws.send(JSON.stringify({ id: requestId, method, params })); }); },
  };
}

const fixture = await (await fetch(`${origin}systems/fabula_ultima/fixtures/valid-monster.json`)).json();
fixture.name = 'Guardião de Latão';
fixture.description = 'Sentinela de bronze criada para proteger os salões subterrâneos. Esta frase longa verifica quebra de texto e paginação sem cortes. '.repeat(40);
fixture.traits = [{ name: 'Corpo mecânico', text: 'Texto livre preservado sem interpretação mecânica.' }];
fixture.spells = [];
fixture.sourceMetadata = { sourceFormat: 'fultimator-json', adapterVersion: 1, unmapped: [{ path: '/spells', rawJson: JSON.stringify([{ name: 'Pulso de bronze', text: 'Dado externo preservado.' }]) }] };
function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBytes, data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, checksum]);
}
const portraitWidth = 160;
const portraitHeight = 220;
const pixels = Buffer.alloc((portraitWidth * 4 + 1) * portraitHeight);
for (let y = 0; y < portraitHeight; y += 1) {
  const row = y * (portraitWidth * 4 + 1);
  pixels[row] = 0;
  for (let x = 0; x < portraitWidth; x += 1) {
    const head = ((x - 80) / 32) ** 2 + ((y - 57) / 34) ** 2 <= 1;
    const body = y > 90 && y < 215 && Math.abs(x - 80) < 18 + (y - 90) * 0.45;
    const ear = y > 28 && y < 57 && (Math.abs(x - 80) > 25 && Math.abs(x - 80) < 49 - (y - 28) * 0.4);
    const eye = y > 53 && y < 61 && (x === 69 || x === 91);
    const color = eye ? [35, 43, 39, 255] : body ? [40, 83, 70, 255] : head ? (ear ? [89, 69, 51, 255] : [217, 173, 104, 255]) : [199, 228, 224, 255];
    const offset = row + 1 + x * 4;
    pixels.set(color, offset);
  }
}
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(portraitWidth, 0); ihdr.writeUInt32BE(portraitHeight, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(pixels)), pngChunk('IEND', Buffer.alloc(0))]);
const portrait = `data:image/png;base64,${png.toString('base64')}`;
const library = { id: fixture.libraryId, systemCode: 'fabula_ultima', systemName: 'Fábula Última', name: 'Homologação de impressão FU', imageDataUrl: null, cropX: 50, cropY: 50, activeMonsterCount: 1, totalMonsterCount: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null, purgeAfter: null, rowVersion: 1 };
const seed = `(() => { const library=${JSON.stringify(library)}; const document=${JSON.stringify(fixture)}; document.image=null; localStorage.setItem('bmd.stage2.libraries',JSON.stringify([library])); localStorage.setItem('bmd.stage3.monsters',JSON.stringify([{document,imageDataUrl:${JSON.stringify(portrait)},previousStatus:null}])); localStorage.setItem('bmd.preferences.favorites','[]'); })();`;

try {
  await waitForEndpoint();
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(origin)}`, { method: 'PUT' })).json();
  const client = connect(target.webSocketDebuggerUrl);
  await client.ready;
  const send = (method, params) => client.send(method, params);
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: seed });
  await send('Page.navigate', { url: origin });
  for (let i = 0; i < 100; i += 1) { if (await evaluate("document.querySelector('.library-card') !== null")) break; await delay(100); }
  const libraryState = await evaluate("({cards:document.querySelectorAll('.library-card').length,body:document.body.innerText.slice(0,1200)})");
  if (libraryState.cards === 0) throw new Error(`FU test library did not render: ${JSON.stringify(libraryState)}`);
  await evaluate("document.querySelector('.library-card').click()");
  for (let i = 0; i < 100; i += 1) { if (await evaluate("document.querySelector('.monster-summary-open') !== null")) break; await delay(100); }
  await evaluate("document.querySelector('.monster-summary-open').click()");
  for (let i = 0; i < 100; i += 1) { if (await evaluate("document.querySelector('.fu-monster-sheet') !== null")) break; await delay(100); }
  await evaluate("window.dispatchEvent(new Event('beforeprint'))");
  await send('Emulation.setEmulatedMedia', { media: 'print' });
  const metrics = await evaluate("(() => { const sheet=document.querySelector('.fu-monster-sheet'); const technical=sheet?.querySelector('.fu-technical-details'); const content=technical?.querySelector('ul'); const action=sheet?.querySelector('.fu-print-action'); const portrait=sheet?.querySelector('.fu-sheet-image img'); const description=sheet?.querySelector('.fu-sheet-description')?.textContent??''; const sectionDescription=[...sheet?.querySelectorAll('.fu-rule-section .fu-preserved-text')??[]].find((item)=>item.textContent===description); return {sheetVisible:!!sheet&&getComputedStyle(sheet).display!=='none',descriptionLength:description.length,descriptionOccurrencesInPrintText:(sheet?.innerText.match(/Sentinela de bronze/g)??[]).length,headerDescriptionDisplay:sheet?.querySelector('.fu-sheet-description')?getComputedStyle(sheet.querySelector('.fu-sheet-description')).display:null,sectionDescriptionVisible:sectionDescription?getComputedStyle(sectionDescription).display!=='none':false,portraitVisible:!!portrait&&getComputedStyle(portrait).display!=='none'&&portrait.complete&&portrait.naturalWidth>0,portraitSourceWidth:portrait?.naturalWidth??0,portraitSourceHeight:portrait?.naturalHeight??0,portraitRenderedHeight:portrait?.getBoundingClientRect().height??0,technicalDisclosureOpen:technical?.open??null,collapsedTechnicalContentDisplay:content?getComputedStyle(content).display:null,technicalText:technical?.innerText??'',printActionDisplay:action?getComputedStyle(action).display:null,overlayPosition:getComputedStyle(document.querySelector('.monster-sheet-overlay')).position}; })()");
  if (!metrics.sheetVisible || metrics.descriptionLength < 3000 || metrics.descriptionOccurrencesInPrintText !== 40 || metrics.headerDescriptionDisplay !== 'none' || !metrics.sectionDescriptionVisible || !metrics.portraitVisible || metrics.portraitRenderedHeight <= 0 || !metrics.technicalDisclosureOpen || metrics.collapsedTechnicalContentDisplay === 'none' || !metrics.technicalText.includes('Poderes disponíveis:') || metrics.printActionDisplay !== 'none' || metrics.overlayPosition !== 'static') throw new Error(`Unexpected FU print layout: ${JSON.stringify(metrics)}`);
  const results = [];
  for (const paper of [{ name: 'A4', width: 8.27, height: 11.69 }, { name: 'Letter', width: 8.5, height: 11 }]) {
    const pdf = await send('Page.printToPDF', { paperWidth: paper.width, paperHeight: paper.height, marginTop: 0.47, marginBottom: 0.47, marginLeft: 0.47, marginRight: 0.47, printBackground: true, preferCSSPageSize: false, displayHeaderFooter: false });
    const bytes = Buffer.from(pdf.data, 'base64');
    const pages = (bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
    if (pages < 2) throw new Error(`Expected at least two portrait ${paper.name} pages, got ${pages}`);
    const imageObjects = (bytes.toString('latin1').match(/\/Subtype\s*\/Image\b/g) || []).length;
    if (imageObjects < 1) throw new Error(`Expected the local portrait to be embedded in the ${paper.name} PDF`);
    const filename = `fu-long-sheet-${paper.name.toLocaleLowerCase()}.pdf`;
    writeFileSync(join(output, filename), bytes);
    results.push({ paper: paper.name, orientation: 'portrait', filename, pages, imageObjects, ...metrics });
  }
  await evaluate("window.dispatchEvent(new Event('afterprint'))");
  writeFileSync(join(output, 'metrics.json'), JSON.stringify(results, null, 2));
  client.close();
  process.stdout.write(`${JSON.stringify(results)}\n`);
} finally {
  browser.kill();
}
