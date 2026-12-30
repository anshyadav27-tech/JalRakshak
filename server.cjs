// Local JalRakshak workspace server. Node.js 18+.
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {execFile}=require('node:child_process');
const live=require('./live-data.cjs');
const dataDir=process.env.JAL_DATA_DIR||path.join(__dirname,'data');
const storePath=path.join(dataDir,'workspace.json');
fs.mkdirSync(dataDir,{recursive:true});
let state=fs.existsSync(storePath)?JSON.parse(fs.readFileSync(storePath,'utf8')):{reports:[],tasks:{},conditions:{}};
state.reports ||= []; state.tasks ||= {}; state.conditions ||= {};
function save(){
  const temp=storePath+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(state,null,2));
  fs.renameSync(temp,storePath);
}
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'};
const assets=new Set(['index.html','login.html','citizen.html','municipal.html','style.css','theme.css','login.css','live.js','live.css','icons.js','vendor/bootstrap.min.css','vendor/bootstrap.bundle.min.js','vendor/leaflet.js','vendor/leaflet.css','hero-map.svg']);
assets.add('screening.js');
function json(res,status,data){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}
async function body(req){
  let text='';
  for await(const chunk of req){text+=chunk;if(text.length>12000) throw Error('Request too large');}
  return JSON.parse(text||'{}');
}
const severities=['Standing water','Lane affected','Road impassable'];
const statuses=['Mark assigned','Assigned','Completed'];
const server=http.createServer(async(req,res)=>{
  try {
    const route=new URL(req.url,'http://127.0.0.1').pathname;
    if(route==='/api/locations'&&req.method==='GET')
      return json(res,200,{locations:live.locations.map(l=>({...l,condition:state.conditions[l.name]||null}))});
    if(route==='/api/live'&&req.method==='GET'){
      try {
        const weather=await live.forecast(), now=Date.now();
        const locations=weather.map(w=>{
          const hourly=w.hourly.filter(h=>h.time>now&&Number.isFinite(h.rain)).slice(0,3);
          const peak=hourly.length?Math.max(...hourly.map(h=>h.rain)):null;
          const condition=state.conditions[w.name]||null;
          return {...w,hourly,peak,condition,screen:live.screening(peak,condition)};
        });
        return json(res,200,{locations,updatedAt:live.forecastTime(),source:'Open-Meteo'});
      } catch {return json(res,503,{error:'Live forecast unavailable. Check the internet connection and try again.'});}
    }
    if(route==='/api/conditions'&&req.method==='POST'){
      const input=await body(req);
      if(!live.locations.some(l=>l.name===input.name)||!live.validCondition(input))
        return json(res,400,{error:'Enter valid capacity, depression and incident counts.'});
      const condition={capacity:input.capacity,depression:input.depression,events:input.events,storms:input.storms,updatedAt:new Date().toISOString()};
      state.conditions[input.name]=condition;save();
      return json(res,200,condition);
    }
    if(route==='/api/workspace'&&req.method==='GET')
      return json(res,200,{reports:state.reports,tasks:state.tasks,conditions:state.conditions});
    if(route==='/api/reports'&&req.method==='POST'){
      const input=await body(req);
      if(!live.locations.some(s=>s.name===input.site)||!severities.includes(input.severity))
        return json(res,400,{error:'Choose a listed location and observed condition.'});
      const report={id:randomUUID(),site:input.site,severity:input.severity,notes:String(input.notes||'').slice(0,300),createdAt:new Date().toISOString()};
      state.reports.unshift(report);save();
      return json(res,201,report);
    }
    if(route.startsWith('/api/tasks/')&&req.method==='PUT'){
      const index=Number(route.split('/').pop()), input=await body(req);
      if(!Number.isInteger(index)||index<0||index>=live.locations.length||!statuses.includes(input.status))
        return json(res,400,{error:'Invalid task status.'});
      state.tasks[index]=input.status;save();
      return json(res,200,{index,status:input.status});
    }
    if(route.startsWith('/api/')) return json(res,404,{error:'Endpoint not found.'});
    const file=route==='/'?'index.html':route.slice(1);
    if(!['GET','HEAD'].includes(req.method)||!assets.has(file)){res.writeHead(404);return res.end('Not found');}
    const bytes=await fs.promises.readFile(path.join(__dirname,file));
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});
    res.end(req.method==='HEAD'?undefined:bytes);
  } catch {json(res,400,{error:'Unable to complete the request.'});}
});
server.listen(Number(process.env.PORT||0),process.env.PORT ? '0.0.0.0' : '127.0.0.1',()=>{
  const url='http://127.0.0.1:'+server.address().port+'/';
  console.log('JalRakshak is running at '+url+'\nPress Ctrl+C to stop.');
  if(process.platform==='win32'&&!process.env.JAL_NO_BROWSER)
    execFile('cmd.exe',['/c','start','',url],()=>{});
});
