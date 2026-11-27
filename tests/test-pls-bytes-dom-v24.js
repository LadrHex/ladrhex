// Original 31 golden comparisons using a DOM VM only; no browser or network.
const fs=require('fs'),vm=require('vm'),harness=require('./dom-harness-v24');
const original=fs.readFileSync(__dirname+'/test-pls-bytes.js','utf8'),h=harness('pls');
const declarations=original.slice(original.indexOf('const A1 ='),original.indexOf('(async () =>'));
const body=original.slice(original.indexOf('const H = window.__HL'),original.indexOf('return o; }, { CASES, A1 })'))+'return o;';
const out=h.w.eval('(()=>{'+declarations+'\n'+body+'})()'),gold=JSON.parse(fs.readFileSync(__dirname+'/fixtures/pls-bytes-golden.json'));let n=0,f=0;
for(const s of ['enc','tip','guard']){n++;if(out[s].length!==gold[s].length)f++;gold[s].forEach((g,i)=>{n++;if(JSON.stringify(g)!==JSON.stringify(out[s][i])){f++;console.error('FAIL',s,i)}})}
h.close();console.log(`${n-f}/${n} passed; ${f} failed`);process.exitCode=f?1:0;
