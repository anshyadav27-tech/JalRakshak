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
let cached=null, cachedAt=0, cachedKey='', pending=null, failedAt=0;
async function forecast(sites=locations){
  const key=JSON.stringify(sites.map(s=>[s.name,s.lat,s.lon]));
  if(cached && cachedKey===key && Date.now()-cachedAt<600000) return cached;
  if(failedAt && Date.now()-failedAt<60000) throw Error('Weather provider retry delayed');
  if(pending) {await pending;return forecast(sites);}
  pending=(async()=>{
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
    cached=series.map((s,i)=>({
      ...sites[i],
      hourly:(s.hourly?.time||[]).map((time,j)=>({time:time*1000,rain:s.hourly.precipitation?.[j],temperature:s.hourly.temperature_2m?.[j]}))
    }));
    cachedAt=Date.now();
    cachedKey=key;
    return cached;
  })();
  try{return await pending;}
  catch(error){
    failedAt=Date.now();
    console.warn('Forecast request failed:',error.message,error.cause?.code||'');
    throw error;
  } finally{pending=null;}
}
function validCondition(c){
  return c && [c.capacity,c.depression,c.events,c.storms].every(Number.isFinite)
    && c.capacity>=0&&c.capacity<=300&&c.depression>=0&&c.depression<=5
    && Number.isInteger(c.events)&&Number.isInteger(c.storms)&&c.storms>0&&c.storms<=10000&&c.events>=0&&c.events<=c.storms;
}
module.exports={locations,historicalLocations,screening,forecast,validCondition,forecastTime:()=>new Date(cachedAt).toISOString()};
