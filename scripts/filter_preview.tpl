<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>流放之路 2 · 掉落过滤方案</title>
<style>
@font-face{font-family:Pearl;src:url(data:font/woff;base64,~FONT~)}
*{box-sizing:border-box}body{margin:0;background:#121518;color:#eee9dc;font:16px/1.7 "Microsoft YaHei UI",sans-serif;--gold:#ebcc8b;--line:#41413d;--dim:#b0b2b4}
main{width:min(1140px,96%);margin:22px auto 64px}header,nav,.row,.bar,.caption,.warehouse{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1,h2,p{margin:0}h1,h2{font-family:Pearl,sans-serif;font-weight:normal}h1{font-size:32px}h2{font-size:25px;color:var(--gold);margin:30px 0 12px}small,.caption,footer{font-size:14px;color:var(--dim)}.mark{color:var(--gold);margin-right:10px}nav{gap:0;display:grid;grid-template-columns:repeat(5,1fr);margin-top:14px;border-top:1px solid #544834}
button{font:inherit;cursor:pointer;color:inherit;background:none;border:0;padding:0}nav button{padding:12px 0;background:#1c2023;color:#bbbdbd;border-bottom:2px solid #464647}nav b{font:18px georgia;color:#cdb384;margin-right:9px}nav button[aria-pressed=true]{color:#ffe5ae;background:linear-gradient(#2d2820,#44382a);border-color:#e8be75}button:hover{color:white}button:focus-visible,a:focus-visible{outline:3px solid #69dfea;outline-offset:2px}
.stage{position:relative;overflow:hidden;isolation:isolate;background:#25262a;display:grid;align-content:center;min-height:450px;padding:54px 4% 50px}
canvas,.rays{position:absolute;inset:0;width:100%;height:100%;z-index:-2}.rays{z-index:-1}.ray{position:absolute;width:5px;background:linear-gradient(0deg,white,rgba(255,244,220,.82) 28%,transparent);box-shadow:0 0 6px 2px currentColor,0 0 14px 5px currentColor,0 0 40px 6px currentColor;opacity:.84}
.ray:after{content:'';width:130px;height:42px;background:radial-gradient(closest-side,currentColor,transparent);position:absolute;bottom:-20px;left:-62px}
.bar{position:absolute;top:14px;left:18px;right:18px;font-size:14px;color:#f9e5ba;text-shadow:0 1px 3px #000}.bar button{border:1px solid #94815b;background:#111416;padding:3px 11px}
.row{justify-content:center;gap:3px;margin:1px 0;position:relative}.row:empty{display:none}.row:nth-child(2n){left:-4%}.row:nth-child(3n){left:4%}
.loot{font:var(--size,26px)/1.24 Pearl,sans-serif;color:var(--ink,#100e0a);border:2px solid var(--rim,#100f0d);background:var(--fill);white-space:nowrap;padding:1px 6px 2px;box-shadow:0 1px 3px #050302;cursor:help;font-variant-numeric:tabular-nums}
.loot:hover,.loot:focus-visible{outline:1px solid white;outline-offset:1px;color:var(--ink,#100e0a)}
em{font-style:normal;color:#~PRICE~}#hint{min-height:50px;background:#202427;color:#ded8c9;padding:10px 16px;border-bottom:1px solid var(--line)}strong{font-weight:600;color:#f4dbab}
.caption{margin:9px 0}.warehouse{background:#101114;border-block:1px solid var(--line);padding:14px 18px;justify-content:flex-start;gap:8px 32px}
.warehouse span{font:22px Pearl;color:#eee8d2}.warehouse small{margin-left:auto}.columns{display:grid;grid-template-columns:1fr 1fr;gap:0 42px}
.key{display:grid;grid-template-columns:118px 1fr;gap:16px;align-items:center;border-bottom:1px solid #34373a;padding:9px 0;font-size:15px}.swatch{font:18px/1.65 Pearl;text-align:center;border:2px solid var(--rim,#100f0d);background:var(--fill);color:var(--ink,#100e0a)}
.key small{display:block;font:13px/1.6 Consolas,monospace;color:#a1aaae}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;min-width:760px;font-size:15px}th,td{text-align:left;padding:10px;border-bottom:1px solid #3e4143}th{color:var(--gold);background:#222527}tr.on{background:#373125;color:#ffe8be}ol{padding-left:24px}li{margin-bottom:9px}p,li,td{color:#d3d5d5}footer{margin-top:30px;padding:16px 0;border-top:1px solid var(--line)}a{color:#9ed3ef;text-underline-offset:3px}details{margin:12px 0;color:#c1c5c7}summary{cursor:pointer;color:#e4c68a}#out{padding-top:8px;font-size:15px}
@media(max-width:800px){.columns{grid-template-columns:1fr}.loot{font-size:calc(var(--size) * .78)}.stage{padding-inline:12px}.row:nth-child(n){left:0}nav button{font-size:14px}nav b{display:block;margin:0}.warehouse small{margin:0}.stage{min-height:390px}}
@media(max-width:500px){main{width:96%;margin-top:9px}header{gap:1px}h1{font-size:26px}nav button{font-size:13px;padding:7px 0}.loot{font-size:calc(var(--size)*.65);padding:2px 4px}.bar{left:8px;right:8px;font-size:13px}#hint,.caption{font-size:14px}.stage{padding:58px 4px 24px}.warehouse{padding:12px}.warehouse span{font-size:18px}}
.bar2{display:flex;align-items:center;gap:14px;flex-wrap:wrap;font-size:15px;color:#f4dbab;padding:8px 0}input{accent-color:#e6bf77;width:clamp(124px,22vw,235px)}output{color:#d9dbdf;font-variant-numeric:tabular-nums}
</style>
<main><header><h1><span class="mark">❖</span>流放之路 2 · 掉落过滤</h1><small>实色版　/　内置行情模拟</small></header>
<nav aria-label="过滤严格度"></nav>
<div id="demo"><div class="stage"><canvas width="1500" height="690"></canvas><div class="rays"></div>
<div class="bar"><span id="count"></span><button id="light" aria-pressed="false">切换至亮地面</button></div><div id="pile"></div></div>
<div id="hint" role="status"></div></div>
<div class="caption"><span>点选标签查看保留理由。方括号内是单价，堆叠数量另算。</span><span>内置行情　~STAMP~</span></div>
<details><summary id="removed"></summary><div id="out"></div></details>
<div class="warehouse"><strong>仓库深底模拟</strong><span>磨刀石 [<em>1.65E</em>]</span><span>剥离石 [<em>10.28C</em>]</span><span>光明预兆 [<em>11.64D</em>]</span><small>价格统一莓红色 #~PRICE~</small></div>
<footer>所有标签使用不透明背景。金币一律为深底金字、暗金边框、36 号字。价格数字按单件显示，任务物品不标价。实际渲染以游戏为准。</footer></main>
<script>
const $=s=>document.querySelector(s)
const tiers=~DATA~
function show(i){
 const data=tiers[i], off=[], pile=$('#pile')
 document.querySelectorAll('nav button').forEach((b,j)=>b.setAttribute('aria-pressed',j===i))
 pile.replaceChildren()
 for(const row of data.rows){
  const line=document.createElement('div')
  line.className='row'
  for(const drop of row){
   if(!drop.css){off.push(drop.name+'　'+drop.reason);continue}
   const b=document.createElement('button')
   b.className='loot'
   b.style.cssText=drop.css
   b.textContent=drop.name
   if(drop.price){
    const price=document.createElement('em')
    price.textContent=drop.price
    b.append(' [',price,']')
   }
   if(drop.beam)b.dataset.beam=drop.beam
   b.onclick=b.onfocus=()=>$('#hint').textContent=drop.name+'　'+drop.reason
   line.append(b)
  }
  pile.append(line)
 }
 const total=data.rows.flat().length
 $('#count').textContent=data.title+'　显示 '+(total-off.length)+' / '+total+' 件'
 $('#hint').textContent=data.desc
 $('#removed').textContent=off.length?'查看隐藏的 '+off.length+' 件及原因':'样本全部显示'
 $('#out').replaceChildren(...off.map(s=>Object.assign(document.createElement('div'),{textContent:s})))
 $('details').open=false
 beams()
}
tiers.forEach((t,i)=>{
 const b=document.createElement('button')
 b.textContent=(i+1)+' '+t.title
 b.onclick=()=>show(i)
 $('nav').append(b)
})
function beams(){
 const box=$('.stage').getBoundingClientRect()
 $('.rays').replaceChildren()
 document.querySelectorAll('[data-beam]').forEach(btn=>{
  const r=btn.getBoundingClientRect(),node=document.createElement('i'),red=btn.dataset.beam==='red'
  node.className='ray'
  node.style.cssText='color:'+(red?'#ff3522':'#ffa13c')+';left:'+(r.left-box.left+r.width*.54)+'px;top:'+(red?-10:r.top-box.top-90)+'px;height:'+(red?r.bottom-box.top+15:92+r.height)+'px'
  $('.rays').append(node)
 })
}
let light=false
$('#light').onclick=()=>{light=!light;$('canvas').style.filter=light?'brightness(2.1) saturate(.65)':'none';$('#light').textContent=light?'切换至暗地面':'切换至亮地面';$('#light').setAttribute('aria-pressed',light)}
new ResizeObserver(beams).observe($('.stage'))
show(2);document.fonts.ready.then(beams)
function floor(){
 const c=$('canvas'),w=c.width,h=c.height,g=c.getContext('2d')
 let seed=71731
 function r(){seed=seed*16807%2147483647;return seed/2147483647}
 const field=Float32Array.from({length:512*512},r)
 function noise(x,y){
  let u=Math.floor(x),v=Math.floor(y),s=x-u,t=y-v
  let a=((u&511)+(v&511)*512),b=(((u+1)&511)+(v&511)*512)
  return ((1-s)*field[a]+s*field[b])*(1-t)+((1-s)*field[(a+512)&262143]+s*field[(b+512)&262143])*t
 }
 const image=g.createImageData(w,h),p=image.data
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i+=4){
   let X=x-720,Y=(y-335)*1.45,u=.84*X-.54*Y,v=.54*X+.84*Y
   let a=noise(x*.022,y*.03),b=noise(x*.105,y*.129),d=noise(x*.32,y*.45),e=noise(x*.006,y*.009)
   let m=(a-.5)*11+(b-.5)*6+(d-.5)*3
   let U=u+m,V=v+m,rad=Math.hypot(X,Y)+m*.2,ang=Math.atan2(Y,X)
   let inlay=rad>420&&rad<478
   let xx=inlay?(ang+Math.PI)*24/Math.PI:U/168,yy=inlay?(rad-420)/58:V/116
   let dx=(xx-Math.floor(xx)-.5)*(inlay?56:168),dy=(yy-Math.floor(yy)-.5)*(inlay?58:116)
   let margin=Math.min((inlay?28:84)-Math.abs(dx),(inlay?29:58)-Math.abs(dy))
   let shade=field[((Math.floor(xx)+45)*64+(Math.floor(yy)+50))&262143]
   let base=18+e*33+shade*19+(a-.5)*16+(b-.5)*13+(d-.5)*14+(r()-.5)*16
   if(margin<2.1)base*=.29
   else if(margin<5)base+=dy<0&&Math.abs(dx)<73||dx<0&&Math.abs(dy)<50?21:-15
   if(Math.abs(noise(u/96,v/82)*.7+a*.19+b*.08+d*.03-.5)<.005)base*=.48
   let trim=inlay?6:0
   if(inlay&&([425,430,467,473].some(t=>Math.abs(rad-t)<1.6)||Math.abs(Math.abs(dx)+Math.abs(dy)*.76-14)<1.6))trim+=30*(.2+d)
   const fire=Math.max(0,1-Math.hypot(x-1360,y-92)/395)**2+Math.max(0,1-Math.hypot(x-50,y-600)/308)**2
   const vig=.98-.3*(X*X/640000+Y*Y/400000)
   p[i]=base*vig+trim*1.5+fire*128;p[i+1]=(base+1)*vig+trim+fire*43;p[i+2]=(base+7)*vig+trim*.35+fire*6;p[i+3]=255
 }
 g.putImageData(image,0,0)
 for(let i=0;i<410;i++){
  const right=r()<.5,x=(right?1350:50)+(r()-.5)*460,y=(right?90:590)+(r()-.5)*375
  g.fillStyle='rgba(255,'+(105+r()*112)+',85,'+(r()*.75)+')'
  g.fillRect(x,y,.35+r()*2,r()*3)
 }
}
floor()
</script></html>