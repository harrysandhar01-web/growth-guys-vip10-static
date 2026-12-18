// One service per dedicated cloud desktop, isolated from the GitHub controller.
import https from 'node:https';
import fs from 'node:fs';
import net from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export async function serve({chromium, profile, token, key, cert, port, host, fixture=false}) {
  if (!['vip10','growth10'].includes(profile) || !/^[a-f0-9]{64}$/.test(token || ''))
    throw Error('dedicated_profile_and_random_256_bit_token_required');
  if (fixture && (host!=='127.0.0.1' || port!==0)) throw Error('loopback_test_service_required');
  const backend = await chromium.launchServer({host:'127.0.0.1',headless:false,chromiumSandbox:!fixture});
  const target = new URL(backend.wsEndpoint());
  const secret = Buffer.from('Bearer ' + token);
  let active = false;
  const server = https.createServer({key,cert,minVersion:'TLSv1.2'}, (_,res)=>res.writeHead(404).end());
  server.on('upgrade',(req,socket,head)=>{
    const presented = Buffer.from(req.headers.authorization || '');
    if (req.method !== 'GET' || req.url !== '/'+profile || req.headers.origin || req.headers.upgrade?.toLowerCase() !== 'websocket'
      || !/^[a-zA-Z0-9+/]{22}==$/.test(req.headers['sec-websocket-key'] || '')
      || presented.length !== secret.length || !timingSafeEqual(presented,secret)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    if (active) { socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n'); return; }
    active = true;
    const upstream = net.connect(Number(target.port),'127.0.0.1');
    const expire = setTimeout(()=>socket.destroy(), 25*60*1000);
    socket.on('error',()=>socket.destroy());
    socket.on('close',()=>{clearTimeout(expire);upstream.destroy();active=false;});
    upstream.on('error',()=>socket.destroy());
    upstream.on('close',()=>socket.destroy());
    upstream.once('connect',()=>{
      // Never forward the credential, arbitrary client headers or a client-selected route.
      upstream.write(['GET '+target.pathname+' HTTP/1.1','Host: '+target.host,'Connection: Upgrade',
        'Upgrade: websocket','Sec-WebSocket-Version: 13','Sec-WebSocket-Key: '+req.headers['sec-websocket-key'],'',''].join('\r\n'));
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
  });
  backend.on('close',()=>server.close());
  try {
    await new Promise((resolve,reject)=>server.once('error',reject).listen(port,host,resolve));
    return {server,backend};
  } catch (error) { await backend.close(); throw error; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {chromium} = await import('playwright');
  const e=process.env;
  const {backend} = await serve({chromium,profile:e.BROWSER_PROFILE,port:Number(e.BROWSER_PORT || 9443),
    host:e.BROWSER_BIND || '127.0.0.1',token:fs.readFileSync(e.BROWSER_TOKEN_FILE,'utf8').trim(),
    key:fs.readFileSync(e.BROWSER_KEY_FILE),cert:fs.readFileSync(e.BROWSER_CERT_FILE)});
  backend.on('close',()=>{process.exitCode=1;});
  console.log('Dedicated headed Playwright browser listening for '+e.BROWSER_PROFILE);
}
