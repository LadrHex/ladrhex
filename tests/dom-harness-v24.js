// DOM/JS only (jsdom); no Chromium/browser, no real network or real wallet.
const fs=require('fs'),path=require('path');const {JSDOM,VirtualConsole}=require('jsdom');
function harness(net='pls',fetcher,file=process.env.DOMAPP||process.env.APP||path.join(__dirname,'..','dist','index.html')){
 const html=fs.readFileSync(file,'utf8');
 const errors=[], vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));vc.on('error',e=>errors.push(String(e)));
 const dom=new JSDOM(html,{url:'https://preview.ladrhex.pages.dev/',runScripts:'outside-only',pretendToBeVisual:true,virtualConsole:vc});const w=dom.window;
 const req=[];w.fetch=async(url,opts={})=>{req.push([String(url),opts]);if(fetcher)return fetcher(String(url),opts,w);return {ok:true,status:200,text:async()=>'{"build":"'+JSON.parse(fs.readFileSync(require('path').dirname(file)+'/version.json')).build+'"}',json:async()=>({})};};
 w.matchMedia=()=>({matches:true,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};
 const grad={addColorStop(){}}; const ctx=new Proxy({createLinearGradient:()=>grad},{get:(t,k)=>t[k]||(()=>{})});w.HTMLCanvasElement.prototype.getContext=()=>ctx;
 w.alert=()=>{};w.confirm=()=>false;w.localStorage.setItem('ladr.net',net);w.localStorage.setItem('hl.'+(net==='eth'?'eth.':'')+'rpc',net==='eth'?'https://ethereum-rpc.publicnode.com':'https://pulsechain-rpc.publicnode.com');
 for(const el of w.document.querySelectorAll('script')){try{w.eval(el.textContent)}catch(e){errors.push(e.stack)}}
 return {w,dom,errors,req,close:()=>dom.window.close()};
}
module.exports=harness;
