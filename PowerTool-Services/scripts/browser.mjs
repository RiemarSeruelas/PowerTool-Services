import {chromium as playwright} from 'playwright';
import chromium from '@sparticuz/chromium';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
import {processes} from '../tests/fixtures/process-stack.mjs';
const out=path.resolve(process.argv[2]||'evidence/browser');await mkdir(out,{recursive:true,mode:0o700});
async function settledImages(page){await page.locator('img').evaluateAll(images=>Promise.all(images.map(image=>image.decode())));await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));}
let stack,browser,diagnosticPage;const report={status:'running',syntheticOnly:true,productionChanged:false,cases:[],browserErrors:[],dialogs:[]};
try{
 stack=await processes({items:120,requests:60,out});
 // Existing approved fixture records need an actual QR image, as real approved rows have.
 const qrSvg=await QRCode.toString('POWERTOOL:TEST-QR-119',{type:'svg',margin:1});
 const photo=new PNG({width:160,height:90});photo.data.fill(255);for(let y=20;y<70;y++)for(let x=35;x<125;x++){const i=(160*y+x)*4;photo.data[i]=56;photo.data[i+1]=112;photo.data[i+2]=164;}
 const fixturePhoto='data:image/png;base64,'+PNG.sync.write(photo).toString('base64');
 await stack.company.pool.query("UPDATE power_tool.power_tool_items SET record=record||$1::jsonb WHERE id='items-000119'",[JSON.stringify({qrImageDataUrl:'data:image/svg+xml;base64,'+Buffer.from(qrSvg).toString('base64'),toolImage:fixturePhoto,toolImages:[fixturePhoto]})]);
 browser=await playwright.launch({executablePath:await chromium.executablePath(),args:chromium.args,headless:true});
 for(const width of [375,1366])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:900},acceptDownloads:true,reducedMotion:'reduce'});const page=await context.newPage();diagnosticPage=page;
  let rejectPage=width===1366&&theme==='light';
  if(rejectPage)await context.route('**/power-tool/api/v5/page?**',r=>rejectPage?r.fulfill({status:503,contentType:'application/json',body:'{"error":"Synthetic temporary read outage","code":"DATABASE_UNAVAILABLE"}'}):r.continue());
  page.on('pageerror',e=>report.browserErrors.push(e.message));page.on('dialog',async d=>{report.dialogs.push(d.message());await d.dismiss();});await page.addInitScript(theme=>localStorage.setItem('qr-theme',theme),theme);
  await page.goto(stack.base+'/power-tool/');await page.getByRole('button',{name:'Register Tool',exact:false}).waitFor();await page.locator('.loading-strip').waitFor({state:'hidden'});await page.getByRole('status',{name:'Pending save operations'}).waitFor({state:'hidden'});await page.screenshot({path:path.join(out,width+'-'+theme+'-home.png'),fullPage:true});
  const loginButton=width<600?page.locator('button.mobile-reviewer-toggle'):page.locator('button.desktop-reviewer-toggle');await loginButton.click();
  await page.getByPlaceholder('Enter username').fill('test-reviewer');await page.getByPlaceholder('Enter password').fill('synthetic-reviewer-password-5');await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const panel=page.getByRole('region',{name:'Requests records'});
  if(rejectPage){await panel.getByRole('button',{name:'Retry',exact:true}).waitFor();rejectPage=false;await panel.getByRole('button',{name:'Retry',exact:true}).click();await panel.locator('.record-button').first().waitFor();}
  await panel.getByRole('button',{name:'Next',exact:true}).waitFor();await page.locator('.loading-strip').waitFor({state:'hidden'});
  await page.getByRole('button',{name:/Approved/}).first().click();const approved=page.getByRole('region',{name:'Approved records'});await approved.locator('.asset-list .record-button').first().waitFor();
  assert.ok(await approved.locator('.asset-list .record-button').count()<=25);
  if(await approved.getByRole('button',{name:'Next',exact:true}).isEnabled()){await approved.getByRole('button',{name:'Next',exact:true}).click();await page.waitForTimeout(400);}
  await approved.getByRole('textbox',{name:'Search Name or QR'}).fill('Synthetic tool 119');await page.waitForTimeout(800);await approved.getByRole('button',{name:/Synthetic tool 119/}).waitFor();
  await settledImages(page);await page.screenshot({path:path.join(out,width+'-'+theme+'-filtered.png'),fullPage:true});
  await approved.getByRole('button',{name:/Synthetic tool 119/}).click();await page.getByRole('button',{name:'Download QR',exact:false}).waitFor();
  const download=page.waitForEvent('download',{timeout:10000}).then(x=>x,()=>null);await page.getByRole('button',{name:'Download QR',exact:false}).click();const qr=await download;assert.ok(qr,'QR download did not complete: '+JSON.stringify(report.dialogs));assert.ok(qr.suggestedFilename().endsWith('.jpg'));
  await settledImages(page);const imagePixel=await page.locator('.tool-photo').evaluate(image=>{const c=document.createElement('canvas');c.width=image.naturalWidth;c.height=image.naturalHeight;const x=c.getContext('2d');x.drawImage(image,0,0);return Array.from(x.getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data);});assert.deepEqual(imagePixel,[56,112,164,255],'The displayed image source must preserve its synthetic blue pixels');await page.waitForTimeout(300);const jpeg=await readFile(await qr.path());assert.ok(jpeg.length>1000&&jpeg[0]===255&&jpeg[1]===216,'QR download must contain JPEG bytes');const qrPaint=await page.evaluate(async data=>{const image=new Image();image.src=data;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const context=canvas.getContext('2d');context.drawImage(image,0,0);const pixels=context.getImageData(0,0,canvas.width,canvas.height).data;let dark=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]<160&&pixels[i+1]<160&&pixels[i+2]<160)dark++;return {width:canvas.width,height:canvas.height,dark,pixels:Array.from(pixels)};},'data:image/jpeg;base64,'+jpeg.toString('base64'));assert.ok(qrPaint.width===236&&qrPaint.height===236&&qrPaint.dark>1000,'QR JPEG must preserve the original 2cm/300dpi dimensions and contain a rendered pattern');assert.equal(jsQR(new Uint8ClampedArray(qrPaint.pixels),qrPaint.width,qrPaint.height)?.data,stack.base+'/power-tool/item/TEST-QR-119','Downloaded JPEG must scan to the same canonical tool link');await page.screenshot({path:path.join(out,width+'-'+theme+'-detail.png'),fullPage:true});
  assert.ok(await page.locator('img[alt*="image 1"]').evaluate(img=>img.complete&&img.naturalWidth>0),'Synthetic tool photo should render');
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);assert.equal(overflow,false,'Page-level horizontal overflow');
  report.cases.push({width,theme,status:'passed',checks:['public home','reviewer login','bounded list','global search beyond first page','record detail','photo rendering','QR JPG download and decoded identity','no horizontal overflow',...(width===1366&&theme==='light'?['first-page error and Retry recovery']:[])]});await context.close();
 }
 assert.equal(report.browserErrors.length,0);report.status='passed';
}catch(error){report.status='failed';report.error={message:error.message,stack:error.stack};if(diagnosticPage){report.pageText=await diagnosticPage.locator('body').innerText().catch(()=>null);await diagnosticPage.screenshot({path:path.join(out,'failure.png'),fullPage:true}).catch(()=>{});}process.exitCode=1;}
finally{await browser?.close();await stack?.close();await writeFile(path.join(out,'browser-result.json'),JSON.stringify(report,null,2));process.stdout.write('Browser report: '+out+'/browser-result.json\n');}
