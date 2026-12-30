const locations=[
  {name:'Minto Bridge',area:'Central Delhi',lat:28.6316,lon:77.2203,historical:true},
  {name:'ITO Crossing',area:'Central Delhi',lat:28.6289,lon:77.2495},
  {name:'Maharani Bagh',area:'South Delhi',lat:28.5686,lon:77.2527},
  {name:'Azadpur',area:'North Delhi',lat:28.7073,lon:77.1787},
  {name:'Dwarka Mor',area:'West Delhi',lat:28.6195,lon:77.0330},
  {name:'Akshardham',area:'East Delhi',lat:28.6127,lon:77.2773}
];
// Approximate landmark points from a historical Delhi LG inspection list.
const historicalLocations=[
  {name:'Pul Prahladpur Railway Underpass',area:'South East Delhi',lat:28.499,lon:77.294,historical:true},
  {name:'IP WHO Ring Road stretch',area:'Central Delhi',lat:28.625,lon:77.243,historical:true}
];
const {screening}=require('./screening.js');
const cache=new Map(), pending=new Map(), failures=new Map();
const siteKey=sites=>JSON.stringify(sites.map(s=>[s.name,s.lat,s.lon]));
async function forecast(sites=locations){
  const key=siteKey(sites), entry=cache.get(key);
  if(entry && Date.now()-entry.at<600000) return entry.locations;
  if(failures.has(key)&&Date.now()-failures.get(key)<60000) throw Error('Weather provider retry delayed');
  if(pending.has(key)) return pending.get(key);
  const request=(async()=>{
    const url=new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude',sites.map(l=>l.lat).join(','));
    url.searchParams.set('longitude',sites.map(l=>l.lon).join(','));
    url.searchParams.set('hourly','precipitation,temperature_2m');
    url.searchParams.set('forecast_hours','6');
    url.searchParams.set('timeformat','unixtime');
    const response=await fetch(url,{signal:AbortSignal.timeout(15000)});
    if(!response.ok) throw Error('Open-Meteo HTTP '+response.status);
    const data=await response.json();
    const series=Array.isArray(data)?data:[data];
    if(series.length!==sites.length) throw Error('Unexpected weather response');
    const locations=series.map((s,i)=>({
      ...sites[i],elevation:s.elevation??null,
      hourly:(s.hourly?.time||[]).map((time,j)=>({time:time*1000,rain:s.hourly.precipitation?.[j],temperature:s.hourly.temperature_2m?.[j]}))
    }));
    if(cache.size>=64) cache.delete(cache.keys().next().value);
    cache.set(key,{at:Date.now(),locations});
    failures.delete(key);
    return locations;
  })();
  pending.set(key,request);
  try{return await request;}
  catch(error){
    failures.set(key,Date.now());
    if(failures.size>64) failures.delete(failures.keys().next().value);
    console.warn('Forecast request failed:',error.message,error.cause?.code||'');
    throw error;
  } finally{pending.delete(key);}
}
function validCondition(c){
  return c && [c.capacity,c.depression,c.events,c.storms].every(Number.isFinite)
    && c.capacity>=0&&c.capacity<=300&&c.depression>=0&&c.depression<=5
    && Number.isInteger(c.events)&&Number.isInteger(c.storms)&&c.storms>0&&c.storms<=10000&&c.events>=0&&c.events<=c.storms;
}
module.exports={locations,historicalLocations,screening,forecast,validCondition,forecastTime:(sites=locations)=>new Date(cache.get(siteKey(sites))?.at||0).toISOString()};
