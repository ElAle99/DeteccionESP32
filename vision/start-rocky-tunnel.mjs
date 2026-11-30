import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'

const key=process.env.SMARTACCESS_ROCKY_SSH_KEY??'.test-runtime/rocky-smartaccess-network'
const port=process.env.SMARTACCESS_VISION_HEALTH_PORT??'8012'
if(!existsSync(key))throw Error('Configura la ruta de la clave SSH autorizada.')
if(!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535)throw Error('Puerto de diagnostico invalido.')
if((process.env.SMARTACCESS_VISION_TOKEN?.length??0)<32)throw Error('Falta el secreto del procesador.')
const transport=spawn('ssh',['-i',key,'-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o','ExitOnForwardFailure=yes',
 '-o','ServerAliveInterval=30','-N','-L','127.0.0.1:39003:172.16.1.203:3001','Administrador@172.16.1.203'],{stdio:'inherit'})
const target='http://127.0.0.1:39003'
let worker
let stopping=false
function stop(){
 if(stopping)return
 stopping=true
 worker?.kill()
 transport.kill()
}
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,stop)
transport.once('error',error=>{console.error(error.message);process.exitCode=1;stop()})
transport.once('exit',code=>{if(!stopping)process.exitCode=code||1;stop()})
for(let attempt=0;attempt<25&&!stopping;attempt++){
 try{
  const response=await fetch(target+'/api/vision-worker/config',{headers:{Authorization:'Bearer '+process.env.SMARTACCESS_VISION_TOKEN},
   signal:AbortSignal.timeout(1000)})
  if(response.ok){
   const python=process.platform==='win32'?'vision/.venv/Scripts/python.exe':'vision/.venv/bin/python'
   worker=spawn(python,['-m','uvicorn','service:app','--app-dir','vision','--host','127.0.0.1','--port',port],
    {stdio:'inherit',env:{...process.env,SMARTACCESS_VISION_BACKEND:target,SMARTACCESS_VISION_OUTBOX:'.test-runtime/rocky-official-outbox.sqlite3'}})
   worker.once('error',error=>{console.error(error.message);process.exitCode=1;stop()})
   worker.once('exit',code=>{if(!stopping)process.exitCode=code||1;stop()})
   break
  }
  if(response.status===401){console.error('La credencial del procesador fue rechazada.');break}
 }catch{}
 await new Promise(resolve=>setTimeout(resolve,500))
}
if(!worker){process.exitCode=1;stop();throw Error('No se pudo iniciar el procesador mediante el tunel.')}
