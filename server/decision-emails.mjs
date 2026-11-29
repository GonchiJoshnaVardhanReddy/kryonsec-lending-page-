import {deliverEmail} from './email-transport.mjs';
import {escapeXML} from '../card-art.js';
const DASHBOARD='https://kryonsec.in/dashboard';
const FROM='KryonSec by RahaSec <beta@kryonsec.in>';
const now=()=>Math.floor(Date.now()/1000);
export const emailConfigured=env=>Boolean(env.KRYONSEC_RESEND_API_KEY);
export function decisionEmail(row,cardNumber){
 const approved=row.decision==='approved';
 const name=String(row.name||'there').replace(/[\r\n\t]+/g,' ').trim();
 const subject=approved?'You’re approved — welcome to the KryonSec beta!':'An update on your KryonSec beta application';
 const paragraphs=[`Hi ${name},`,approved?'Your application for the free KryonSec professional beta has been approved. Welcome aboard!':'Thank you for applying to the KryonSec professional beta. After reviewing your application, we’re unable to offer you a place in this beta cohort.', 'Thank you for taking the time to tell us about yourself and your testing plans.'];
 if(row.message)paragraphs.push(`A note from RahaSec:\n${row.message}`);
 if(approved){
  if(cardNumber){
   const id=String(cardNumber).padStart(3,'0');
   paragraphs.push(`Your First 50 beta tester ID is #${id}. This is your permanent edition number on your KryonSec beta card, not a password or membership key.`,
    'Open your dashboard to choose a display name and download your card. Your card stays private unless you enable its public link.',
    'If you’d like, share your card on LinkedIn, X, or your favourite social platform with #KryonSec and #RahaSec. Sharing is completely optional — your email and application details are never shown on the card.',
    `Caption idea: “I’m KryonSec First 50 beta tester #${id}! Excited to help shape KryonSec by RahaSec. #KryonSec #RahaSec”`);
  }else paragraphs.push('You’re welcome in the beta. The numbered First 50 cards are limited to the first 50 approved accounts; this approval does not include a numbered card.');
  paragraphs.push('Your dashboard has the installer commands and a feedback form. Downloads require no account or membership key. Only test systems you own or have explicit permission to assess.');
 }else paragraphs.push('This decision is about the current beta cohort, not a judgment of your abilities. You can read the decision in your dashboard or contact hello@rahasec.com if you have questions.');
 paragraphs.push(`Your dashboard: ${DASHBOARD}`,approved?'Thanks for helping us build and improve KryonSec. We look forward to your feedback.':'Thanks again for your interest in KryonSec and for considering being part of our early testing community.', 'Joshna Vardhan Reddy\nFounder, RahaSec\nKryonSec by RahaSec', 'This is an update about your beta application, not a marketing subscription.');
 const text=paragraphs.join('\n\n');
 const html=`<!doctype html><html lang="en"><body style="margin:0;background:#f5f3ee;color:#20221f;font-family:Arial,sans-serif"><main style="max-width:600px;margin:32px auto;background:#fff;padding:32px;border-radius:16px"><p style="font-size:14px;letter-spacing:2px">KRYONSEC <span style="color:#666">BY RAHASEC</span></p><h1 style="font-size:28px">${approved?'Welcome to the beta.':'Your application update.'}</h1>${approved&&cardNumber?`<div style="padding:24px;border-radius:16px;background:#251b40;color:#fff"><p>THE FIRST 50 · KRYONSEC BY RAHASEC</p><h2 style="font-size:38px;margin:12px 0">#${String(cardNumber).padStart(3,'0')}</h2><p>${escapeXML(name)}</p><p>Professional beta tester · Your edition number</p></div>`:''}${paragraphs.map(p=>`<p style="font-size:16px;line-height:1.65">${escapeXML(p).replace(/\n/g,'<br>')}</p>`).join('')}<p><a href="${DASHBOARD}" style="display:inline-block;padding:14px 20px;border-radius:8px;background:#20221f;color:white;text-decoration:none">Open your dashboard</a></p></main></body></html>`;
 return {from:FROM,to:[row.recipient],reply_to:'hello@rahasec.com',subject,text,html};
}
export async function emailState(db,id,version){
 return await db.prepare('SELECT state,attempts,updated,error FROM portal_decision_emails WHERE application_id=? AND version=?').bind(id,version).first();
}
export async function sendDecisionEmail(env,id,version){
 const db=env.KRYONSEC_DB;
 const row=await db.prepare('SELECT * FROM portal_decision_emails WHERE application_id=? AND version=?').bind(id,version).first();
 if(!row)return {state:'not_applicable'};
 if(['sent','cancelled','review_required'].includes(row.state))return emailState(db,id,version);
 const current=await db.prepare('SELECT user_id,version,status FROM portal_applications WHERE id=?').bind(id).first();
 if(!current||current.version!==version||current.status!==row.decision){
  await db.prepare("UPDATE portal_decision_emails SET state='cancelled',updated=? WHERE application_id=? AND version=? AND state<>'sent'").bind(now(),id,version).run();return emailState(db,id,version);
 }
 if(!emailConfigured(env))return {...await emailState(db,id,version),configured:false};
 // Never replay an uncertain delivery beyond the provider's 24-hour idempotency window.
 if(row.first_attempt&&now()-row.first_attempt>23*3600){
  await db.prepare("UPDATE portal_decision_emails SET state='review_required',error='Check the provider log before attempting another delivery.',updated=? WHERE application_id=? AND version=? AND state<>'sent'").bind(now(),id,version).run();return emailState(db,id,version);
 }
 if(row.attempts>=5)return {...await emailState(db,id,version),error:'Retry limit reached. Check the provider log.'};
 const card=await db.prepare('SELECT number FROM portal_beta_cards WHERE user_id=?').bind(current.user_id).first();
 const payload=row.payload||JSON.stringify(decisionEmail(row,card?.number));
 const claimed=await db.prepare("UPDATE portal_decision_emails SET state='sending',attempts=attempts+1,first_attempt=COALESCE(first_attempt,?),updated=?,payload=COALESCE(payload,?),error=NULL WHERE application_id=? AND version=? AND EXISTS(SELECT 1 FROM portal_applications a WHERE a.id=portal_decision_emails.application_id AND a.version=portal_decision_emails.version AND a.status=portal_decision_emails.decision) AND attempts<5 AND (state='pending' OR (state='failed' AND updated<=?) OR (state='sending' AND updated<=?)) RETURNING payload").bind(now(),now(),payload,id,version,now()-30,now()-60).first();
 if(!claimed)return emailState(db,id,version);
 try{
  const result=await deliverEmail(env,claimed.payload,`beta-decision/${id}/${version}`);
  if(result.deferred){await db.prepare("UPDATE portal_decision_emails SET state='pending',attempts=attempts-1,first_attempt=?,error=?,updated=? WHERE application_id=? AND version=? AND state='sending'").bind(row.first_attempt,result.error,now(),id,version).run();return emailState(db,id,version);}
  await db.prepare("UPDATE portal_decision_emails SET state='sent',provider_id=?,error=NULL,updated=? WHERE application_id=? AND version=?").bind(result.id,now(),id,version).run();
 }catch{
  // Do not log provider bodies, API credentials, or applicant data.
  await db.prepare("UPDATE portal_decision_emails SET state=CASE WHEN attempts>=5 THEN 'review_required' ELSE 'failed' END,error=CASE WHEN attempts>=5 THEN 'Five attempts were not confirmed. Check the provider log before sending again.' ELSE 'Email was not confirmed by the provider. A retry is scheduled.' END,updated=? WHERE application_id=? AND version=? AND state='sending'").bind(now(),id,version).run();
 }
 return emailState(db,id,version);
}
