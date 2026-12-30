(function(){
  const el=id=>document.getElementById(id);
  const role=document.body.dataset.role;
  let locations=[], selected=0, map, markers=[], workspace={reports:[],tasks:{}}, weatherAvailable=false;
  let browserForecast=null, browserForecastAt=0;
  const colors={High:'#c84d48',Medium:'#b77716',Low:'#23836f'};
  const time=t=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'}).format(new Date(t));
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  async function api(path,options={}){
    const r=await fetch(path,{...options,headers:{'Content-Type':'application/json',...options.headers}});
    const data=await r.json();
    if(!r.ok) throw Error(data.error||'Request failed');
    return data;
  }
  // If the hosting provider cannot reach Open-Meteo, try from the visitor's browser.
  async function directForecast(base){
    if(browserForecast && Date.now()-browserForecastAt<600000) return browserForecast;
    const url=new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude',base.map(l=>l.lat).join(','));
    url.searchParams.set('longitude',base.map(l=>l.lon).join(','));
    url.searchParams.set('hourly','precipitation,temperature_2m');
    url.searchParams.set('forecast_hours','6');
    url.searchParams.set('timeformat','unixtime');
    const response=await fetch(url,{signal:AbortSignal.timeout(15000)});
    if(!response.ok) throw Error('Weather provider returned HTTP '+response.status+'. Try again later.');
    const raw=await response.json(), series=Array.isArray(raw)?raw:[raw];
    if(series.length!==base.length) throw Error('Unexpected forecast response.');
    const now=Date.now();
    const result=base.map((site,i)=>{
      const h=series[i].hourly;
      const hourly=(h?.time||[]).map((t,j)=>({time:t*1000,rain:h.precipitation?.[j],temperature:h.temperature_2m?.[j]}))
        .filter(p=>p.time>now && Number.isFinite(p.rain)).slice(0,3);
      if(!hourly.length) throw Error('No hourly forecast returned.');
      const peak=Math.max(...hourly.map(p=>p.rain));
      return {...site,hourly,peak,screen:JalScreening.screening(peak,site.condition)};
    });
    browserForecastAt=now;
    browserForecast={locations:result,updatedAt:new Date(now).toISOString()};
    return browserForecast;
  }
  function setupMap(){
    if(!window.L) return;
    map=L.map('streetMap').setView([28.635,77.20],11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
      maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).on('tileerror',()=>{el('streetMap').setAttribute('aria-label','Street tiles unavailable. Check internet access.');}).addTo(map);
  }
  function renderMarkers(){
    if(!map) return;
    markers.forEach(m=>m.remove());markers=[];
    locations.forEach((s,i)=>{
      const color=colors[s.screen?.level]||'#657b86';
      const icon=L.divIcon({className:'live-marker'+(i===selected?' chosen':''),html:'<span style="background:'+color+'">'+(s.screen?s.screen.score:'·')+'</span>',iconSize:[34,34],iconAnchor:[17,17]});
      const marker=L.marker([s.lat,s.lon],{icon}).addTo(map).bindTooltip(s.name).on('click',()=>choose(i));
      markers.push(marker);
    });
  }
  function render(){
    if(!locations.length) return;
    const s=locations[selected], scored=locations.filter(l=>l.screen);
    const high=scored.filter(l=>l.screen.level==='High').length;
    const peaks=locations.filter(l=>Number.isFinite(l.peak)).map(l=>l.peak);
    const stats=[['pin',locations.length,'Monitored locations','blue'],['activity',scored.length,'Locations assessed','teal'],['alert',high,'High screening index','red'],['cloud',peaks.length?Math.max(...peaks).toFixed(1)+' mm':'—','3-hour peak rainfall','amber']];
    el('liveStats').innerHTML=stats.map(([i,v,l,c])=>'<div class="stat"><span class="staticon '+c+'">'+jalIcon(i)+'</span><div><small>'+l+'</small><b>'+v+'</b></div></div>').join('');
    el('liveLocations').innerHTML=locations.map((l,i)=>'<button class="location '+(selected===i?'selected':'')+'" data-i="'+i+'"><span class="location-main"><b>'+esc(l.name)+'</b><small>'+esc(l.area)+' · '+(Number.isFinite(l.peak)?l.peak.toFixed(1)+' mm peak':'Forecast pending')+'</small></span><span class="pill '+(l.screen?.level.toLowerCase()||'pending')+'">'+(l.screen?l.screen.score:'Pending')+'</span></button>').join('');
    el('liveLocations').querySelectorAll('button').forEach(b=>b.onclick=()=>choose(Number(b.dataset.i)));
    const color=s.screen?.level.toLowerCase()||'pending';
    el('briefContent').innerHTML='<div class="brief-header"><div><div class="overline">LOCATION BRIEF</div><h2>'+esc(s.name)+'</h2><p>'+esc(s.area)+' · '+s.lat+', '+s.lon+'</p></div><span class="pill '+color+'">'+(s.screen?s.screen.level+' screening index · '+s.screen.score+'/100':'Local inputs pending')+'</span></div>'+
      (s.screen?'<div class="screen-summary"><b>Rainfall above entered capacity</b><span>'+s.screen.excess.toFixed(1)+' mm/h</span><p>'+(s.screen.level==='High'?'Prioritize a field inspection and follow official advisories.':s.screen.level==='Medium'?'Monitor drainage and verify conditions in the field.':'Continue monitoring. Local conditions may change.')+'</p></div>':'<p class="section-caption">Add documented local conditions and obtain a forecast to calculate the screening index.</p>');
    el('forecastBars').innerHTML='<h3>Hourly precipitation forecast</h3>'+(s.hourly?.length?s.hourly.map(h=>'<div class="forecast-row"><span>'+time(h.time)+' IST</span><div class="track"><div class="fill" style="width:'+Math.min(100,Math.max(0,h.rain/40*100))+'%"></div></div><b>'+h.rain.toFixed(1)+' mm</b></div>').join(''):'<p class="section-caption">Forecast unavailable.</p>');
    if(role==='municipal') renderTasks();
    renderMarkers();
  }
  function choose(i){
    selected=i;render();fillConditions();
    if(map) map.panTo([locations[i].lat,locations[i].lon]);
  }
  function fillConditions(){
    const c=locations[selected]?.condition;
    ['capacity','depression','events','storms'].forEach(k=>el(k).value=c?.[k]??'');
    el('conditionStatus').textContent='Editing '+(locations[selected]?.name||'location');
  }
  function renderTasks(){
    el('taskQueue').innerHTML=locations.map((s,i)=>{
      const status=workspace.tasks?.[i]||'Pending';
      return '<div class="queueitem"><div><b>'+esc(s.name)+'</b><small>'+esc(status)+'</small></div><button class="btn btn-sm btn-outline-primary" data-i="'+i+'">'+(status==='Assigned'?'Complete':status==='Completed'?'Reopen':'Assign')+'</button></div>';
    }).join('');
    el('taskQueue').querySelectorAll('button').forEach(b=>b.onclick=async()=>{
      const i=Number(b.dataset.i), old=workspace.tasks?.[i], status=old==='Assigned'?'Completed':old==='Completed'?'Mark assigned':'Assigned';
      try {await api('/api/tasks/'+i,{method:'PUT',body:JSON.stringify({status})});await loadWorkspace();renderTasks();}
      catch {b.textContent='Retry';}
    });
  }
  async function loadWorkspace(){
    workspace=await api('/api/workspace');
    const reports=(workspace.reports||[]).filter(r=>!String(r.id).startsWith('sample-'));
    el('reportList').innerHTML=reports.length?'<h3>Submitted observations</h3>'+reports.slice(0,12).map(r=>'<div class="report-row"><b>'+esc(r.site)+'</b><span>'+esc(r.severity)+'</span><small>'+esc(r.notes)+'</small></div>').join(''):'<p class="section-caption">No observations submitted yet.</p>';
  }
  async function refresh(){
    const button=el('refresh');button.disabled=true;
    el('liveStatus').textContent='Updating weather forecast…';
    try {
      const base=await api('/api/locations');
      if(!locations.length){locations=base.locations;fillConditions();render();}
      let data, direct=false;
      try {data=await api('/api/live');}
      catch {
        direct=true;
        // Reuse current saved conditions even when a browser forecast is cached.
        data=await directForecast(base.locations);
        data={...data,locations:data.locations.map((s,i)=>({...s,condition:base.locations[i].condition,
          screen:JalScreening.screening(s.peak,base.locations[i].condition)}))};
      }
      locations=data.locations;weatherAvailable=true;
      el('liveStatus').textContent='Open-Meteo forecast'+(direct?' · Browser connection':'')+' · Updated '+time(data.updatedAt)+' IST · Next 3 hourly periods';
      el('liveStatus').classList.remove('unavailable');render();
    } catch(error) {
      weatherAvailable=false;
      locations.forEach(s=>{s.hourly=[];s.peak=null;s.screen=null;});
      el('liveStatus').textContent='Forecast unavailable from server and browser. Please retry later. '+(error.message||'');
      el('liveStatus').classList.add('unavailable');render();
    } finally {button.disabled=false;}
  }
  el('conditionsForm').onsubmit=async e=>{
    e.preventDefault();if(!locations[selected]) return;
    const name=locations[selected].name, input={name};
    ['capacity','depression','events','storms'].forEach(k=>input[k]=Number(el(k).value));
    if(input.events>input.storms){el('conditionStatus').textContent='Waterlogging events cannot exceed observed rain events.';return;}
    try {
      await api('/api/conditions',{method:'POST',body:JSON.stringify(input)});
      await refresh();el('conditionStatus').textContent='Conditions saved for '+name+'.';
    } catch(error){el('conditionStatus').textContent=error.message;}
  };
  if(el('liveReportForm')) el('liveReportForm').onsubmit=async e=>{
    e.preventDefault();if(!locations[selected]) return;
    try {
      await api('/api/reports',{method:'POST',body:JSON.stringify({site:locations[selected].name,severity:el('severity').value,notes:el('notes').value})});
      el('reportStatus').textContent='Observation submitted.';el('notes').value='';await loadWorkspace();
    } catch(error){el('reportStatus').textContent=error.message;}
  };
  el('refresh').onclick=refresh;
  setupMap();refresh();loadWorkspace().catch(()=>{el('reportList').textContent='Reports unavailable.';});
  setInterval(()=>{refresh();loadWorkspace().catch(()=>{});},600000);
})();
