import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const cdp = 'http://127.0.0.1:9343';
const output = 'docs/validation/fu-visual-homologation';
const testLibraryName = 'Teste dev';
const testMonsterName = 'Teste visual nativo 200%';
mkdirSync(output, { recursive: true });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getTarget() {
  for (let i = 0; i < 100; i += 1) {
    const targets = await (await fetch(`${cdp}/json/list`)).json();
    const target = targets.find((item) => item.type === 'page' && item.url.includes('5173'));
    if (target) return target;
    await delay(100);
  }
  throw new Error('Tauri WebView2 CDP target not found at port 9343');
}

function connect(url) {
  const ws = new WebSocket(url); const pending = new Map(); let id = 0;
  ws.addEventListener('message', ({ data }) => { const message = JSON.parse(data); const entry = pending.get(message.id); if (!entry) return; pending.delete(message.id); message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result); });
  return {
    ready: new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); }),
    close: () => ws.close(),
    send(method, params = {}) { const requestId = ++id; return new Promise((resolve, reject) => { pending.set(requestId, { resolve, reject }); ws.send(JSON.stringify({ id: requestId, method, params })); }); },
  };
}

const target = await getTarget();
const client = connect(target.webSocketDebuggerUrl);
await client.ready;
let zoomApplied = false;
const send = (method, params = {}) => client.send(method, params);
const evaluate = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
};

try {
  await send('Page.enable'); await send('Runtime.enable');
  let appReady = false;
  for (let i = 0; i < 600; i += 1) { if (await evaluate("document.querySelector('.app-shell') !== null")) { appReady = true; break; } await delay(100); }
  if (!appReady) throw new Error(`Tauri app shell did not render: ${JSON.stringify(await evaluate("({href:location.href,body:document.body.innerText.slice(0,600)})"))}`);

  const runtime = await evaluate("window.__TAURI_INTERNALS__.invoke('app_initialize')");
  const libraries = await evaluate("window.__TAURI_INTERNALS__.invoke('library_list')");
  const matches = libraries.filter((item) => item.name === 'Teste dev');
  if (matches.length !== 1 || matches[0].systemCode !== 'fabula_ultima') throw new Error(`Expected exactly one existing FU library named Teste dev; found ${JSON.stringify(matches.map(({id,name,systemCode})=>({id,name,systemCode})))}`);
  const library = matches[0];
  const page = await evaluate(`window.__TAURI_INTERNALS__.invoke('monster_list',{query:{libraryId:${JSON.stringify(library.id)},status:'active',search:'',facets:{},favoriteOnly:false,sortDirection:'asc',page:0,pageSize:100}})`);
  const matchesMonster = page.items.filter((item) => item.name === testMonsterName && item.libraryId === library.id);
  if (matchesMonster.length !== 1) throw new Error(`Expected exactly one test monster inside Teste dev; found ${JSON.stringify(matchesMonster)}`);
  const monster = matchesMonster[0];
  const record = await evaluate(`window.__TAURI_INTERNALS__.invoke('monster_get',{id:${JSON.stringify(monster.id)}})`);
  if (record.document.schemaVersion !== 2) throw new Error(`Test monster is not FU domain schema v2: ${record.document.schemaVersion}`);

  if (await evaluate("document.querySelector('.fu-monster-form') !== null")) {
    await evaluate("Array.from(document.querySelectorAll('.fu-monster-form button')).find((button)=>button.textContent.trim()==='Cancelar')?.click()");
    await delay(200);
  }
  if (await evaluate("document.querySelector('.fu-monster-sheet') !== null")) {
    await evaluate("document.querySelector('.monster-sheet-header .back-link')?.click()");
    await delay(250);
  }

  const initialWindow = await send('Browser.getWindowForTarget');
  await send('Browser.setWindowBounds', { windowId: initialWindow.windowId, bounds: { left: 0, top: 0, width: 1366, height: 768, windowState: 'normal' } });
  await send('Page.bringToFront');
  await evaluate("window.__TAURI_INTERNALS__.invoke('plugin:webview|set_webview_zoom',{label:'main',value:2})");
  zoomApplied = true;
  await delay(400);
  const zoomProbe = await evaluate("({innerWidth,innerHeight,outerWidth,outerHeight,devicePixelRatio,visualViewportScale:visualViewport.scale,visualViewportWidth:visualViewport.width})");
  if (zoomProbe.devicePixelRatio < 1.9 || zoomProbe.innerWidth > 710) throw new Error(`WebView2 native zoom did not reach 200%: ${JSON.stringify(zoomProbe)}`);
  const windowInfo = await send('Browser.getWindowForTarget');

  let openLibrary = false;
  for (let i = 0; i < 100; i += 1) { if (await evaluate("document.querySelector('.monster-summary-open') !== null")) { openLibrary = true; break; } await delay(100); }
  if (!openLibrary) {
    const libraryButton = await evaluate(`Array.from(document.querySelectorAll('.library-card')).find((card)=>card.textContent.includes(${JSON.stringify(testLibraryName)})) !== undefined`);
    if (!libraryButton) throw new Error('Teste dev library card is not present in Tauri UI');
    await evaluate(`Array.from(document.querySelectorAll('.library-card')).find((card)=>card.textContent.includes(${JSON.stringify(testLibraryName)})).click()`);
  }
  let testSummary = false;
  for (let i = 0; i < 200; i += 1) { if (await evaluate(`Array.from(document.querySelectorAll('.monster-summary-open')).some((button)=>button.textContent.includes(${JSON.stringify(testMonsterName)}))`)) { testSummary = true; break; } await delay(100); }
  if (!testSummary) throw new Error(`Test monster row did not render in Teste dev: ${JSON.stringify(await evaluate("({body:document.body.innerText.slice(-1200),rows:[...document.querySelectorAll('.monster-summary-open')].map(x=>x.textContent)})"))}`);
  await evaluate(`Array.from(document.querySelectorAll('.monster-summary-open')).find((button)=>button.textContent.includes(${JSON.stringify(testMonsterName)})).click()`);
  let viewerReady = false;
  for (let i = 0; i < 200; i += 1) { if (await evaluate("document.querySelector('.fu-monster-sheet:not(.is-preview)') !== null")) { viewerReady = true; break; } await delay(100); }
  if (!viewerReady) throw new Error('FU Viewer did not open for Teste visual nativo 200%');
  await evaluate("Array.from(document.querySelectorAll('button')).find((button)=>button.textContent.trim()==='Editar')?.click()");
  let imageEditorReady = false;
  for (let i = 0; i < 200; i += 1) { if (await evaluate("document.querySelector('.fu-monster-form input[type=file]') !== null")) { imageEditorReady = true; break; } await delay(100); }
  if (!imageEditorReady) throw new Error('FU Editor image upload control did not open');
  const documentNode = await send('DOM.getDocument');
  const inputNode = await send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '.fu-monster-form input[type="file"]' });
  if (!inputNode.nodeId) throw new Error('Could not locate FU Editor image input');
  await send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [resolve(output, 'native-zoom-test-portrait.png')] });
  await delay(250);
  await evaluate("Array.from(document.querySelectorAll('.fu-monster-form button')).find((button)=>button.textContent.trim()==='Salvar ficha')?.click()");
  let imageSaved = false;
  for (let i = 0; i < 400; i += 1) { if (await evaluate("document.querySelector('.fu-monster-form') === null && document.querySelector('.fu-monster-sheet:not(.is-preview) .fu-sheet-image img') !== null")) { imageSaved = true; break; } await delay(100); }
  if (!imageSaved) throw new Error('UI save did not persist the local image on the Teste dev monster');
  const persistedRecord = await evaluate(`window.__TAURI_INTERNALS__.invoke('monster_get',{id:${JSON.stringify(monster.id)}})`);
  if (!persistedRecord.imageDataUrl || !persistedRecord.imageDataUrl.startsWith('data:image/')) throw new Error(`monster_get did not confirm persisted image data: ${JSON.stringify({hasImage:!!persistedRecord.imageDataUrl,image: persistedRecord.document.image ?? null})}`);
  const metrics = async (surface) => evaluate(`(()=>{const root=document.documentElement;const sheet=document.querySelector('.fu-monster-sheet:not(.is-preview)');const title=sheet?.querySelector('.fu-sheet-title-row');const image=sheet?.querySelector('.fu-sheet-image');const form=document.querySelector('.fu-monster-form');return {surface:${JSON.stringify(surface)},innerWidth,innerHeight,outerWidth,outerHeight,devicePixelRatio,visualViewportScale:visualViewport.scale,visualViewportWidth:visualViewport.width,documentScrollWidth:root.scrollWidth,documentScrollHeight:root.scrollHeight,bodyScrollWidth:document.body.scrollWidth,horizontalOverflow:root.scrollWidth>innerWidth,titleRight:title?.getBoundingClientRect().right??null,imageWidth:image?.getBoundingClientRect().width??null,formRight:form?.getBoundingClientRect().right??null,clippedKeyContent:[title,image,form].filter(Boolean).some(e=>e.getBoundingClientRect().right>innerWidth+1)}})()`);
  const viewerMetrics = await metrics('viewer');
  if (viewerMetrics.devicePixelRatio < 1.9 || viewerMetrics.innerWidth > 710 || viewerMetrics.horizontalOverflow || viewerMetrics.clippedKeyContent) throw new Error(`Viewer layout failed at native 200%: ${JSON.stringify(viewerMetrics)}`);
  const viewerShot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(output, '1366x768-native-zoom-200-viewer.png'), Buffer.from(viewerShot.data, 'base64'));

  await evaluate("document.querySelector('.fu-monster-sheet:not(.is-preview) .fu-sheet-image')?.click()");
  let lightboxReady = false;
  for (let i = 0; i < 100; i += 1) { if (await evaluate("document.querySelector('.image-viewer[role=dialog] img') !== null")) { lightboxReady = true; break; } await delay(100); }
  if (!lightboxReady) throw new Error('FU lightbox did not open at native 200%');
  const lightboxMetrics = await evaluate("(()=>{const dialog=document.querySelector('.image-viewer');const image=dialog?.querySelector('img');const rect=image?.getBoundingClientRect();return {innerWidth,innerHeight,devicePixelRatio,visualViewportScale:visualViewport.scale,documentScrollWidth:document.documentElement.scrollWidth,horizontalOverflow:document.documentElement.scrollWidth>innerWidth,dialog:{left:dialog?.getBoundingClientRect().left,right:dialog?.getBoundingClientRect().right,top:dialog?.getBoundingClientRect().top,bottom:dialog?.getBoundingClientRect().bottom,width:dialog?.getBoundingClientRect().width},image:{left:rect?.left,right:rect?.right,top:rect?.top,bottom:rect?.bottom,width:rect?.width,height:rect?.height,naturalWidth:image?.naturalWidth,naturalHeight:image?.naturalHeight},contained:!!rect&&rect.left>=-1&&rect.top>=-1&&rect.right<=innerWidth+1&&rect.bottom<=innerHeight+1};})()");
  if (!lightboxMetrics.contained || lightboxMetrics.horizontalOverflow || lightboxMetrics.image.naturalWidth < 1) throw new Error(`Native 200% lightbox clipping/overflow: ${JSON.stringify(lightboxMetrics)}`);
  const lightboxShot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(output, '1366x768-native-zoom-200-lightbox.png'), Buffer.from(lightboxShot.data, 'base64'));
  await evaluate("document.querySelector('.image-viewer .dialog-close')?.click()");

  await evaluate("Array.from(document.querySelectorAll('button')).find((button)=>button.textContent.trim()==='Editar')?.click()");
  let editorReady = false;
  for (let i = 0; i < 200; i += 1) { if (await evaluate("document.querySelector('.fu-monster-form') !== null")) { editorReady = true; break; } await delay(100); }
  if (!editorReady) throw new Error('FU Editor did not open from Viewer at native 200%');
  let editorStable = false;
  for (let i = 0; i < 200; i += 1) {
    if (await evaluate("(()=>{const form=document.querySelector('.fu-monster-form');const button=Array.from(form?.querySelectorAll('button')??[]).find((item)=>item.type==='submit');return !!form&&!!button&&!button.disabled&&button.textContent.trim()==='Salvar ficha'})()")) { editorStable = true; break; }
    await delay(100);
  }
  if (!editorStable) throw new Error(`FU Editor did not reach stable saving=false state: ${JSON.stringify(await evaluate("({form:!!document.querySelector('.fu-monster-form'),buttons:[...document.querySelectorAll('.fu-monster-form button')].map((button)=>({text:button.textContent.trim(),disabled:button.disabled}))})"))}`);
  await delay(300);
  const persistedBeforeEditorCapture = await evaluate(`window.__TAURI_INTERNALS__.invoke('monster_get',{id:${JSON.stringify(monster.id)}})`);
  if (!persistedBeforeEditorCapture.imageDataUrl || persistedBeforeEditorCapture.imageDataUrl !== persistedRecord.imageDataUrl) throw new Error('The Editor screenshot is blocked because monster_get does not return the saved image data consistently');
  const editorSaveStatus = await evaluate("(()=>{const button=Array.from(document.querySelectorAll('.fu-monster-form button')).find((item)=>item.type==='submit');return {text:button?.textContent.trim()??null,disabled:button?.disabled??true,formPresent:!!document.querySelector('.fu-monster-form')}})()");
  const editorMetrics = await metrics('editor');
  if (editorMetrics.devicePixelRatio < 1.9 || editorMetrics.innerWidth > 710 || editorMetrics.horizontalOverflow || editorMetrics.clippedKeyContent) throw new Error(`Editor layout failed at native 200%: ${JSON.stringify(editorMetrics)}`);
  const editorShot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(join(output, '1366x768-native-zoom-200-editor.png'), Buffer.from(editorShot.data, 'base64'));
  const report = {
    runtime: 'Tauri dev + Edge WebView2 in the real user profile',
    zoom: { method: 'Tauri WebView2 native ZoomFactor 2 via set_webview_zoom; temporary ACL overlay only', factor: 2, innerWidth: viewerMetrics.innerWidth, innerHeight: viewerMetrics.innerHeight, devicePixelRatio: viewerMetrics.devicePixelRatio, visualViewportScale: viewerMetrics.visualViewportScale, visualViewportWidth: viewerMetrics.visualViewportWidth },
    window: { configured: '1366x768', ...windowInfo.bounds },
    appDataDirectory: runtime.backupDirectory,
    library: { id: library.id, name: library.name, systemCode: library.systemCode, activeMonsterCount: library.activeMonsterCount, totalMonsterCount: library.totalMonsterCount },
    monster: { id: record.document.id, name: record.document.name, libraryId: record.document.libraryId, schemaVersion: record.document.schemaVersion },
    persistedImage: { confirmedBy: 'monster_get', dataUrlPresent: true, documentMetadata: persistedBeforeEditorCapture.document.image ?? null },
    viewer: viewerMetrics, editor: editorMetrics,
    editorSaveStatus,
    lightbox: lightboxMetrics,
  };
  writeFileSync(join(output, 'native-zoom-200-metrics.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  await evaluate("Array.from(document.querySelectorAll('.fu-monster-form button')).find((button)=>button.textContent.trim()==='Cancelar')?.click()");
} finally {
  if (zoomApplied) {
    try { await evaluate("window.__TAURI_INTERNALS__.invoke('plugin:webview|set_webview_zoom',{label:'main',value:1})"); }
    catch (error) { console.error(`Failed to restore native WebView2 zoom: ${error.message}`); }
  }
  client.close();
}
