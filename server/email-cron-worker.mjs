// Dedicated scheduler only: no public mail-sending interface or API key.
export default {
 async scheduled(event,env){
  const response=await fetch('https://kryonsec.in/api/portal/internal/email-drain',{method:'POST',headers:{'X-Kryonsec-Cron-Secret':env.CRON_SECRET},signal:AbortSignal.timeout(50000)});
  if(!response.ok)throw Error('Email queue drain failed: '+response.status);
 },
 fetch(){return new Response('Not found',{status:404});}
};
