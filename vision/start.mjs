import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {pool} from '../backend/src/db.ts'
import {initialize} from '../backend/src/init.ts'

const python=process.platform==='win32'?'vision/.venv/Scripts/python.exe':'vision/.venv/bin/python'
if(!existsSync(python)||!existsSync('vision/yolo11n.pt'))throw Error('Instala primero las dependencias y el modelo de visión.')
if((process.env.SMARTACCESS_VISION_TOKEN?.length??0)<32)throw Error('Define SMARTACCESS_VISION_TOKEN en .env.')
try{await initialize(pool)}finally{await pool?.end()}
const backend=spawn(process.execPath,['backend/src/index.ts'],{stdio:'inherit'})
let vision
let stopping=false
function stop(){
 if(stopping)return
 stopping=true
 vision?.kill()
 backend.kill()
}
for(const name of ['SIGINT','SIGTERM'])process.on(name,stop)
backend.once('exit',code=>{if(!stopping)process.exitCode=code||1;stop()})
const bind=process.env.BIND_HOST??'127.0.0.1'
const host=bind==='0.0.0.0'?'127.0.0.1':bind
const url='http://'+host+':'+(process.env.PORT??3001)
for(let attempt=0;attempt<30&&!stopping;attempt++){
 try{
  const result=await fetch(url+'/api/salud',{signal:AbortSignal.timeout(1000)})
  if(result.ok){
   vision=spawn(python,['-m','uvicorn','service:app','--app-dir','vision','--host','127.0.0.1','--port','8010'],
    {stdio:'inherit',env:{...process.env,SMARTACCESS_VISION_BACKEND:url}})
   vision.once('exit',code=>{if(!stopping)process.exitCode=code||1;stop()})
   break
  }
 }catch{}
 await new Promise(resolve=>setTimeout(resolve,350))
}
if(!vision){process.exitCode=1;stop();throw Error('Express no respondió en '+url)}
