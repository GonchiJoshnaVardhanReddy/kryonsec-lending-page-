import test from 'node:test';import assert from 'node:assert/strict';
import {environment,user,owner,request,application} from './helpers.mjs';
import {deliverEmail,budgetUsage} from '../server/email-transport.mjs';
import {sendNotification,drainEmails} from '../server/notifications.mjs';
import {handle} from '../server/portal.mjs';
const now=()=>Math.floor(Date.now()/1000);
test('concurrent sends cannot exceed 100 attempts in a rolling day',async t=>{
 const e=environment();let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({id:'ok'});});
 for(let i=0;i<99;i++)e._db.prepare('INSERT INTO portal_email_budget VALUES(?,?)').run('old-'+i,now());
 const results=await Promise.all(Array.from({length:5},(_,i)=>deliverEmail(e,'{}','test-'+i)));
 assert.equal(calls,1);assert.equal(results.filter(r=>r.deferred).length,4);assert.equal((await budgetUsage(e.KRYONSEC_DB)).daily,100);
});
test('monthly cap blocks sends even when daily budget is available',async t=>{
 const e=environment();const insert=e._db.prepare('INSERT INTO portal_email_budget VALUES(?,?)');
 for(let day=30;day>=1;day--)for(let i=0;i<100;i++)insert.run(day+'-'+i,now()-day*86400);
 const m=t.mock.method(globalThis,'fetch',async()=>Response.json({id:'no'}));assert.equal((await deliverEmail(e,'{}','cap')).deferred,true);assert.equal(m.mock.callCount(),0);
});
test('provider throttling leaves receipt queued without exhausting retry attempts',async t=>{
 const e=environment(),u=await user(e);await handle(request('/api/portal/apply',u,application),e);e.KRYONSEC_RESEND_API_KEY='test-key';
 const row=e._db.prepare('SELECT * FROM portal_notifications').get();t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429}));
 const result=await sendNotification(e,row.id);assert.equal(result.state,'pending');assert.equal(result.attempts,0);assert.equal(e._db.prepare('SELECT first_attempt FROM portal_notifications').get().first_attempt,null);
});
test('scheduler authorization is separate from public/session APIs; queues drain after backoff',async t=>{
 const e=environment(),u=await user(e);await handle(request('/api/portal/apply',u,application),e);e.KRYONSEC_RESEND_API_KEY='test';e.KRYONSEC_EMAIL_CRON_SECRET='a-long-test-secret';
 t.mock.method(globalThis,'fetch',async()=>Response.json({id:'automated'}));
 const url='https://kryonsec.in/api/portal/internal/email-drain';
 assert.equal((await handle(new Request(url,{method:'POST'}),e)).status,401);
 assert.equal((await handle(new Request(url),e)).status,405);
 assert.equal((await handle(new Request(url,{method:'POST',headers:{'X-Kryonsec-Cron-Secret':'wrong'}}),e)).status,401);
 e._db.prepare('UPDATE portal_notifications SET updated=updated-901').run();
 const res=await (await handle(new Request(url,{method:'POST',headers:{'X-Kryonsec-Cron-Secret':e.KRYONSEC_EMAIL_CRON_SECRET}}),e)).json();assert.deepEqual(res.states,['sent']);
 assert.equal((await drainEmails(e)).processed,0);
});
test('receipts superseded by decisions are not delivered later; feedback is still acknowledged',async()=>{
 const e=environment(),u=await user(e),admin=await owner(e);await handle(request('/api/portal/apply',u,application),e);const a=e._db.prepare('SELECT * FROM portal_applications').get();
 await handle(request('/api/portal/admin/decision',admin,{id:a.id,version:a.version,status:'approved',message:'Welcome aboard',note:''}),e);
 assert.equal(e._db.prepare("SELECT state FROM portal_notifications WHERE kind='application'").get().state,'cancelled');
 await handle(request('/api/portal/feedback',u,{category:'idea',message:'Please make a keyboard shortcut for reports.',rating:4}),e);
 assert.equal(e._db.prepare("SELECT state FROM portal_notifications WHERE kind='feedback'").get().state,'pending');
 assert.equal((await handle(request('/api/portal/admin/emails',u),e)).status,403);
});
test('failed receipt retries preserve payload and cannot duplicate an accepted message',async t=>{
 const e=environment(),u=await user(e);await handle(request('/api/portal/apply',u,application),e);e.KRYONSEC_RESEND_API_KEY='test';const row=e._db.prepare('SELECT * FROM portal_notifications').get();let calls=0;const bodies=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{bodies.push(init.body);if(++calls===1)throw Error('timeout');return Response.json({id:'ok'});});
 assert.equal((await sendNotification(e,row.id)).state,'failed');e._db.prepare('UPDATE portal_notifications SET updated=updated-31').run();
 assert.equal((await sendNotification(e,row.id)).state,'sent');await sendNotification(e,row.id);assert.equal(calls,2);assert.equal(bodies[0],bodies[1]);
});
test('five unconfirmed attempts require review instead of promising another retry',async t=>{
 const e=environment(),u=await user(e);await handle(request('/api/portal/apply',u,application),e);e.KRYONSEC_RESEND_API_KEY='test';const row=e._db.prepare('SELECT * FROM portal_notifications').get();
 e._db.prepare("UPDATE portal_notifications SET state='failed',attempts=4,first_attempt=?,updated=?").run(now()-100,now()-100);
 const m=t.mock.method(globalThis,'fetch',async()=>{throw Error('unavailable');});const result=await sendNotification(e,row.id);assert.equal(result.state,'review_required');assert.match(result.error,/Five attempts/);await sendNotification(e,row.id);assert.equal(m.mock.callCount(),1);
});
