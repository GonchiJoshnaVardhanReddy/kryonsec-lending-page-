import {cardSVG} from './card-art.js';

const TYPES=['video/mp4;codecs=avc1.424028','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'];
export function videoType(){return typeof MediaRecorder==='undefined'?'':TYPES.find(type=>MediaRecorder.isTypeSupported(type))||'';}
async function artwork(card){const image=new Image();image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(cardSVG(card));await image.decode();return image;}
// The same six-second loop is used for the preview and the exported video.
export function drawFrame(ctx,image,seconds){
 const {width,height}=ctx.canvas;ctx.save();ctx.scale(width/1200,height/630);ctx.drawImage(image,0,0,1200,630);
 const phase=seconds/6*Math.PI*2;
 ctx.beginPath();ctx.roundRect(18,18,1164,594,20);ctx.clip();
 const x=-400+(seconds%6)/6*2000,shine=ctx.createLinearGradient(x-180,0,x+180,630);
 shine.addColorStop(0,'rgba(255,225,180,0)');shine.addColorStop(.5,'rgba(255,225,180,.09)');shine.addColorStop(1,'rgba(255,225,180,0)');ctx.fillStyle=shine;ctx.fillRect(18,18,1164,594);
 for(let i=0;i<8;i++){const angle=phase+i*Math.PI/4,r=160+(i%3)*50;const px=1000+Math.cos(angle)*r,py=300+Math.sin(angle)*r;ctx.beginPath();ctx.arc(px,py,2+(i%2),0,Math.PI*2);ctx.fillStyle='rgba(231,190,128,.65)';ctx.shadowBlur=12;ctx.shadowColor='#efbd78';ctx.fill();}
 ctx.restore();
}
export async function animateCard(canvas,card){
 const image=await artwork(card),ctx=canvas.getContext('2d');let frame=0,paused=matchMedia('(prefers-reduced-motion: reduce)').matches,disposed=false;
 const start=performance.now();const render=now=>{if(disposed)return;if(!canvas.isConnected){dispose();return;}if(!paused&&!document.hidden)drawFrame(ctx,image,(now-start)/1000);frame=requestAnimationFrame(render);};
 const dispose=()=>{disposed=true;cancelAnimationFrame(frame);};drawFrame(ctx,image,0);frame=requestAnimationFrame(render);
 return {dispose,get paused(){return paused;},toggle(){paused=!paused;return paused;}};
}
export async function exportVideo(card,onProgress){
 const mimeType=videoType();if(!mimeType||!HTMLCanvasElement.prototype.captureStream)throw Error('Video export is unavailable in this browser. Try current Chrome, Edge or Firefox, or download PNG.');
 const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=630;const ctx=canvas.getContext('2d'),image=await artwork(card);drawFrame(ctx,image,0);
 const stream=canvas.captureStream(30);let recorder,timer,frame;const chunks=[];
 try{return await new Promise((resolve,reject)=>{
 recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:5000000});
 const fail=message=>{reject(Error(message));};
 recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onerror=()=>fail('Video recording failed. Please try again.');
 recorder.onstop=()=>{const blob=new Blob(chunks,{type:recorder.mimeType});if(!blob.size)return fail('The video was empty. Please try again.');resolve({blob,extension:mimeType.startsWith('video/mp4')?'mp4':'webm'});};
 recorder.start();const start=performance.now();
 const tick=now=>{if(document.hidden){fail('Keep this tab visible while recording your card, then try again.');return;}const elapsed=(now-start)/1000;drawFrame(ctx,image,Math.min(elapsed,6));onProgress(Math.min(100,Math.round(elapsed/6*100)));if(elapsed>=6){recorder.stop();return;}frame=requestAnimationFrame(tick);};frame=requestAnimationFrame(tick);timer=setTimeout(()=>fail('Recording timed out. Keep this tab visible and try again.'),15000);
 });}finally{clearTimeout(timer);cancelAnimationFrame(frame);if(recorder?.state==='recording')recorder.stop();stream.getTracks().forEach(track=>track.stop());}
}
export function downloadCard(blob,number,extension){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='KryonSec-First50-'+String(number).padStart(3,'0')+'.'+extension;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
