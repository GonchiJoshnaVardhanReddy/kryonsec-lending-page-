const now=()=>Math.floor(Date.now()/1000);
export async function deliverEmail(env,payload,key){
 // Count every provider attempt conservatively; never refund an uncertain send.
 try{await env.KRYONSEC_DB.prepare('INSERT INTO portal_email_budget(id,created) VALUES(?,?)').bind(crypto.randomUUID(),now()).run();}
 catch(e){if(String(e).includes('EMAIL_QUOTA_REACHED'))return {deferred:true,error:'Free-plan email limit reached. Delivery will retry automatically.'};throw e;}
 const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.KRYONSEC_RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':key},body:payload,signal:AbortSignal.timeout(12000)});
 // Provider quotas remain the final guard for usage from other apps/inbound mail.
 if(response.status===429)return {deferred:true,error:'Email provider limit reached. Delivery will retry automatically.'};
 if(!response.ok)throw Error('Email provider did not accept the message.');
 const result=await response.json();if(typeof result.id!=='string'||!result.id)throw Error('Email provider did not confirm the message.');
 return {id:result.id};
}
export async function budgetUsage(db){const t=now();return db.prepare('SELECT sum(CASE WHEN created>? THEN 1 ELSE 0 END) AS daily,count(*) AS monthly FROM portal_email_budget WHERE created>?').bind(t-86400,t-2678400).first();}
