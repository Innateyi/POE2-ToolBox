/* Run after check_bd_exe.ps1 -FramesPath <json>. Uses the existing extension Playwright and local Edge. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const deps=path.resolve(__dirname,'../../extension/node_modules/.pnpm');
const {chromium}=require(path.join(deps,fs.readdirSync(deps).find(x=>x.startsWith('playwright-core@')),'node_modules/playwright-core'));
const frames=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const listings=Array.from({length:10},(_,i)=>({
  account:'Trader'+Math.max(3,i+1),id:'test'+i,suspect_low_seller:i<3,amount:10+i,currency:'exalted',price_exalted:10+i,
  instant:i%2===0,whisper:'@Trader test',online:true,indexed:new Date().toISOString(),
  item:{ilvl:82,quality:20,type_cn:'急迅便鞋',mods:[{kind:'explicit',cn:'移动速度提高 26%'}]}
}));
const summary={p25:12.25,median:14.5,p75:16.75,modes:[],display_count:10,priced_count:10,suspect_count:3};
const live={search_id:'abc',league:'Test',has_more:true,fetched_ids:20,total:100,listings,summary};
async function test(browser,scale){
  const page=await browser.newPage({viewport:{width:scale===1.5?836:996,height:674},deviceScaleFactor:scale});
  page.setDefaultTimeout(3000);
  const errors=[];
  page.on('pageerror',err=>{errors.push(err.message);console.error(err)});
  await page.route('https://**/*',route=>route.abort());
  await page.addInitScript(()=>{
    window.sent=[];
    window.chrome.webview={addEventListener:(_,fn)=>window.receive=data=>fn({data}),postMessage:m=>window.sent.push(m)};
  });
  await page.goto(pathToFileURL(path.resolve(__dirname,'../web/overlay.html')).href);
  const send=msg=>page.evaluate(m=>window.receive(m),msg);
  const render=(p,n)=>send({type:'overlay_render',mode:'price_check',payload:{...p,request_seq:n},pinned:false});
  const sample={...frames[4],trade:{...frames[4].trade,...live}};
  const actions=k=>page.evaluate(name=>window.sent.filter(x=>x.action===name),k);
  for(const p of frames){
    const exchange=!!p.trade.exchange_quote;
    await render(exchange?p:{...p,trade:{...live,...p.trade}},p.request_seq);
    if(exchange) {
      const text=await page.innerText('.quote');
      for(const unit of [' D',' C',' E','7 日'])assert(text.includes(unit),text);
      continue;
    }
    await page.evaluate(()=>document.fonts.ready);
    const rows=await page.evaluate(()=>{
      const bottom=document.querySelector('.pager').getBoundingClientRect().top;
      return Array.from(document.querySelectorAll('.lrow')).filter(r=>r.getBoundingClientRect().bottom<=Math.min(bottom,innerHeight)).length;
    });
    assert(rows>=5,'Visible rows '+rows+' for '+p.request_seq);
  }
  await render(sample,15);
  await page.screenshot({path:path.join(path.dirname(process.argv[2]),'poeOverlay'+scale+'.png'),scale:'css'});
  await page.click('#suspects');
  assert.equal((await actions('filter_sellers'))[0].hide_suspects,true);
  await send({type:'seller_view',request_seq:15,search_id:'abc',listings:listings.slice(3),summary:{...summary,median:16},hide_suspects:true});
  assert.equal(await page.locator('.suspect').count(),0);
  assert.match(await page.innerText('.quartiles'),/16 E/);
  await page.click('#btnOpenTrade');
  await page.click('#live');
  assert.deepEqual((await actions('open_trade')).map(x=>[x.live,x.reuse_search_id]),[[false,'abc'],[true,'abc']]);
  await page.locator('[data-lp]').first().click();
  assert(await page.locator('.diff:visible').count()>0);
  await page.locator('[data-wh]').first().click();
  assert.equal((await actions('copy_whisper')).length,1);
  await page.clock.install();
  await page.click('[data-page=next]');
  await page.clock.fastForward(16000);
  assert(await page.isDisabled('[data-page=next]'));
  const req=await actions('fetch_more');
  assert.equal(req.length,1);assert.equal(req[0].cursor,20);
  const more={type:'trade_listings_more',...req[0],ok:true,next_offset:30,done:true,display_listings:listings.slice(3),summary:{...summary,median:42}};
  await send({...more,cursor:10});
  assert(await page.isDisabled('[data-page=next]'));
  await send(more);
  assert.equal(await page.locator('.lrow').count(),7);
  assert.match(await page.innerText('.quartiles'),/42 E/);
  await page.click('[data-key=true]');
  const q=(await actions('requery_trade')).at(-1);
  assert(q.opts.include_runes && q.mod_overrides===undefined);
  await render({...sample,trade:{...sample.trade,next_relax_level:3}},16);
  await page.click('#continueRelax');
  assert.equal((await actions('continue_relax'))[0].request_seq,16);
  await render({...sample,trade:{source:'exchange_unavailable'}},17);
  assert.match(await page.innerText('.quote'),/暂无/);
  await page.click('#btnRecent');
  assert.equal(await page.locator('[data-pick]').count(),15);
  await page.click('[data-pick="1"]');
  assert.match(await page.innerText('.rarity-banner'),/历史快照/);
  await render(frames[10],18);
  await page.click('[data-quick="80"]');
  await page.clock.fastForward(300);
  assert.equal(Number((await actions('requery_trade')).at(-1).mod_overrides.find(x=>x.id==='explicit.stat_1060572482').min),-31.25);
  await render(sample,19);
  await page.locator('[data-min="1"]').dispatchEvent('wheel',{deltaY:-100,shiftKey:true});
  assert.equal(await page.inputValue('[data-min="1"]'),'35');
  assert.equal((await actions('overlay_pin')).at(-1).pinned,true);
  const ws={...sample,item:{...sample.item,waystone_tier:15}};
  await render(ws,20);
  await page.locator('[data-radar]').last().click();
  await render(ws,21);
  assert.equal(await page.locator('.danger-row').count(),1);
  await render({...sample,skeleton:true,trade:{}},22);
  await send({type:'trade_result_update',request_seq:21,trade:live});
  assert.equal(await page.locator('.lrow').count(),0);
  await send({type:'trade_result_update',request_seq:22,trade:live});
  assert.equal(await page.locator('.lrow').count(),10);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Edge '+scale+' PASS');
}
(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {for(const scale of [1.25,1.5])await test(browser,scale);}
  finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1});
