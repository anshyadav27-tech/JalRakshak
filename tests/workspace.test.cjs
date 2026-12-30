const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const live=require('../live-data.cjs');
function start(dir){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(__dirname,'..','server.cjs')],{
      env:{...process.env,JAL_DATA_DIR:dir,JAL_NO_BROWSER:'1',PORT:'0'},stdio:['ignore','pipe','pipe']
    });
    child.once('error',reject);
    child.stdout.on('data',chunk=>{
      const match=String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
      if(match) resolve({child,url:match[0]});
    });
    child.once('exit',code=>reject(Error('Server exited: '+code)));
  });
}
async function stop(child){if(child.exitCode===null){child.kill();await once(child,'exit');}}
test('screening requires local measurements and responds to rainfall',()=>{
  const c={capacity:10,depression:.2,events:2,storms:10};
  assert.equal(live.screening(20,null),null);
  assert.ok(live.screening(40,c).score>live.screening(5,c).score);
  assert.equal(live.validCondition({...c,events:11}),false);
});
test('workspace persists conditions and reports',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jalrakshak-test-'));
  let instance;
  try{
    instance=await start(dir);
    const send=(p,method,data)=>fetch(instance.url+p,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    for(const page of ['/','/citizen.html','/municipal.html','/live.js','/live.css'])
      assert.equal((await fetch(instance.url+page)).status,200,page);
    assert.equal((await send('/api/conditions','POST',{name:'Minto Bridge',capacity:12,depression:.2,events:2,storms:10})).status,200);
    assert.equal((await send('/api/conditions','POST',{name:'Minto Bridge',capacity:12,depression:.2,events:11,storms:10})).status,400);
    assert.equal((await send('/api/reports','POST',{site:'Minto Bridge',severity:'Standing water',notes:'Test'})).status,201);
    await stop(instance.child);
    instance=await start(dir);
    const state=await (await fetch(instance.url+'/api/workspace')).json();
    assert.equal(state.conditions['Minto Bridge'].capacity,12);
    assert.equal(state.reports[0].notes,'Test');
  } finally {
    if(instance) await stop(instance.child);
    const resolved=path.resolve(dir);
    if(path.dirname(resolved)===path.resolve(os.tmpdir())&&path.basename(resolved).startsWith('jalrakshak-test-')){
      const file=path.join(resolved,'workspace.json');
      if(fs.existsSync(file)) fs.unlinkSync(file);
      fs.rmdirSync(resolved);
    }
  }
});
