import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const edge = process.env.FU_E2E_BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const viteNode = process.env.FU_E2E_VITE_NODE ?? process.execPath;
const temp = mkdtempSync(join(tmpdir(), 'bmd-fu-functional-e2e-'));
const profile = join(temp, 'profile');
const fixturesPath = join(root, 'systems/fabula_ultima/fixtures/orc-hero-original.json');
const inputPath = join(temp, 'orc-hero-e2e.json');
const libraryName = `FU E2E ${Date.now()}`;
const secondLibraryName = `FU Round Trip ${Date.now()}`;
const unsupportedSpellField = `preserve-${Date.now()}`;
const cdpEvents = [];
const spawnReady = new WeakMap();

const source = JSON.parse(readFileSync(fixturesPath, 'utf8'));
source.spells = [{
  name: 'E2E Rune', mp: '5', effect: 'A test spell with an unknown field.', customRule: unsupportedSpellField,
}];
writeFileSync(inputPath, JSON.stringify(source), 'utf8');

let server;
let browser;
let client;
let origin;
let debuggingPort;
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

function spawnChecked(command, args, options, label) {
  const child = spawn(command, args, options);
  const ready = new Promise((resolveSpawn, rejectSpawn) => {
    child.once('spawn', resolveSpawn);
    child.on('error', (error) => rejectSpawn(new Error(`Could not start ${label}.`, { cause: error })));
  });
  ready.catch(() => {});
  spawnReady.set(child, ready);
  return child;
}

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolveListen, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolveListen);
  });
  const { port } = probe.address();
  await new Promise((resolveClose, reject) => probe.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

async function stop(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
  let resolveExit;
  const exited = new Promise((resolve) => { resolveExit = resolve; });
  child.once('exit', resolveExit);
  child.kill();
  if (await Promise.race([exited.then(() => true), delay(5_000).then(() => false)])) return;
  child.kill('SIGKILL');
  if (!await Promise.race([exited.then(() => true), delay(2_000).then(() => false)])) {
    throw new Error(`Process ${child.pid} did not exit during E2E cleanup.`);
  }
}

async function waitFor(url, message, timeout = 30_000, child) {
  if (child) await spawnReady.get(child);
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      throw new Error(`${message} Process exited with code ${child.exitCode ?? 'unknown'} and signal ${child.signalCode ?? 'none'}.`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch { /* Service is still starting. */ }
    await delay(150);
  }
  throw new Error(message);
}

function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  let nextId = 0;
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) {
      if (['Runtime.exceptionThrown', 'Runtime.consoleAPICalled', 'Network.loadingFailed', 'Log.entryAdded'].includes(message.method)) {
        cdpEvents.push(message);
      }
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });
  return {
    ready: new Promise((resolveReady, rejectReady) => {
      socket.addEventListener('open', resolveReady, { once: true });
      socket.addEventListener('error', rejectReady, { once: true });
    }),
    close: () => {
      if (socket.readyState === WebSocket.CLOSED) return Promise.resolve();
      return new Promise((resolveClose) => {
        socket.addEventListener('close', resolveClose, { once: true });
        socket.close();
      });
    },
    send(method, params = {}) {
      const id = ++nextId;
      return new Promise((resolveRequest, rejectRequest) => {
        pending.set(id, { resolve: resolveRequest, reject: rejectRequest });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function run() {
  const serverPort = await freePort();
  debuggingPort = await freePort();
  origin = `http://127.0.0.1:${serverPort}/`;
  server = spawnChecked(viteNode, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', String(serverPort), '--strictPort'], {
    cwd: root, stdio: 'ignore', windowsHide: true,
  }, 'Vite preview server');
  await waitFor(`${origin}systems/fabula_ultima/fixtures/valid-monster.json`, 'Vite did not serve the FU app.', 30_000, server);

  browser = spawnChecked(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessPermissionPrompt,BlockInsecurePrivateNetworkRequests', `--remote-debugging-port=${debuggingPort}`, `--user-data-dir=${profile}`, 'about:blank'], {
    cwd: root, stdio: 'ignore', windowsHide: true,
  }, 'Edge browser');
  await waitFor(`http://127.0.0.1:${debuggingPort}/json/version`, 'Edge remote debugging endpoint unavailable.', 30_000, browser);
  const target = await (await fetch(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`, { method: 'PUT' })).json();
  client = connect(target.webSocketDebuggerUrl);
  await client.ready;

  const send = (method, params) => client.send(method, params);
  const evaluate = async (expression, returnByValue = true) => {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text);
    return returnByValue ? response.result.value : response.result;
  };
  const waitForPage = async (expression, message, timeout = 15_000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    const state = await evaluate("({ url: location.href, title: document.title, readyState: document.readyState, body: document.body?.innerText?.slice(0, 700), root: document.querySelector('#root')?.innerHTML?.slice(0, 700), scripts: [...document.scripts].map((script) => script.src), resources: performance.getEntriesByType('resource').map((entry) => entry.name).slice(-12) })");
    throw new Error(`${message} Page state: ${JSON.stringify(state)}; browser events: ${JSON.stringify(cdpEvents.slice(-12))}`);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Network.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async ({ suggestedName }) => ({ name: suggestedName, createWritable: async () => ({ write: async (data) => { window.__bmdE2EExport = { filename: suggestedName, bytes: Array.from(new Uint8Array(data)) }; }, close: async () => {}, abort: async () => {} }) }) });` });
  await send('Page.navigate', { url: origin });
  await waitForPage("document.querySelector('.page-heading h1')?.textContent === 'Bibliotecas'", 'The libraries screen did not load.', 60_000);

  await evaluate("[...document.querySelectorAll('button')].find((button) => button.textContent.includes('Nova biblioteca')).click()");
  await waitForPage("document.querySelector('#library-form') !== null", 'The new library form did not open.');
  await evaluate(`(() => {
    const form = document.querySelector('#library-form');
    const name = form.querySelector('input[required]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, ${JSON.stringify(libraryName)});
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const system = form.querySelector('select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(system, 'fabula_ultima');
    system.dispatchEvent(new Event('change', { bubbles: true }));
    form.requestSubmit();
  })()`);
  await waitForPage(`document.querySelector('.detail-heading h1')?.textContent === ${JSON.stringify(libraryName)}`, 'The FU library was not created.');
  await waitForPage("[...document.querySelectorAll('.detail-actions button')].some((button) => button.textContent.includes('Fultimator'))", 'The FU module did not register the Fultimator importer.');
  const detailActions = await evaluate("({ system: document.querySelector('.system-label')?.textContent, buttons: [...document.querySelectorAll('.detail-actions button')].map((button) => button.textContent.trim()) })");
  assert(detailActions.system?.includes('Fábula') && detailActions.buttons.some((label) => label.includes('Fultimator')), `The library did not register the FU importer: ${JSON.stringify(detailActions)}`);
  await evaluate("[...document.querySelectorAll('.detail-actions button')].find((button) => button.textContent.includes('Fultimator')).click()");
  await waitForPage("document.querySelector('.external-import-dialog input[type=file]') !== null", 'The Fultimator import dialog did not open.');
  const input = await evaluate("document.querySelector('.external-import-dialog input[type=file]')", false);
  await send('DOM.setFileInputFiles', { objectId: input.objectId, files: [inputPath] });
  await evaluate("[...document.querySelectorAll('.external-import-dialog button')].find((button) => button.textContent.includes('Validar arquivo')).click()");
  await waitForPage("document.querySelector('.external-import-preview') !== null", 'The Fultimator import preview did not appear.');

  const previewName = await evaluate("document.querySelector('.external-import-preview li strong')?.textContent");
  assert(previewName === 'Orc Hero', `Unexpected imported preview name: ${previewName}`);
  await evaluate("[...document.querySelectorAll('.external-import-dialog button')].find((button) => button.textContent.includes('Confirmar e importar')).click()");
  await waitForPage("document.querySelector('.monster-summary-open strong')?.textContent === 'Orc Hero'", 'The imported monster was not persisted to the library.');

  const unmappedEntries = await evaluate(`(() => {
    const rows = JSON.parse(localStorage.getItem('bmd.stage3.monsters') || '[]');
    return rows.find((row) => row.document?.name === 'Orc Hero')?.document?.sourceMetadata?.unmapped ?? null;
  })()`);
  const preservedSpellField = unmappedEntries?.find((entry) => entry.path === '/spells/0/customRule') ?? null;
  assert(preservedSpellField?.rawJson === JSON.stringify(unsupportedSpellField), `The custom Fultimator field was not persisted. Unmapped entries: ${JSON.stringify(unmappedEntries)}`);

  await evaluate("document.querySelector('.monster-summary-open').click()");
  await waitForPage("document.querySelector('.fu-monster-sheet') !== null", 'The public FU Viewer did not open.');
  await waitForPage("document.querySelector('.fu-review-notice') !== null", `The Viewer did not surface a review notice for preserved ${preservedSpellField.path}.`);

  await send('Page.reload');
  await waitForPage(`[...document.querySelectorAll('.library-card')].some((card) => card.textContent.includes(${JSON.stringify(libraryName)}))`, 'The library was not restored after page reload.');
  await evaluate(`[...document.querySelectorAll('.library-card')].find((card) => card.textContent.includes(${JSON.stringify(libraryName)})).click()`);
  await waitForPage(`document.querySelector('.detail-heading h1')?.textContent === ${JSON.stringify(libraryName)}`, 'The restored library did not reopen.');
  await waitForPage("document.querySelector('.monster-summary-open strong')?.textContent === 'Orc Hero'", 'The imported monster did not survive page reload.');
  await evaluate("document.querySelector('.monster-summary-open').click()");
  await waitForPage("document.querySelector('.fu-review-notice') !== null", 'The imported spell review notice did not survive page reload.');

  await evaluate("[...document.querySelectorAll('.monster-sheet-header .sheet-actions button')].find((button) => button.textContent.trim() === 'Exportar').click()");
  await waitForPage("window.__bmdE2EExport?.bytes?.length > 0", 'The public monster export action did not save a ZIP package.');
  const exported = await evaluate('window.__bmdE2EExport');
  assert(exported.filename.toLowerCase().endsWith('.monster.zip'), `Unexpected portable export name: ${exported.filename}`);
  const zipPath = join(temp, basename(exported.filename));
  writeFileSync(zipPath, Buffer.from(exported.bytes));

  await evaluate("document.querySelector('.monster-sheet-header .back-link').click()");
  await waitForPage("document.querySelector('.detail-heading h1') !== null", 'The first library did not reopen after closing the Viewer.');
  await evaluate("[...document.querySelectorAll('.sidebar nav .nav-item')].find((button) => button.textContent.includes('Bibliotecas')).click()");
  await waitForPage("document.querySelector('.page-heading h1')?.textContent === 'Bibliotecas'", 'The libraries list did not reopen.');
  await evaluate("[...document.querySelectorAll('.page-heading-actions button')].find((button) => button.textContent.includes('Nova biblioteca')).click()");
  await waitForPage("document.querySelector('#library-form') !== null", 'The second library form did not open.');
  await evaluate(`(() => {
    const form = document.querySelector('#library-form');
    const name = form.querySelector('input[required]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, ${JSON.stringify(secondLibraryName)});
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const system = form.querySelector('select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(system, 'fabula_ultima');
    system.dispatchEvent(new Event('change', { bubbles: true }));
    form.requestSubmit();
  })()`);
  await waitForPage(`document.querySelector('.detail-heading h1')?.textContent === ${JSON.stringify(secondLibraryName)}`, 'The second FU library was not created.');
  await waitForPage("[...document.querySelectorAll('.detail-actions button')].some((button) => button.textContent.includes('Importar monstro') && !button.disabled)", 'The public monster import action did not become available.');
  await evaluate("[...document.querySelectorAll('.detail-actions button')].find((button) => button.textContent.includes('Importar monstro')).click()");
  await waitForPage("document.querySelector('.portable-import-dialog input[type=file]') !== null", 'The portable monster import dialog did not open.');
  const portableInput = await evaluate("document.querySelector('.portable-import-dialog input[type=file]')", false);
  await send('DOM.setFileInputFiles', { objectId: portableInput.objectId, files: [zipPath] });
  await evaluate("[...document.querySelectorAll('.portable-import-dialog button')].find((button) => button.textContent.includes('Validar pacotes')).click()");
  await waitForPage("document.querySelector('.portable-preview-table tbody tr') !== null", 'The exported ZIP did not produce an import preview.');
  const portablePreview = await evaluate("document.querySelector('.portable-preview-table tbody')?.innerText ?? ''");
  assert(portablePreview.includes('Orc Hero'), `The exported ZIP preview did not contain the FU monster: ${portablePreview}`);
  await evaluate("[...document.querySelectorAll('.portable-import-dialog button')].find((button) => button.textContent.trim() === 'Importar 1 pacote(s)').click()");
  await waitForPage("document.querySelector('.monster-summary-open strong')?.textContent === 'Orc Hero'", 'The ZIP monster was not imported into the second library.');
  const roundTripData = await evaluate(`(() => {
    const libraries = JSON.parse(localStorage.getItem('bmd.stage2.libraries') || '[]');
    const target = libraries.find((library) => library.name === ${JSON.stringify(secondLibraryName)});
    const rows = JSON.parse(localStorage.getItem('bmd.stage3.monsters') || '[]');
    const item = rows.find((row) => row.document?.libraryId === target?.id && row.document?.name === 'Orc Hero');
    return item?.document?.sourceMetadata?.unmapped?.find((entry) => entry.path === '/spells/0/customRule') ?? null;
  })()`);
  assert(roundTripData?.rawJson === preservedSpellField.rawJson, `The portable ZIP round-trip changed the preserved Fultimator field: ${JSON.stringify(roundTripData)}`);
  await evaluate("document.querySelector('.monster-summary-open').click()");
  await waitForPage("document.querySelector('.fu-review-notice') !== null", 'The round-tripped Viewer did not display the spell review notice.');

  return {
    library: libraryName, monster: previewName, persistedUnmapped: preservedSpellField,
    exportedFile: exported.filename, importedLibrary: secondLibraryName,
    roundTripUnmapped: roundTripData, reviewNoticeAfterRoundTrip: true,
  };
}

let result;
let executionError;
try { result = await run(); }
catch (error) { executionError = error; }

const cleanupErrors = [];
for (const [label, cleanup] of [
  ['CDP client', () => client?.close()],
  ['Edge browser', () => stop(browser)],
  ['Vite preview server', () => stop(server)],
  ['temporary profile and files', () => rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })],
]) {
  try { await cleanup(); }
  catch (error) { cleanupErrors.push(new Error(`Failed to clean up ${label}.`, { cause: error })); }
}

if (executionError && cleanupErrors.length) {
  throw new AggregateError([executionError, ...cleanupErrors], 'The FU E2E failed and one or more cleanup steps also failed.');
}
if (executionError) throw executionError;
if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'The FU E2E passed but cleanup failed.');
process.stdout.write(`${JSON.stringify(result)}\n`);
