(function(){
  const el=id=>document.getElementById(id);
  const role=document.body.dataset.role;
  let locations=[], selected=0, map, markers=[], workspace={reports:[],tasks:{}}, weatherAvailable=false;
  let browserForecast=null, browserForecastAt=0, browserForecastKey='', picking=false, pickMarker, previewMarker, previewPlace, previewVersion=0;
  let reportMarkers=[], caseSignature='', trackedId='', cityOptionsKey='';
  const caseDrafts=new Map();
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
    const key=JSON.stringify(base.map(s=>[s.name,s.lat,s.lon]));
    if(browserForecast && browserForecastKey===key && Date.now()-browserForecastAt<600000) return browserForecast;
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
      return {...site,hourly,peak,elevation:series[i].elevation??null,screen:JalScreening.screening(peak,site.condition)};
    });
    browserForecastAt=now; browserForecastKey=key;
    browserForecast={locations:result,updatedAt:new Date(now).toISOString()};
    return browserForecast;
  }
  function setupMap(){
    if(!window.L) return;
    map=L.map('streetMap').setView([22.5,79],5);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
      maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).on('tileerror',()=>{el('streetMap').setAttribute('aria-label','Street tiles unavailable. Check internet access.');}).addTo(map);
    map.on('click',e=>{
      if(!picking) return;
      el('newLat').value=e.latlng.lat.toFixed(6);el('newLon').value=e.latlng.lng.toFixed(6);
      if(pickMarker) pickMarker.remove();
      pickMarker=L.circleMarker(e.latlng,{radius:9,color:'#16786b'}).addTo(map);
      picking=false;el('locationStatus').textContent='Map point selected. Enter a name and area, then save.';
      el('addLocation').scrollIntoView({behavior:'smooth'});
    });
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
    reportMarkers.forEach(m=>m.remove());reportMarkers=[];
    if(role==='municipal') (workspace.reports||[]).filter(r=>Number.isFinite(r.lat)&&Number.isFinite(r.lon)&&r.status!=='Completed').slice(0,100).forEach(r=>{
      const marker=L.circleMarker([r.lat,r.lon],{radius:8,color:'#9a4a18',fillColor:'#ed9a3d',fillOpacity:0.85})
        .addTo(map).bindTooltip(esc(r.site)+' · '+esc(r.status||'Submitted')).on('click',()=>{
          el('caseFilter').value='All';el('caseCityFilter').value='';renderCases(true);
          el('case-'+r.id)?.scrollIntoView({behavior:'smooth',block:'center'});
        });
      reportMarkers.push(marker);
    });
  }
  function render(){
    if(!locations.length) return;
    const s=locations[selected], scored=locations.filter(l=>l.screen);
    const high=scored.filter(l=>l.screen.level==='High').length;
    const peaks=locations.filter(l=>Number.isFinite(l.peak)).map(l=>l.peak);
    const stats=[['pin',locations.length,'Monitored locations','blue'],['activity',scored.length,'Locations assessed','teal'],['alert',high,'High screening index','red'],['cloud',peaks.length?Math.max(...peaks).toFixed(1)+' mm':'—','3-hour peak rainfall','amber']];
    el('liveStats').innerHTML=stats.map(([i,v,l,c])=>'<div class="stat"><span class="staticon '+c+'">'+jalIcon(i)+'</span><div><small>'+l+'</small><b>'+v+'</b></div></div>').join('');
    const reports=(workspace.reports||[]).filter(r=>!String(r.id).startsWith('sample-') && Date.now()-Date.parse(r.createdAt)<=86400000 && Date.parse(r.createdAt)<=Date.now());
    const rank=locations.map((l,i)=>{
      const observations=reports.filter(r=>r.site===l.name);
      const severity=Math.max(0,...observations.map(r=>['Standing water','Lane affected','Road impassable'].indexOf(r.severity)+1));
      return {l,i,count:observations.length,severity};
    }).sort((a,b)=>b.severity-a.severity || b.count-a.count || (b.l.screen?.score??-1)-(a.l.screen?.score??-1));
    el('liveLocations').innerHTML=rank.map(({l,i,count})=>'<button class="location '+(selected===i?'selected':'')+'" data-i="'+i+'"><span class="location-main"><b>'+esc(l.name)+'</b><small>'+esc(l.area)+' · '+(Number.isFinite(l.peak)?l.peak.toFixed(1)+' mm peak':'Forecast pending')+(count?' · '+count+' report'+(count===1?'':'s'):'')+'</small></span><span class="pill '+(l.screen?.level.toLowerCase()||'pending')+'">'+(l.screen?l.screen.score:'Pending')+'</span></button>').join('');
    el('liveLocations').querySelectorAll('button').forEach(b=>b.onclick=()=>choose(Number(b.dataset.i)));
    const priority=rank.filter(({l,count})=>count>0||l.screen?.level==='High'||l.historical);
    el('priorityList').innerHTML=priority.length?priority.map(({l,i,count,severity})=>'<button type="button" class="location" data-i="'+i+'"><span class="location-main"><b>'+esc(l.name)+'</b><small>'+esc(severity?['','Standing water reported','Lane affected reported','Road impassable reported'][severity]:l.screen?.level==='High'?'High screening index':'Historical waterlogging reference')+(count?' · '+count+' report(s)':'')+'</small></span><span class="pill '+(l.screen?.level.toLowerCase()||'pending')+'">'+(l.screen?l.screen.score+'/100':l.historical?'Historical':'Unassessed')+'</span></button>').join(''):'<p class="section-caption">No reported incidents or high screening scores yet.</p>';
    el('priorityList').querySelectorAll('button').forEach(b=>b.onclick=()=>{choose(Number(b.dataset.i));el('streetMap').scrollIntoView({behavior:'smooth',block:'center'});});
    const color=s.screen?.level.toLowerCase()||'pending';
    el('briefContent').innerHTML='<div class="brief-header"><div><div class="overline">LOCATION BRIEF</div><h2>'+esc(s.name)+'</h2><p>'+esc(s.area)+' · '+s.lat+', '+s.lon+'</p></div><span class="pill '+color+'">'+(s.screen?s.screen.level+' screening index · '+s.screen.score+'/100':'Local inputs pending')+'</span></div>'+
      (s.screen?'<div class="screen-summary"><b>Rainfall above entered capacity</b><span>'+s.screen.excess.toFixed(1)+' mm/h</span><p>'+(s.screen.level==='High'?'Prioritize a field inspection and follow official advisories.':s.screen.level==='Medium'?'Monitor drainage and verify conditions in the field.':'Continue monitoring. Local conditions may change.')+'</p></div>':'<p class="section-caption">Add documented local conditions and obtain a forecast to calculate the screening index.</p>');
    el('forecastBars').innerHTML='<h3>Hourly precipitation forecast</h3>'+(s.hourly?.length?s.hourly.map(h=>'<div class="forecast-row"><span>'+time(h.time)+' IST</span><div class="track"><div class="fill" style="width:'+Math.min(100,Math.max(0,h.rain/40*100))+'%"></div></div><b>'+h.rain.toFixed(1)+' mm</b></div>').join(''):'<p class="section-caption">Forecast unavailable.</p>');
    if(role==='municipal') renderTasks();
    renderMarkers();
  }
  function choose(i){
    selected=i;render();fillConditions();
    if(map) map.setView([locations[i].lat,locations[i].lon],13);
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
  const nextStage={'Submitted':'Assigned','Assigned':'In progress','In progress':'Completed'};
  const dateTime=t=>t?new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(new Date(t))+' IST':'';
  const stageClass=s=>({'Submitted':'pending','Assigned':'medium','In progress':'medium','Completed':'low'}[s]||'pending');
  function historyMarkup(r){
    return '<ol class="case-history">'+(r.history||[]).map(h=>'<li><b>'+esc(h.status)+'</b> · '+esc(dateTime(h.at))+(h.team?' · '+esc(h.team):'')+(h.note?'<small>'+esc(h.note)+'</small>':'')+'</li>').join('')+'</ol>';
  }
  function renderCases(force=false){
    const list=el('reportList'),filter=el('caseFilter').value,cityFilter=el('caseCityFilter').value;
    const reports=(workspace.reports||[]).filter(r=>!String(r.id).startsWith('sample-'));
    const cities=[...new Set(reports.map(r=>r.city).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    if(cityOptionsKey!==JSON.stringify(cities)){
      cityOptionsKey=JSON.stringify(cities);
      el('caseCityFilter').innerHTML='<option value="">All cities</option>'+cities.map(c=>'<option value="'+esc(c)+'">'+esc(c)+'</option>').join('');
      el('caseCityFilter').value=cities.includes(cityFilter)?cityFilter:'';
    }
    const signature=JSON.stringify([filter,cityFilter,reports]);
    if(!force&&(signature===caseSignature||list.contains(document.activeElement))) return;
    list.querySelectorAll('.case-form').forEach(f=>caseDrafts.set(f.dataset.id+'|'+f.dataset.stage,{team:f.elements.team.value,note:f.elements.note.value}));
    caseSignature=signature;
    const visible=reports.filter(r=>(!cityFilter||r.city===cityFilter)&&(filter==='All'||(filter==='Open'?r.status!=='Completed':r.status===filter)));
    list.innerHTML=visible.length?visible.map(r=>{
      const next=nextStage[r.status];
      const action=r.status==='Submitted'?'Assign team':r.status==='Assigned'?'Start work':'Complete work';
      return '<article class="case-card" id="case-'+esc(r.id)+'"><div class="case-heading"><div><h3>'+esc(r.site)+'</h3><small>'+esc(r.area)+' · '+esc(r.city)+' · '+esc(dateTime(r.createdAt))+'</small></div><span class="pill '+stageClass(r.status)+'">'+esc(r.status)+'</span></div>'+
        '<p><b>'+esc(r.severity)+'</b>'+(r.notes?' · '+esc(r.notes):'')+'</p><p class="section-caption">Reference '+esc(r.id)+(r.assignedTeam?' · Team '+esc(r.assignedTeam):'')+'</p>'+
        (Number.isFinite(r.lat)?'<button type="button" class="btn btn-sm btn-outline-primary case-map" data-id="'+esc(r.id)+'">View on map</button>':'')+
        (next?'<form class="case-form" data-id="'+esc(r.id)+'" data-stage="'+esc(r.status)+'"><label class="form-label">Assigned team</label><input class="form-control" name="team" maxlength="80" required value="'+esc(r.assignedTeam||'')+'" placeholder="e.g. Ward drainage crew"><label class="form-label mt-2">'+(next==='Completed'?'Completion note':'Work note (optional)')+'</label><textarea class="form-control" name="note" maxlength="300" rows="2" '+(next==='Completed'?'required':'')+'></textarea><button class="btn btn-primary mt-2" type="submit">'+action+'</button><span class="case-feedback" role="status"></span></form>':'')+
        '<details class="mt-3"><summary>Work history</summary>'+historyMarkup(r)+'</details></article>';
    }).join(''):'<p class="section-caption">No reports in this view.</p>';
    list.querySelectorAll('.case-form').forEach(form=>{
      const draft=caseDrafts.get(form.dataset.id+'|'+form.dataset.stage);
      if(draft){form.elements.team.value=draft.team;form.elements.note.value=draft.note;}
      form.onsubmit=async e=>{
      e.preventDefault();const r=reports.find(x=>x.id===form.dataset.id);if(!r) return;
      const button=form.querySelector('button'), feedback=form.querySelector('.case-feedback');button.disabled=true;
      try{
        await api('/api/reports/'+encodeURIComponent(r.id),{method:'PUT',body:JSON.stringify({
          status:nextStage[r.status],assignedTeam:form.elements.team.value,note:form.elements.note.value
        })});
        el('caseStatus').textContent='Report updated.';await loadWorkspace(true);
      }catch(error){feedback.textContent=error.message;button.disabled=false;}
      };
    });
    list.querySelectorAll('.case-map').forEach(b=>b.onclick=()=>{
      const r=reports.find(x=>x.id===b.dataset.id);if(!r||!map) return;
      map.setView([r.lat,r.lon],15);el('streetMap').scrollIntoView({behavior:'smooth',block:'center'});
    });
  }
  function showTracking(r){
    el('trackingResult').innerHTML='<div class="case-card"><div class="case-heading"><b>'+esc(r.site)+'</b><span class="pill '+stageClass(r.status)+'">'+esc(r.status)+'</span></div>'+
      '<p class="section-caption">Reference '+esc(r.id)+(r.assignedTeam?' · Team '+esc(r.assignedTeam):'')+'</p>'+historyMarkup(r)+'</div>';
  }
  async function trackReport(id,quiet=false){
    try{const r=await api('/api/reports/'+encodeURIComponent(id));trackedId=id;showTracking(r);}
    catch(error){if(!quiet){trackedId='';el('trackingResult').textContent=error.message;}}
  }
  async function loadWorkspace(force=false){
    workspace=await api('/api/workspace');
    const reports=(workspace.reports||[]).filter(r=>!String(r.id).startsWith('sample-'));
    if(role==='municipal') renderCases(force);
    else el('reportList').innerHTML=reports.length?'<h3>Recent reports</h3>'+reports.slice(0,6).map(r=>'<div class="report-row"><b>'+esc(r.site)+'</b><span>'+esc(r.status)+'</span></div>').join(''):'<p class="section-caption">No reports yet.</p>';
    render();
  }
  async function refresh(){
    const button=el('refresh');button.disabled=true;
    el('liveStatus').textContent='Updating weather forecast…';
    try {
      const base=await api('/api/locations');
      if(!locations.length){locations=base.locations;fillConditions();render();}
      else if(base.locations.length!==locations.length){locations=base.locations;render();}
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
  let searchResults=[];
  const samePlace=(a,b)=>a.name.toLowerCase()===b.name.toLowerCase()&&Math.abs(a.lat-b.lat)<0.005&&Math.abs(a.lon-b.lon)<0.005;
  const monitored=p=>locations.findIndex(l=>samePlace(l,p));
  async function browserPlaceSearch(query){
    const url=new URL('https://photon.komoot.io/api/');
    url.searchParams.set('q',query);url.searchParams.set('countrycode','IN');
    url.searchParams.set('limit','8');url.searchParams.set('lang','en');
    const response=await fetch(url,{signal:AbortSignal.timeout(12000)});
    if(!response.ok) throw Error('Online place search is unavailable.');
    const data=await response.json();
    return (data.features||[]).flatMap(f=>{
      const [lon,lat]=f.geometry?.coordinates||[],p=f.properties||{};
      const name=String(p.name||p.street||'').trim().slice(0,80);
      if(!name||String(p.countrycode||'').toUpperCase()!=='IN'||!Number.isFinite(lat)||!Number.isFinite(lon)||lat<6||lat>38.5||lon<68||lon>98.5) return [];
      const area=[...new Set([p.city||p.district||p.county,p.state].filter(Boolean))].join(', ').slice(0,80)||'India';
      return [{name,area,lat,lon,city:p.city||p.town||p.district||'',state:p.state||'',postcode:p.postcode||'',country:'India',type:p.osm_value||''}];
    });
  }
  async function showPlace(p){
    previewPlace=p;const version=++previewVersion;
    el('placeDetails').hidden=false;
    el('placeTitle').textContent=p.name;
    el('placeAddress').textContent=[p.area,p.country||'India',p.type?.replaceAll('_',' '),p.postcode].filter(Boolean).join(' · ')+' · '+p.lat.toFixed(5)+', '+p.lon.toFixed(5);
    const index=monitored(p);
    el('monitorPlace').textContent=index>=0?'Open monitored location':'Add to monitoring';
    if(map){
      map.setView([p.lat,p.lon],13);
      if(previewMarker) previewMarker.remove();
      previewMarker=L.circleMarker([p.lat,p.lon],{radius:10,color:'#16786b',fillOpacity:0.4}).addTo(map);
    }
    el('placeWeather').textContent='Loading local weather forecast…';
    try{
      let weather;
      try{weather=await api('/api/place-weather?lat='+p.lat+'&lon='+p.lon);}
      catch{
        const fallback=await directForecast([p]);
        weather={...fallback.locations[0],updatedAt:fallback.updatedAt};
      }
      if(version!==previewVersion) return;
      const hourly=weather.hourly||[];
      const peak=hourly.length?Math.max(...hourly.map(h=>h.rain)):null;
      const temp=hourly[0]?.temperature;
      const index=monitored(p);
      const reports=index<0?[]:(workspace.reports||[]).filter(r=>r.site===locations[index].name&&Date.now()-Date.parse(r.createdAt)>=0&&Date.now()-Date.parse(r.createdAt)<=86400000);
      const screen=index>=0&&peak!==null?JalScreening.screening(peak,locations[index].condition):null;
      el('placeWeather').innerHTML='<div class="place-metrics"><span>Next 3h peak rain <b>'+(peak===null?'Unavailable':peak.toFixed(1)+' mm')+'</b></span><span>Next hour temperature <b>'+(Number.isFinite(temp)?temp.toFixed(1)+' °C':'Unavailable')+'</b></span><span>Model elevation <b>'+(Number.isFinite(weather.elevation)?weather.elevation+' m':'Unavailable')+'</b></span><span>Reports in 24h <b>'+(index>=0?reports.length:'Not monitored')+'</b></span><span>Waterlogging screening <b>'+(screen?screen.level+' · '+screen.score+'/100':'Not assessed')+'</b></span></div><p class="section-caption">Open-Meteo forecast. Rainfall and elevation are model estimates. Waterlogging is unconfirmed without local observations.</p>';
    }catch{
      if(version===previewVersion) el('placeWeather').textContent='Weather forecast unavailable. Location details are still shown.';
    }
  }
  el('viewPlaceMap').onclick=()=>{if(previewPlace&&map){map.setView([previewPlace.lat,previewPlace.lon],13);el('streetMap').scrollIntoView({behavior:'smooth',block:'center'});}};
  el('monitorPlace').onclick=()=>{
    if(!previewPlace) return;
    const p=previewPlace,index=monitored(p);
    if(index>=0){choose(index);el('locationBrief').scrollIntoView({behavior:'smooth'});return;}
    let name=p.name;
    if(locations.some(l=>l.name.toLowerCase()===name.toLowerCase())) name=(name.slice(0,48)+', '+p.area.slice(0,29)).slice(0,80);
    if(locations.some(l=>l.name.toLowerCase()===name.toLowerCase())) name=name.slice(0,65)+' '+p.lat.toFixed(4);
    el('newName').value=name;el('newArea').value=p.area;el('newLat').value=p.lat;el('newLon').value=p.lon;
    el('locationStatus').textContent='Review the selected place and save it to monitoring.';
    el('addLocation').scrollIntoView({behavior:'smooth'});
  };
  el('placeSearchForm').onsubmit=async e=>{
    e.preventDefault();
    const button=e.currentTarget.querySelector('button'), query=el('placeQuery').value.trim();
    if(query.length<2) return;
    button.disabled=true;el('searchStatus').textContent='Searching India…';el('searchResults').innerHTML='';
    el('placeDetails').hidden=true;previewPlace=null;previewVersion++;
    if(previewMarker){previewMarker.remove();previewMarker=null;}
    try{
      let data=await api('/api/search?q='+encodeURIComponent(query));
      if(data.warning){
        try{
          const online=await browserPlaceSearch(query);
          data={results:[...(data.results||[]),...online.filter(p=>!(data.results||[]).some(l=>samePlace(l,p)))].slice(0,10)};
        }catch{}
      }
      searchResults=data.results||[];
      el('searchStatus').textContent=(searchResults.length?searchResults.length+' result(s). Select a location.':'No matching locations found.')+(data.warning?' '+data.warning:'');
      el('searchResults').innerHTML=searchResults.map((p,i)=>'<button type="button" class="location" data-result="'+i+'"><span class="location-main"><b>'+esc(p.name)+'</b><small>'+esc(p.area)+' · '+p.lat.toFixed(4)+', '+p.lon.toFixed(4)+'</small></span><span>Select</span></button>').join('');
      el('searchResults').querySelectorAll('button').forEach(b=>b.onclick=()=>{
        const p=searchResults[Number(b.dataset.result)];
        showPlace(p);picking=false;el('placeDetails').scrollIntoView({behavior:'smooth',block:'nearest'});
      });
      if(searchResults.length) showPlace(searchResults[0]);
    }catch(error){el('searchStatus').textContent=error.message;}
    finally{button.disabled=false;}
  };
  el('pickLocation').onclick=()=>{
    if(!map){el('locationStatus').textContent='Map unavailable. Enter latitude and longitude manually.';return;}
    picking=true;el('locationStatus').textContent='Click a point on the street map.';
    el('streetMap').scrollIntoView({behavior:'smooth',block:'center'});
  };
  el('locationForm').onsubmit=async e=>{
    e.preventDefault();
    const form=e.currentTarget;
    const input={name:el('newName').value.trim(),area:el('newArea').value.trim(),lat:Number(el('newLat').value),lon:Number(el('newLon').value)};
    const button=form.querySelector('[type="submit"]');button.disabled=true;
    try{
      await api('/api/locations',{method:'POST',body:JSON.stringify(input)});
      const base=await api('/api/locations');locations=base.locations;
      const index=locations.findIndex(l=>l.name===input.name);if(index>=0) choose(index);
      form.reset();picking=false;if(pickMarker){pickMarker.remove();pickMarker=null;}
      await refresh();el('locationStatus').textContent='Location saved. Select it in the list to submit an observation.';
    } catch(error){el('locationStatus').textContent=error.message;}
    finally{button.disabled=false;}
  };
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
  function fillReportPlace(p){
    if(!p) return;
    el('reportSite').value=p.name;el('reportArea').value=p.area;
    el('reportCity').value=p.city||p.area.split(',')[0];
    el('reportLat').value=p.lat;el('reportLon').value=p.lon;
    el('response').scrollIntoView({behavior:'smooth'});
  }
  if(el('reportPlace')) el('reportPlace').onclick=()=>fillReportPlace(previewPlace);
  if(el('useSelectedReport')) el('useSelectedReport').onclick=()=>fillReportPlace(locations[selected]);
  if(el('liveReportForm')) el('liveReportForm').onsubmit=async e=>{
    e.preventDefault();
    const button=e.currentTarget.querySelector('button[type="submit"], button:not([type])');button.disabled=true;
    try {
      const report=await api('/api/reports',{method:'POST',body:JSON.stringify({
        site:el('reportSite').value.trim(),area:el('reportArea').value.trim(),city:el('reportCity').value.trim(),
        lat:Number(el('reportLat').value),lon:Number(el('reportLon').value),
        severity:el('severity').value,notes:el('notes').value
      })});
      el('reportStatus').textContent='Submitted. Reference '+report.id;el('notes').value='';
      el('trackId').value=report.id;trackedId=report.id;showTracking(report);
      await loadWorkspace();el('trackingResult').scrollIntoView({behavior:'smooth',block:'center'});
    } catch(error){el('reportStatus').textContent=error.message;}
    finally{button.disabled=false;}
  };
  if(el('trackForm')) el('trackForm').onsubmit=e=>{
    e.preventDefault();trackReport(el('trackId').value.trim());
  };
  if(el('caseFilter')) el('caseFilter').onchange=()=>renderCases(true);
  if(el('caseCityFilter')) el('caseCityFilter').onchange=()=>renderCases(true);
  el('refresh').onclick=refresh;
  setupMap();refresh();loadWorkspace().catch(()=>{el('reportList').textContent='Reports unavailable.';});
  setInterval(()=>{refresh();loadWorkspace().catch(()=>{});},600000);
  setInterval(()=>{loadWorkspace().catch(()=>{});if(trackedId) trackReport(trackedId,true);},15000);
})();
