import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const port = 9338;
const output = 'docs/validation/fu-visual-homologation';
const profile = mkdtempSync(join(process.env.TEMP ?? 'C:/Windows/Temp', 'bmd-fu-visual-'));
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

const fixtureResponse = await fetch(`${origin}systems/fabula_ultima/fixtures/valid-monster.json`);
const fixture = await fixtureResponse.json();
const libraryId = fixture.libraryId;
fixture.name = 'Guardião de Latão';
fixture.description = 'Sentinela de bronze criada para proteger os salões subterrâneos. Esta frase longa serve para verificar a quebra responsiva do resumo.';
fixture.traits = [{ name: 'Corpo mecânico', text: 'Texto livre preservado sem interpretação mecânica.' }, { name: 'Implacável', text: 'Mantém a posição mesmo sob pressão.' }];
fixture.spells = [{ name: 'Pulso de bronze', cost: { kind: 'fixed', value: 5 }, text: 'Uma onda curta de energia atinge os adversários próximos.' }];
fixture.notes = 'Fixture visual para homologação. O texto deve permanecer integral e legível em todas as larguras.';
const portrait = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="440" viewBox="0 0 320 440"><defs><linearGradient id="b" x2="0" y2="1"><stop stop-color="#b7dce7"/><stop offset="1" stop-color="#d9e5c2"/></linearGradient></defs><rect width="320" height="440" fill="url(#b)"/><circle cx="160" cy="104" r="65" fill="#d6b46e"/><path d="M62 420Q72 230 160 210Q248 230 258 420" fill="#43574e"/><path d="M98 116L62 32 132 79M222 116l36-84-70 47" fill="#736149"/><circle cx="137" cy="113" r="8" fill="#273b35"/><circle cx="183" cy="113" r="8" fill="#273b35"/><path d="M137 158q23 17 46 0" fill="none" stroke="#273b35" stroke-width="7"/></svg>');
const seed = `(() => { const library={id:${JSON.stringify(libraryId)},systemCode:'fabula_ultima',systemName:'Fábula Última',name:'Homologação visual FU',imageDataUrl:null,cropX:50,cropY:50,activeMonsterCount:2,totalMonsterCount:2,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),deletedAt:null,purgeAfter:null,rowVersion:1}; const document=${JSON.stringify(fixture)}; document.image={path:'images/portrait.webp',mediaType:'image/webp',width:320,height:440,sha256:'${'a'.repeat(64)}'}; document.spells=[]; document.sourceMetadata={sourceFormat:'fultimator-json',adapterVersion:1,unmapped:[{path:'/spells',rawJson:JSON.stringify([{name:'Pulso de bronze',source:'Fultimator',description:'Efeito externo preservado sem interpretação mecânica.'}])}]}; const noImage={...structuredClone(document),id:'b0b67c26-65fc-43a7-93cb-e6121d00d3b1',name:'Guardião sem imagem',image:null,description:'Descrição longa para homologar quebra de texto sem retrato. '.repeat(14),sourceMetadata:null}; localStorage.setItem('bmd.stage2.libraries',JSON.stringify([library])); localStorage.setItem('bmd.stage3.monsters',JSON.stringify([{document,imageDataUrl:${JSON.stringify(portrait)},previousStatus:null},{document:noImage,imageDataUrl:null,previousStatus:null}])); localStorage.setItem('bmd.preferences.favorites','[]'); })();`;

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
  await evaluate("document.querySelector('.library-card').click()");
  for (let i = 0; i < 100; i += 1) { if (await evaluate("document.querySelector('.monster-list-row') !== null")) break; await delay(100); }
  await evaluate("document.querySelector('.monster-summary-open').click()");
  for (let i = 0; i < 100; i += 1) { if (await evaluate("document.querySelector('.fu-monster-sheet') !== null")) break; await delay(100); }

  const viewports = [[1366,768],[1920,1080],[1024,768],[768,1024],[390,844]];
  const results = [];
  for (const [width,height] of viewports) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await delay(200);
    const metrics = await evaluate("({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,bodyScrollWidth:document.body.scrollWidth,title:document.querySelector('.fu-sheet-title-row')?.innerText,statColumns:getComputedStyle(document.querySelector('.fu-primary-stat-ribbon')).gridTemplateColumns.split(' ').length,overflow:document.documentElement.scrollWidth>innerWidth})");
    const shot = await send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
    const filename = `${width}x${height}-viewer.png`;
    writeFileSync(join(output, filename), Buffer.from(shot.data, 'base64'));
    results.push({ viewport:`${width}x${height}`, filename, ...metrics });
  }

  // Browser zoom at 200% is emulated by rendering a 683x384 CSS viewport at DPR 2 for a 1366x768 physical capture.
  await send('Emulation.setDeviceMetricsOverride', { width:683, height:384, deviceScaleFactor:2, mobile:false });
  await delay(300);
  const zoomMetrics = await evaluate("({innerWidth,innerHeight,dpr:devicePixelRatio,scrollWidth:document.documentElement.scrollWidth,bodyScrollWidth:document.body.scrollWidth,statColumns:getComputedStyle(document.querySelector('.fu-primary-stat-ribbon')).gridTemplateColumns.split(' ').length,overflow:document.documentElement.scrollWidth>innerWidth})");
  const zoomShot = await send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
  writeFileSync(join(output,'1366x768-zoom-200-viewer.png'), Buffer.from(zoomShot.data,'base64'));
  results.push({ viewport:'1366x768 physical, 200% equivalent CSS viewport', filename:'1366x768-zoom-200-viewer.png', ...zoomMetrics });

  await send('Emulation.setDeviceMetricsOverride',{width:1366,height:768,deviceScaleFactor:1,mobile:false});
  await delay(200);
  const importedNotice=await evaluate("document.querySelector('.fu-review-notice')?.innerText ?? null");
  if (!importedNotice) throw new Error('Expected Fultimator imported-spell review notice is missing');
  await evaluate("document.querySelector('.fu-review-notice').scrollIntoView({block:'center'})");
  await delay(150);
  const importShot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  writeFileSync(join(output,'1366x768-imported-spell-review-notice.png'),Buffer.from(importShot.data,'base64'));
  results.push({viewport:'1366x768',filename:'1366x768-imported-spell-review-notice.png',reviewNotice:importedNotice,...(await evaluate("({scrollY,scrollWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth})"))});
  await evaluate("document.querySelector('.monster-sheet-overlay').scrollTop=0");
  await delay(150);
  await evaluate("document.querySelector('.fu-sheet-image').click()");
  for(let i=0;i<50;i+=1){if(await evaluate("document.querySelector('.image-viewer-backdrop')!==null")) break; await delay(100);}
  const desktopLightbox=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  writeFileSync(join(output,'1366x768-lightbox-open.png'),Buffer.from(desktopLightbox.data,'base64'));
  results.push({viewport:'1366x768',filename:'1366x768-lightbox-open.png',lightboxOpen:await evaluate("document.querySelector('.image-viewer-backdrop')!==null"),...(await evaluate("({scrollWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth})"))});
  await evaluate("document.querySelector('.image-viewer-backdrop .dialog-close').click()");
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await delay(200);
  await evaluate("document.querySelector('.fu-sheet-image').click()");
  const mobileLightbox=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  writeFileSync(join(output,'390x844-lightbox-open.png'),Buffer.from(mobileLightbox.data,'base64'));
  results.push({viewport:'390x844',filename:'390x844-lightbox-open.png',lightboxOpen:await evaluate("document.querySelector('.image-viewer-backdrop')!==null"),...(await evaluate("({scrollWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth})"))});
  await evaluate("document.querySelector('.image-viewer-backdrop .dialog-close').click()");

  await evaluate("document.querySelector('.monster-sheet-header .back-link').click()");
  for (let i=0;i<100;i+=1) { if (await evaluate("document.querySelectorAll('.monster-summary-open').length >= 2")) break; await delay(100); }
  await evaluate("document.querySelectorAll('.monster-summary-open')[1].click()");
  for (let i=0;i<100;i+=1) { if (await evaluate("document.querySelector('.fu-monster-sheet h2')?.textContent.includes('sem imagem')")) break; await delay(100); }
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await delay(200);
  const noImageShot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  writeFileSync(join(output,'390x844-viewer-no-image-long-description.png'),Buffer.from(noImageShot.data,'base64'));
  results.push({viewport:'390x844',filename:'390x844-viewer-no-image-long-description.png',...(await evaluate("({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth})"))});
  await evaluate("document.querySelector('.monster-sheet-header .back-link').click()");
  await delay(200);
  await evaluate("document.querySelector('.monster-summary-open').click()");
  await delay(200);

  await evaluate("document.querySelector('.monster-sheet-header .secondary-button').click()");
  for (let i=0;i<100;i+=1) { if (await evaluate("document.querySelector('.fu-monster-form')!==null")) break; await delay(100); }
  for (const [width,height] of viewports) {
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await delay(200);
    const metrics=await evaluate("(() => { const layout=document.querySelector('.fu-editor-layout')||document.querySelector('.fu-monster-form'); const field=document.querySelector('.fu-image-upload-field'); const input=field?.querySelector('input[type=file]'); return {width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,bodyScrollWidth:document.body.scrollWidth,formColumns:getComputedStyle(layout).gridTemplateColumns,uploadFieldGridColumn:field?getComputedStyle(field).gridColumn:null,uploadFieldWidth:field?.getBoundingClientRect().width??null,uploadInputWidth:input?.getBoundingClientRect().width??null,overflow:document.documentElement.scrollWidth>innerWidth}; })()");
    const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    const filename=`${width}x${height}-editor.png`;
    writeFileSync(join(output,filename),Buffer.from(shot.data,'base64'));
    results.push({viewport:`${width}x${height}`,filename,...metrics});
  }
  await send('Emulation.setDeviceMetricsOverride',{width:683,height:384,deviceScaleFactor:2,mobile:false});
  await delay(300);
  const editorZoom=await evaluate("({innerWidth,innerHeight,dpr:devicePixelRatio,scrollWidth:document.documentElement.scrollWidth,bodyScrollWidth:document.body.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth})");
  const editorZoomShot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  writeFileSync(join(output,'1366x768-zoom-200-editor.png'),Buffer.from(editorZoomShot.data,'base64'));
  results.push({viewport:'1366x768 physical, 200% equivalent CSS viewport',filename:'1366x768-zoom-200-editor.png',...editorZoom});
  writeFileSync(join(output,'metrics.json'),JSON.stringify(results,null,2));
  client.close();
} finally {
  browser.kill();
}
