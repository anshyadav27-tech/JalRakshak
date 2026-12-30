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
state.reports ||= []; state.tasks ||= {}; state.conditions ||= {}; state.customLocations ||= [];
const allLocations=()=>[...live.locations,...state.customLocations];
function save(){
  const temp=storePath+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(state,null,2));
  fs.renameSync(temp,storePath);
}
// Append reference sites so existing task indices stay unchanged.
let addedReference=false;
for(const site of live.historicalLocations){
  if(!allLocations().some(s=>s.name.toLowerCase()===site.name.toLowerCase())){
    state.customLocations.push(site);addedReference=true;
  }
}
if(addedReference) save();
const searchCache=new Map();
let lastSearch=0;
const inIndiaBounds=(lat,lon)=>Number.isFinite(lat)&&Number.isFinite(lon)&&lat>=6&&lat<=38.5&&lon>=68&&lon<=98.5;
async function searchPlaces(query){
  const key=query.toLowerCase(), hit=searchCache.get(key);
  if(hit&&Date.now()-hit.at<300000) return hit.results;
  // The public Photon demo is intended for occasional searches.
  if(Date.now()-lastSearch<1200) throw Error('Please wait a moment before searching again.');
  lastSearch=Date.now();
  const url=new URL(process.env.JAL_PHOTON_URL||'https://photon.komoot.io/api/');
  url.searchParams.set('q',query);
  url.searchParams.delete('bbox');url.searchParams.delete('lat');url.searchParams.delete('lon');
  url.searchParams.set('countrycode','IN');
  url.searchParams.set('limit','8');url.searchParams.set('lang','en');
  const response=await fetch(url,{signal:AbortSignal.timeout(12000)});
  if(!response.ok) throw Error('Place search is temporarily unavailable.');
  const data=await response.json();
  const results=(data.features||[]).flatMap(f=>{
    const [lon,lat]=f.geometry?.coordinates||[], p=f.properties||{};
    const name=String(p.name||p.street||'').trim().slice(0,80);
    const area=[...new Set([p.city||p.district||p.county,p.state].filter(Boolean))].join(', ').slice(0,80)||'India';
    if(!name||!inIndiaBounds(lat,lon)||String(p.countrycode||'').toUpperCase()!=='IN') return [];
    return [{name,area,lat,lon,state:p.state||'',postcode:p.postcode||'',country:'India',type:p.osm_value||''}];
  });
  if(searchCache.size>=100) searchCache.delete(searchCache.keys().next().value);
  searchCache.set(key,{at:Date.now(),results});
  return results;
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
    if(route==='/api/search'&&req.method==='GET'){
      const q=(new URL(req.url,'http://127.0.0.1').searchParams.get('q')||'').trim();
      if(q.length<2||q.length>100) return json(res,400,{error:'Enter 2 to 100 characters.'});
      const local=allLocations().filter(l=>(l.name+' '+l.area).toLowerCase().includes(q.toLowerCase())).slice(0,6);
      try{
        const found=await searchPlaces(q);
        const extra=found.filter(p=>!local.some(l=>Math.abs(l.lat-p.lat)<0.001&&Math.abs(l.lon-p.lon)<0.001));
        return json(res,200,{results:[...local,...extra].slice(0,10)});
      }catch{
        return json(res,200,{results:local,warning:'Online search is unavailable or busy. Saved locations are still shown.'});
      }
    }
    if(route==='/api/place-weather'&&req.method==='GET'){
      const params=new URL(req.url,'http://127.0.0.1').searchParams;
      const lat=Number(params.get('lat')),lon=Number(params.get('lon'));
      if(!params.has('lat')||!params.has('lon')||!inIndiaBounds(lat,lon))
        return json(res,400,{error:'Enter valid India map coordinates.'});
      try{
        const [weather]=await live.forecast([{name:'Selected place',lat,lon}]);
        return json(res,200,{hourly:weather.hourly.filter(h=>h.time>Date.now()&&Number.isFinite(h.rain)).slice(0,3),
          elevation:weather.elevation??null,updatedAt:live.forecastTime([{name:'Selected place',lat,lon}])});
      }catch{return json(res,503,{error:'Weather forecast is temporarily unavailable.'});}
    }
    if(route==='/api/locations'&&req.method==='GET')
      return json(res,200,{locations:allLocations().map(l=>({...l,condition:state.conditions[l.name]||null}))});
    if(route==='/api/locations'&&req.method==='POST'){
      const input=await body(req);
      const name=typeof input.name==='string'?input.name.trim():'';
      const area=typeof input.area==='string'?input.area.trim():'';
      const {lat,lon}=input;
      if(!name||name.length>80||!area||area.length>80||!Number.isFinite(lat)||!Number.isFinite(lon)
        ||!inIndiaBounds(lat,lon)||Object.hasOwn(Object.prototype,name))
        return json(res,400,{error:'Enter a name, area and valid India map coordinates.'});
      if(allLocations().some(l=>l.name.toLowerCase()===name.toLowerCase()))
        return json(res,400,{error:'A location with that name already exists.'});
      if(allLocations().length>=30) return json(res,400,{error:'This workspace has reached its 30-location limit.'});
      const site={id:randomUUID(),name,area,lat,lon};
      state.customLocations.push(site);save();
      return json(res,201,site);
    }
    if(route==='/api/live'&&req.method==='GET'){
      try {
        const weather=await live.forecast(allLocations()), now=Date.now();
        const locations=weather.map(w=>{
          const hourly=w.hourly.filter(h=>h.time>now&&Number.isFinite(h.rain)).slice(0,3);
          const peak=hourly.length?Math.max(...hourly.map(h=>h.rain)):null;
          const condition=state.conditions[w.name]||null;
          return {...w,hourly,peak,condition,screen:live.screening(peak,condition)};
        });
        return json(res,200,{locations,updatedAt:live.forecastTime(allLocations()),source:'Open-Meteo'});
      } catch {return json(res,503,{error:'Live forecast unavailable. Check the internet connection and try again.'});}
    }
    if(route==='/api/conditions'&&req.method==='POST'){
      const input=await body(req);
      if(!allLocations().some(l=>l.name===input.name)||!live.validCondition(input))
        return json(res,400,{error:'Enter valid capacity, depression and incident counts.'});
      const condition={capacity:input.capacity,depression:input.depression,events:input.events,storms:input.storms,updatedAt:new Date().toISOString()};
      state.conditions[input.name]=condition;save();
      return json(res,200,condition);
    }
    if(route==='/api/workspace'&&req.method==='GET')
      return json(res,200,{reports:state.reports,tasks:state.tasks,conditions:state.conditions});
    if(route==='/api/reports'&&req.method==='POST'){
      const input=await body(req);
      if(!allLocations().some(s=>s.name===input.site)||!severities.includes(input.severity))
        return json(res,400,{error:'Choose a listed location and observed condition.'});
      const report={id:randomUUID(),site:input.site,severity:input.severity,notes:String(input.notes||'').slice(0,300),createdAt:new Date().toISOString()};
      state.reports.unshift(report);save();
      return json(res,201,report);
    }
    if(route.startsWith('/api/tasks/')&&req.method==='PUT'){
      const index=Number(route.split('/').pop()), input=await body(req);
      if(!Number.isInteger(index)||index<0||index>=allLocations().length||!statuses.includes(input.status))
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
