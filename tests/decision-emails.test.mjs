import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {environment,user,owner,request,application} from './helpers.mjs';
import {handle} from '../server/portal.mjs';
import {decisionEmail,sendDecisionEmail} from '../server/decision-emails.mjs';
const row=e=>e._db.prepare('SELECT * FROM portal_applications').get();
const mail=e=>e._db.prepare('SELECT * FROM portal_decision_emails ORDER BY version DESC').get();
async function setup(){const e=environment(),u=await user(e),admin=await owner(e);await handle(request('/api/portal/apply',u,{...application,full_name:'Joshna <script>alert(1)</script>'}),e);return {e,u,admin};}
const decide=(e,admin,status,a=row(e))=>handle(request('/api/portal/admin/decision',admin,{id:a.id,version:a.version,status,message:'Thanks for your detailed testing plan.',note:'PRIVATE SECRET REVIEW NOTE'}),e);
test('approval creates one atomic queued email without credentials; stale requests do not duplicate it',async()=>{
 const {e,admin}=await setup(),a=row(e);assert.equal((await decide(e,admin,'approved')).status,200);
 assert.equal(mail(e).state,'pending');assert.equal(mail(e).recipient,'tester@example.com');assert.equal(mail(e).attempts,0);
 assert.equal((await decide(e,admin,'approved',a)).status,409);assert.equal(e._db.prepare('SELECT count(*) n FROM portal_decision_emails').get().n,1);
 e._db.exec(readFileSync(new URL('../migrations/0005_decision_emails.sql',import.meta.url),'utf8'));assert.equal(e._db.prepare('SELECT count(*) n FROM portal_decision_emails').get().n,1);
});
test('successful approval sends personalized escaped text/HTML, actual edition, no private notes; no resend',async t=>{
 const {e,admin}=await setup();e.KRYONSEC_RESEND_API_KEY='test-secret';let calls=0,payload,key;
 t.mock.method(globalThis,'fetch',async(url,init)=>{calls++;assert.equal(url,'https://api.resend.com/emails');payload=JSON.parse(init.body);key=init.headers['Idempotency-Key'];return Response.json({id:'provider-123'});});
 const result=await (await decide(e,admin,'approved')).json();assert.equal(result.notification.state,'sent');assert.equal(calls,1);
 assert.equal(payload.from,'KryonSec by RahaSec <beta@kryonsec.in>');assert.match(payload.text,/Hi Joshna/);assert.match(payload.text,/#001/);assert.match(payload.text,/completely optional/);assert.match(payload.html,/&lt;script&gt;/);assert.ok(!payload.html.includes('<script>'));assert.ok(!JSON.stringify(payload).includes('PRIVATE SECRET'));assert.match(key,/beta-decision\//);
 assert.equal(e._db.prepare('SELECT published FROM portal_beta_cards').get().published,0);
 await sendDecisionEmail(e,row(e).id,row(e).version);assert.equal(calls,1);
});
test('rejection thanks applicant with explanation but no card/share claim; no fake first-50 ID when exhausted',()=>{
 const r={name:'Alex',recipient:'alex@example.com',message:'This cohort needs different testing experience.',decision:'rejected'};
 const denied=decisionEmail(r,1);assert.match(denied.text,/Hi Alex/);assert.match(denied.text,/different testing experience/);assert.ok(!denied.text.includes('#001'));assert.ok(!denied.text.includes('share your card'));
 const approved=decisionEmail({...r,decision:'approved'},null);assert.match(approved.text,/does not include a numbered card/);assert.ok(!approved.text.includes('#001'));
});
test('failed sends preserve decisions and stable retry payload/key; retry only accepts admin with CSRF',async t=>{
 const {e,u,admin}=await setup();e.KRYONSEC_RESEND_API_KEY='test-secret';const requests=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{requests.push(init);return requests.length===1?new Response('unavailable',{status:503}):Response.json({id:'retry-success'});});
 assert.equal((await decide(e,admin,'rejected')).status,200);assert.equal(row(e).status,'rejected');assert.equal(mail(e).state,'failed');
 const data={id:row(e).id,version:row(e).version},url='/api/portal/admin/email/retry';
 assert.equal((await handle(request(url,u,data),e)).status,403);assert.equal((await handle(request(url,admin,data,{'X-CSRF-Token':'bad'}),e)).status,403);
 await handle(request(url,admin,data),e);assert.equal(requests.length,1);
 e._db.prepare('UPDATE portal_decision_emails SET updated=updated-31').run();
 assert.equal((await (await handle(request(url,admin,data),e)).json()).notification.state,'sent');
 assert.equal(requests[0].body,requests[1].body);assert.equal(requests[0].headers['Idempotency-Key'],requests[1].headers['Idempotency-Key']);
});
test('concurrent delivery attempts send once',async t=>{
 const {e,admin}=await setup();await decide(e,admin,'approved');e.KRYONSEC_RESEND_API_KEY='test-secret';let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({id:'once'});});
 await Promise.all([sendDecisionEmail(e,row(e).id,row(e).version),sendDecisionEmail(e,row(e).id,row(e).version)]);assert.equal(calls,1);
});
test('old unsent approval is cancelled on revocation and cannot be retried',async t=>{
 const {e,admin}=await setup();await decide(e,admin,'approved');const old=mail(e);await decide(e,admin,'revoked');assert.equal(mail(e).state,'cancelled');e.KRYONSEC_RESEND_API_KEY='test-secret';
 t.mock.method(globalThis,'fetch',async()=>{throw Error('must not send');});assert.equal((await sendDecisionEmail(e,old.application_id,old.version)).state,'cancelled');
});
test('uncertain delivery beyond idempotency window requires review, not resend',async t=>{
 const {e,admin}=await setup();await decide(e,admin,'approved');e.KRYONSEC_RESEND_API_KEY='test-secret';
 e._db.prepare("UPDATE portal_decision_emails SET state='sending',attempts=1,first_attempt=1,updated=1").run();
 const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('must not send');});assert.equal((await sendDecisionEmail(e,row(e).id,row(e).version)).state,'review_required');assert.equal(mock.mock.callCount(),0);
});
test('admin sees email status but applicant does not see outbox; deleting application removes email record',async()=>{
 const {e,u,admin}=await setup();await decide(e,admin,'approved');
 const list=await (await handle(request('/api/portal/admin/applications',admin),e)).json();assert.equal(list.email_configured,false);assert.equal(list.applications[0].notification.state,'pending');
 const me=await (await handle(request('/api/portal/me',u),e)).json();assert.equal(me.application.notification,undefined);assert.ok(!JSON.stringify(me).includes('PRIVATE SECRET'));
 e._db.prepare('DELETE FROM portal_applications').run();assert.equal(e._db.prepare('SELECT count(*) n FROM portal_decision_emails').get().n,0);
});

test('application and feedback receipts send once with minimal personal data',async t=>{
 const e=environment(),u=await user(e);e.KRYONSEC_RESEND_API_KEY='test-secret';const messages=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{messages.push(JSON.parse(init.body));return Response.json({id:'message-'+messages.length});});
 assert.equal((await handle(request('/api/portal/apply',u,application),e)).status,201);
 assert.equal(messages.length,1);assert.match(messages[0].subject,/received/);assert.match(messages[0].text,/not approval/);
 assert.equal((await handle(request('/api/portal/apply',u,application),e)).status,409);assert.equal(messages.length,1);
 assert.equal((await handle(request('/api/portal/feedback',u,{category:'bug',message:'PRIVATE sensitive report text for testing.',rating:3}),e)).status,201);
 assert.equal(messages.length,2);assert.match(messages[1].subject,/feedback/);assert.ok(!JSON.stringify(messages[1]).includes('PRIVATE sensitive'));
});
