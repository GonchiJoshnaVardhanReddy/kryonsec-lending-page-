// Public distribution only. No session lookup and no request credentials forwarded.
export const WHEEL_SHA256='7f07d2ed7cc728622e024cf4293f4c710ed6db603ce8e4e3cbf62a57c36ab5fa';
export const WHEEL_PATH='/releases/kryonsec-1.3.11-py3-none-any.whl';
export async function publicDownload(request,assets){
 const path=new URL(request.url).pathname;
 if(!['/install','/install.sh','/install.ps1','/api/download'].includes(path))return null;
 if(!['GET','HEAD'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{Allow:'GET, HEAD'}});
 if(path==='/install')return new Response(null,{status:301,headers:{Location:'https://kryonsec.in/install.sh'}});
 const wheel=path==='/api/download';
 // A fresh asset request deliberately carries no cookies, authorization or legacy key.
 const asset=await assets.fetch(new Request(new URL(wheel?WHEEL_PATH:path,request.url),{method:'GET'}));
 if(!asset.ok)return new Response('Release asset unavailable',{status:503,headers:{'Cache-Control':'no-store'}});
 // Never decode scripts as text: PowerShell's UTF-8 BOM and CRLF must survive.
 const bytes=await asset.arrayBuffer();
 const headers={'Content-Type':wheel?'application/octet-stream':path.endsWith('.sh')?'text/x-shellscript; charset=utf-8':'text/plain; charset=utf-8','Content-Length':String(bytes.byteLength),'Cache-Control':'public, max-age=0, must-revalidate, no-transform','X-Content-Type-Options':'nosniff'};
 if(wheel){headers['X-Kryonsec-Wheel-SHA256']=WHEEL_SHA256;headers['Content-Disposition']='attachment; filename="kryonsec-1.3.11-py3-none-any.whl"';}
 return new Response(request.method==='HEAD'?null:bytes,{status:200,headers});
}
