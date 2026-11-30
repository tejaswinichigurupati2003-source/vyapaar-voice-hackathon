import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {projectRoot,saveEnvironment,readEnvironment} from './env-file.js';

if(process.platform!=='win32'||process.arch!=='x64')throw new Error('This download helper currently supports Windows x64. Install cloudflared manually on other platforms.');
const toolsDir=path.join(projectRoot,'.local','tools'),binary=path.join(toolsDir,'cloudflared.exe');
await fs.mkdir(toolsDir,{recursive:true});
try{await fs.access(binary);}catch{
  console.log('Downloading Cloudflare’s official tunnel client…');
  const response=await fetch('https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe');
  if(!response.ok)throw new Error('Could not download cloudflared.');
  await fs.writeFile(binary,Buffer.from(await response.arrayBuffer()));
}
const env=await readEnvironment(),appPort=Number(env.PORT)||3100,bridgePort=3102;
// Publish the judge landing page, isolated guest demo, signed webhooks, and
// token-protected audio. Connected workspaces and setup remain private.
const bridge=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://127.0.0.1').pathname;
  const demoRoute=(['GET','HEAD'].includes(req.method)&&['/','/demo','/demo/','/demo/styles.css','/demo/app.js','/demo/api/config','/demo/api/auth/me','/demo/api/state'].includes(pathname))||(req.method==='POST'&&['/demo/api/interpret','/demo/api/confirm','/demo/api/demo/reset'].includes(pathname));
  const permitted=demoRoute||(req.method==='POST'&&/^\/webhooks\/twilio\/(whatsapp|status)$/.test(pathname))||(['GET','HEAD'].includes(req.method)&&/^\/media\/whatsapp\/[a-f0-9-]{36}\/[a-f0-9]{64}\/reply\.ogg$/i.test(pathname));
  if(!permitted){res.writeHead(404);return res.end();}
  if(pathname==='/') {
    res.setHeader('Content-Security-Policy',"frame-ancestors 'self'");
  }
  const upstream=http.request({host:'127.0.0.1',port:appPort,path:req.url,method:req.method,headers:{...req.headers,host:`127.0.0.1:${appPort}`}},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res);});
  upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});req.pipe(upstream);
});
await new Promise(resolve=>bridge.listen(bridgePort,'127.0.0.1',resolve));
const child=spawn(binary,['tunnel','--url',`http://127.0.0.1:${bridgePort}`,'--no-autoupdate'],{windowsHide:true,stdio:['ignore','pipe','pipe']});
let saved=false;
const observe=async chunk=>{
  const match=chunk.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if(match&&!saved){saved=true;await saveEnvironment({PUBLIC_BASE_URL:match[0]});console.log(`Public origin: ${match[0]}`);console.log(`Judge demo: ${match[0]}/demo/`);console.log(`Incoming URL: ${match[0]}/webhooks/twilio/whatsapp`);console.log('Guest demo, webhooks, and signed audio links are public. Workspaces and setup remain private. Keep this process running.');}
};
child.stdout.on('data',chunk=>observe(chunk).catch(()=>console.error('Could not save tunnel configuration.')));child.stderr.on('data',chunk=>observe(chunk).catch(()=>console.error('Could not save tunnel configuration.')));
child.on('exit',code=>{bridge.close();console.log(`Tunnel stopped (${code}).`);});
const stop=()=>{child.kill();bridge.close();};process.on('SIGTERM',stop);process.on('SIGINT',stop);
