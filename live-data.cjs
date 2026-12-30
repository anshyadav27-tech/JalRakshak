const locations=[
  {name:'Minto Bridge',area:'Central Delhi',lat:28.6316,lon:77.2203},
  {name:'ITO Crossing',area:'Central Delhi',lat:28.6289,lon:77.2495},
  {name:'Maharani Bagh',area:'South Delhi',lat:28.5686,lon:77.2527},
  {name:'Azadpur',area:'North Delhi',lat:28.7073,lon:77.1787},
  {name:'Dwarka Mor',area:'West Delhi',lat:28.6195,lon:77.0330},
  {name:'Akshardham',area:'East Delhi',lat:28.6127,lon:77.2773}
];
function screening(rain,condition){
  if(!condition||!Number.isFinite(rain)) return null;
  const excess=Math.max(0,rain-condition.capacity);
  const parts={
    rainfall:Math.min(1,excess/40),
    elevation:Math.min(1,condition.depression/0.5),
    history:condition.events/condition.storms
  };
  const score=Math.round(100*(.60*parts.rainfall+.25*parts.elevation+.15*parts.history));
  return {score,level:score>=70?'High':score>=35?'Medium':'Low',excess,parts};
}
let cached=null, cachedAt=0, pending=null;
async function forecast(){
  if(cached && Date.now()-cachedAt<600000) return cached;
  if(pending) return pending;
  pending=(async()=>{
    const url=new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude',locations.map(l=>l.lat).join(','));
    url.searchParams.set('longitude',locations.map(l=>l.lon).join(','));
    url.searchParams.set('hourly','precipitation,temperature_2m');
    url.searchParams.set('forecast_hours','6');
    url.searchParams.set('timeformat','unixtime');
    const response=await fetch(url,{signal:AbortSignal.timeout(15000)});
    if(!response.ok) throw Error('Weather provider unavailable');
    const data=await response.json();
    const series=Array.isArray(data)?data:[data];
    if(series.length!==locations.length) throw Error('Unexpected weather response');
    cached=series.map((s,i)=>({
      ...locations[i],
      hourly:(s.hourly?.time||[]).map((time,j)=>({time:time*1000,rain:s.hourly.precipitation?.[j],temperature:s.hourly.temperature_2m?.[j]}))
    }));
    cachedAt=Date.now();
    return cached;
  })();
  try{return await pending;}finally{pending=null;}
}
function validCondition(c){
  return c && [c.capacity,c.depression,c.events,c.storms].every(Number.isFinite)
    && c.capacity>=0&&c.capacity<=300&&c.depression>=0&&c.depression<=5
    && Number.isInteger(c.events)&&Number.isInteger(c.storms)&&c.storms>0&&c.storms<=10000&&c.events>=0&&c.events<=c.storms;
}
module.exports={locations,screening,forecast,validCondition,forecastTime:()=>new Date(cachedAt).toISOString()};
