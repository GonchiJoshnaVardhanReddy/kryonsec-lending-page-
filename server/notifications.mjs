import {escapeXML} from '../card-art.js';
import {deliverEmail} from './email-transport.mjs';
import {emailConfigured,sendDecisionEmail} from './decision-emails.mjs';
const now=()=>Math.floor(Date.now()/1000);
export function receiptEmail(row){
 const name=String(row.name||'there').replace(/[\r\n\t]+/g,' ').trim();
 const feedback=row.kind==='feedback';
 const subject=feedback?'Thank you for your KryonSec feedback':'We received your KryonSec beta application';
 const lines=[`Hi ${name},`,feedback?'Thank you for sharing your feedback on KryonSec. Your submission has been saved for the founder to review.':'Thank you for applying to the free KryonSec professional beta. We’ve received your application and will review your testing plans.',feedback?'Your time and observations help us improve the tool for everyone. We’ll follow up if we need more detail.':'This email confirms receipt, not approval. We’ll email you when an approval or rejection decision is made; you can also check your dashboard.', 'Your dashboard: https://kryonsec.in/dashboard', 'Thank you for being part of the journey.\nJoshna Vardhan Reddy\nFounder, RahaSec\nKryonSec by RahaSec','This is a service update, not a marketing subscription.'];
 return {from:'KryonSec by RahaSec <beta@kryonsec.in>',to:[row.recipient],reply_to:'hello@rahasec.com',subject,text:lines.join('\n\n'),html:`<!doctype html><html lang="en"><body style="margin:0;background:#f5f3ee;color:#20221f;font-family:Arial,sans-serif"><main style="max-width:600px;margin:32px auto;background:white;padding:32px;border-radius:16px"><p style="letter-spacing:2px">KRYONSEC <span style="color:#666">BY RAHASEC</span></p><h1>${feedback?'Feedback received. Thank you.':'Your application is with us.'}</h1>${lines.map(s=>'<p style="line-height:1.65">'+escapeXML(s).replace(/\n/g,'<br>')+'</p>').join('')}<p><a href="https://kryonsec.in/dashboard" style="background:#20221f;color:white;padding:14px 20px;display:inline-block;border-radius:8px;text-decoration:none">Open your dashboard</a></p></main></body></html>`};
}
export async function notificationState(db,id){return db.prepare('SELECT id,kind,state,attempts,updated,error FROM portal_notifications WHERE id=?').bind(id).first();}
export async function sendNotification(env,id){
 const db=env.KRYONSEC_DB,row=await db.prepare('SELECT * FROM portal_notifications WHERE id=?').bind(id).first();
 if(!row)return {state:'not_applicable'};
 if(['sent','cancelled','review_required'].includes(row.state)||!emailConfigured(env))return notificationState(db,id);
 if(row.first_attempt&&now()-row.first_attempt>23*3600){await db.prepare("UPDATE portal_notifications SET state='review_required',error='Check provider delivery logs before any further attempt.',updated=? WHERE id=? AND state<>'sent'").bind(now(),id).run();return notificationState(db,id);}
 const payload=row.payload||JSON.stringify(receiptEmail(row));
 const claimed=await db.prepare("UPDATE portal_notifications SET state='sending',attempts=attempts+1,first_attempt=COALESCE(first_attempt,?),updated=?,payload=COALESCE(payload,?),error=NULL WHERE id=? AND attempts<5 AND (state='pending' OR (state='failed' AND updated<=?) OR (state='sending' AND updated<=?)) RETURNING payload").bind(now(),now(),payload,id,now()-30,now()-60).first();
 if(!claimed)return notificationState(db,id);
 try{
  const result=await deliverEmail(env,claimed.payload,'notification/'+id);
  if(result.deferred){await db.prepare("UPDATE portal_notifications SET state='pending',attempts=attempts-1,first_attempt=?,error=?,updated=? WHERE id=? AND state='sending'").bind(row.first_attempt,result.error,now(),id).run();}
  else await db.prepare("UPDATE portal_notifications SET state='sent',provider_id=?,updated=?,error=NULL WHERE id=?").bind(result.id,now(),id).run();
 }catch{await db.prepare("UPDATE portal_notifications SET state=CASE WHEN attempts>=5 THEN 'review_required' ELSE 'failed' END,error=CASE WHEN attempts>=5 THEN 'Five attempts were not confirmed. Check the provider log before sending again.' ELSE 'Delivery was not confirmed. A retry is scheduled.' END,updated=? WHERE id=? AND state='sending'").bind(now(),id).run();}
 return notificationState(db,id);
}
export async function drainEmails(env){
 const db=env.KRYONSEC_DB;
 if(!emailConfigured(env))return {configured:false,processed:0};
 // Bounded batches and backoff; safe to invoke concurrently thanks to row claims.
 const due=await db.prepare("SELECT 'decision' AS kind,application_id AS id,version,created FROM portal_decision_emails WHERE state IN ('pending','failed','sending') AND attempts<5 AND updated<=? UNION ALL SELECT 'notification' AS kind,id,0 AS version,created FROM portal_notifications WHERE state IN ('pending','failed','sending') AND attempts<5 AND updated<=? ORDER BY created LIMIT 3").bind(now()-900,now()-900).all();
 const states=[];for(const job of due.results){const r=job.kind==='decision'?await sendDecisionEmail(env,job.id,job.version):await sendNotification(env,job.id);states.push(r?.state);}
 await db.prepare('DELETE FROM portal_email_budget WHERE created<?').bind(now()-32*86400).run();
 return {configured:true,processed:states.length,states};
}
