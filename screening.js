(function(root){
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
  if(typeof module!=='undefined'&&module.exports) module.exports={screening};
  else root.JalScreening={screening};
})(globalThis);
