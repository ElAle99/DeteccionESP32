import {spawn} from 'node:child_process'
const backend=new URL(process.env.SMARTACCESS_VISION_BACKEND??'http://172.16.1.203:3001')
const lab=backend.protocol==='http:'&&backend.hostname==='172.16.1.203'&&process.env.SMARTACCESS_VISION_ALLOW_LAB_HTTP==='1'
if(backend.protocol!=='https:'&&!lab||backend.username||backend.password||backend.pathname!=='/'||backend.search||backend.hash)
 throw Error('Configura una URL HTTPS de Rocky o habilita explícitamente la prueba HTTP en 172.16.1.203.')
if((process.env.SMARTACCESS_VISION_TOKEN?.length??0)<32)throw Error('Configura el secreto compartido del procesador.')
const python=process.platform==='win32'?'vision/.venv/Scripts/python.exe':'vision/.venv/bin/python'
const port=process.env.SMARTACCESS_VISION_HEALTH_PORT??'8010'
if(!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535)throw Error('Puerto local de salud invalido.')
const child=spawn(python,['-m','uvicorn','service:app','--app-dir','vision','--host','127.0.0.1','--port',port],
 {stdio:'inherit',env:{...process.env,SMARTACCESS_VISION_BACKEND:backend.origin}})
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>child.kill(signal))
child.on('error',error=>{console.error(error.message);process.exitCode=1})
child.on('exit',code=>{process.exitCode=code??0})
