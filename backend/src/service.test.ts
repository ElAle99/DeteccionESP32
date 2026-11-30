import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import pg from 'pg'
import {PGlite} from '@electric-sql/pglite'
import {io as connect} from 'socket.io-client'
import {initialize} from './init.ts'
import {createService} from './index.ts'
import {hashPassword} from './security.ts'
import {deviceConditions} from './monitor.ts'
import {pollCounter} from './counter-http.ts'

function memoryPool() {
 const db=new PGlite()
 const query=async(sql,args)=>sql.includes(';')&&!args?{rows:await db.exec(sql)}:
  db.query(sql,args).then(result=>({...result,rowCount:result.affectedRows??0}))
 let queue=Promise.resolve()
 async function take(){
  let unlock
  const previous=queue
  queue=new Promise(resolve=>{unlock=resolve})
  await previous
  return unlock
 }
 return {
  query:async(sql,args)=>{const release=await take();try{return await query(sql,args)}finally{release()}},
  connect:async()=>({query,release:await take()}),
  end:()=>db.close()
 }
}

test('API, base PostgreSQL, reglas de aforo, Socket.IO, permisos y reportes', {timeout:45000}, async (t)=>{
 const connectionString=process.env.SMARTACCESS_TEST_DATABASE_URL
 const db=connectionString?new pg.Pool({connectionString}):memoryPool()
 const config={ADMIN_EMAIL:'admin@smartaccess.invalid',ADMIN_PASSWORD:randomBytes(24).toString('hex'),IOT_DEMO_TOKEN:randomBytes(24).toString('hex')}
 t.after(()=>db.end())
 await initialize(db,config)
 let raw={entradas:8,salidas:24}
 const counter=async()=>{if(!raw)throw Error('Sin señal');return raw}
 const workerToken=randomBytes(24).toString('hex')
 const previousWorkerToken=process.env.SMARTACCESS_VISION_TOKEN
 process.env.SMARTACCESS_VISION_TOKEN=workerToken
 const {server,io}=createService(db,{counterReader:counter})
 if(previousWorkerToken===undefined)delete process.env.SMARTACCESS_VISION_TOKEN
 else process.env.SMARTACCESS_VISION_TOKEN=previousWorkerToken
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>new Promise(resolve=>io.close(resolve)))
 const root='http://127.0.0.1:'+server.address().port+'/api/'
 async function request(route,{method='GET',token,body}={}){
  return fetch(root+route,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined})
 }
 const denied=await request('dashboard')
 assert.equal(denied.status,401)
 const login=await request('login',{method:'POST',body:{correo:config.ADMIN_EMAIL,password:config.ADMIN_PASSWORD,recordar:true}})
 assert.equal(login.status,200)
 const {token}=await login.json()
 const socket=connect(root.replace(/\/api\/$/,''),{auth:{token},timeout:2500})
 t.after(()=>socket.disconnect())
 await Promise.race([once(socket,'connect'),once(socket,'connect_error').then(([e])=>Promise.reject(e)),delay(4000).then(()=>{throw Error('Tiempo de espera Socket.IO')})])
 const make=(variable,value,overrides={})=>({sensor_id:'CAM-001',device_id:'ESP32-001',access_id:'PUERTA-001',
  event_id:randomUUID(),variable,value,unit:'personas',timestamp:new Date().toISOString(),source:'simulador',...overrides})
 const sensor=config.IOT_DEMO_TOKEN+':001'
 const reading=make('entradas',3)
 const changed=once(socket,'cambio')
 const push=async body=>request('sensores/lecturas',{method:'POST',token:sensor,body})
 const first=await push(reading)
 assert.equal(first.status,200)
 assert.equal((await first.json()).aforo,3)
 await Promise.race([changed,delay(4000).then(()=>{throw Error('Evento Socket.IO ausente')})])
 const repeated=await push(reading)
 assert.equal((await repeated.json()).duplicates,1)
 const duplicate=make('entradas',1)
 const results=await Promise.all([push(duplicate),push(duplicate)])
 assert.deepEqual((await Promise.all(results.map(result=>result.json()))).map(r=>r.accepted).sort(),[0,1])
 const dashboard=await request('dashboard?edificio=ED-A',{token})
 assert.equal(dashboard.status,200)
 const snapshot=await dashboard.json()
 assert.equal(snapshot.edificios.find(b=>b.id==='ED-A').aforo,4)
 assert.equal(snapshot.stats.summary.entradas,4)
 assert.equal(snapshot.accesos.length,2)
 assert.equal((await (await request('filtros',{token})).json()).accesos.length,3)
 assert.equal((await push(make('entradas',7))).status,422)
 assert.ok((await (await request('alertas',{token})).json()).some(a=>a.clave==='lectura:ESP32-001'))
 await db.query("UPDATE dispositivos SET ultima_comunicacion=now()-interval '1 minute' WHERE id='ESP32-001'")
 assert.equal(await deviceConditions(db),true)
 const offline=await (await request('alertas',{token})).json()
 assert.ok(offline.some(a=>a.clave==='conexion:ESP32-001'&&!a.resuelta))
 assert.ok(offline.some(a=>a.clave==='silencio:ESP32-001'&&!a.resuelta))
 const heartbeat=await push(make('presencia',0,{unit:'booleano'}))
 assert.equal(heartbeat.status,200)
 const restored=await (await request('alertas',{token})).json()
 assert.ok(restored.some(a=>a.clave==='conexion:ESP32-001'&&a.resuelta))
 assert.ok(restored.some(a=>a.clave==='reconexion:ESP32-001'&&a.importancia==='Informativa'))
 const stored=await db.query('SELECT sensor_id FROM lecturas_sensores WHERE event_id=$1',[reading.event_id])
 assert.equal(stored.rows[0].sensor_id,'CAM-001')
 const newBuilding={id:'PRUEBA-FISICA',nombre:'Laboratorio de prueba',descripcion:'Zona ficticia',capacidad:20}
 assert.equal((await request('edificios',{method:'POST',token,body:newBuilding})).status,201)
 assert.equal((await request('accesos',{method:'POST',token,body:{id:'PUERTA-PRUEBA',edificio_id:newBuilding.id,nombre:'Puerta de prueba',ubicacion:'Vestíbulo'}})).status,201)
 const device={id:'FISICO-PRUEBA',acceso_id:'PUERTA-PRUEBA',sensor_id:'SENSOR-PRUEBA',nombre:'Sensor de prueba',
  modelo:'ESP32',tipo:'Cámara',intervalo:1000,token:randomBytes(24).toString('hex')}
 assert.equal((await request('dispositivos',{method:'POST',token,body:{...device,origen:'simulador'}})).status,409)
 assert.equal((await request('dispositivos',{method:'POST',token,body:{...device,origen:'fisico'}})).status,201)
 const physical=(variable,value,unit='personas')=>make(variable,value,{
  device_id:device.id,sensor_id:device.sensor_id,access_id:device.acceso_id,source:'fisico',unit})
 const submitPhysical=(body,credential=device.token)=>request('sensores/lecturas',{method:'POST',token:credential,body})
 const entry=physical('entradas',2)
 assert.equal((await submitPhysical(entry,sensor)).status,401)
 assert.equal((await submitPhysical({...entry,source:'simulador'})).status,422)
 const heartbeatPhysical=await submitPhysical(physical('presencia',0,'booleano'))
 assert.equal(heartbeatPhysical.status,200)
 const heartbeatResult=await heartbeatPhysical.json()
 assert.equal(heartbeatResult.events.length,0)
 assert.equal(heartbeatResult.aforo,0)
 const registeredPhysical=(await (await request('dispositivos',{token})).json()).find(row=>row.id===device.id)
 assert.equal(registeredPhysical.conectado,true)
 assert.equal(registeredPhysical.origen,'fisico')
 const physicalSocket=connect(root.replace(/\/api\/$/,''),{auth:{token},timeout:2500,forceNew:true})
 t.after(()=>physicalSocket.disconnect())
 await Promise.race([once(physicalSocket,'connect'),delay(3000).then(()=>{throw Error('Sin conexión Socket.IO para la prueba física')})])
 const notified=once(physicalSocket,'cambio')
 const physicalResponse=await submitPhysical(entry)
 assert.equal(physicalResponse.status,200)
 assert.equal((await physicalResponse.json()).aforo,2)
 await Promise.race([notified,delay(4000).then(()=>{throw Error('Sin cambio en vivo de dispositivo físico')})])
 assert.equal((await (await submitPhysical(entry)).json()).duplicates,1)
 assert.equal((await (await submitPhysical(physical('salidas',1))).json()).aforo,1)
 const physicalHistory=await (await request('historial?origen=fisico&edificio='+newBuilding.id,{token})).json()
 assert.equal(physicalHistory.total,2)
 assert.ok(physicalHistory.rows.every(event=>event.origen==='fisico'))
 const physicalDashboard=await (await request('dashboard?edificio='+newBuilding.id,{token})).json()
 assert.equal(physicalDashboard.edificios.find(building=>building.id===newBuilding.id).aforo,1)
 assert.equal((await request('dispositivos/'+device.id,{method:'PUT',token,body:{...device,origen:'fisico',activo:false}})).status,200)
 assert.equal((await submitPhysical(physical('entradas',1))).status,403)
 assert.ok((await (await request('auditoria',{token})).json()).some(item=>item.accion.includes(device.id)))
 const updated=await request('edificios/ED-A',{method:'PUT',token,body:{id:'ED-A',nombre:'Edificio A',descripcion:'Prueba',capacidad:5,demostrativo:true}})
 assert.equal(updated.status,200)
 assert.ok((await (await request('alertas',{token})).json()).some(a=>a.clave==='ocupacion:ED-A'))
 assert.equal((await (await push(make('entradas',3))).json()).aforo,7)
 assert.ok((await (await request('alertas',{token})).json()).some(a=>a.clave==='capacidad:ED-A'))
 for(let i=0;i<4;i++)await push(make('salidas',3))
 const occupancy=await db.query("SELECT aforo FROM edificios WHERE id='ED-A'")
 assert.equal(occupancy.rows[0].aforo,0)
 const items=await (await request('historial?tipo=entrada&edificio=ED-A&origen=simulador',{token})).json()
 assert.equal(items.total,3)
 const found=await (await request('historial?buscar=Entrada%20principal&tipo=entrada',{token})).json()
 assert.equal(found.total,3)
 const csv=await request('reportes?formato=csv',{token})
 assert.equal(csv.status,200)
 assert.match(await csv.text(),/Simulador|simulador/)
 const pdf=await request('reportes?formato=pdf',{token})
 assert.equal(pdf.status,200)
 assert.match(Buffer.from(await pdf.arrayBuffer()).subarray(0,8).toString(),/^%PDF/)
 const consultant=randomBytes(18).toString('hex')
 await db.query("INSERT INTO usuarios(nombre,correo,password_hash,rol_id) VALUES ('Prueba','consulta@smartaccess.invalid',$1,'consultor')",[await hashPassword(consultant)])
 const consultantLogin=await request('login',{method:'POST',body:{correo:'consulta@smartaccess.invalid',password:consultant}})
 const consultantToken=(await consultantLogin.json()).token
 assert.equal((await request('estadisticas',{token:consultantToken})).status,200)
 assert.equal((await request('edificios',{token:consultantToken})).status,403)
 assert.equal((await request('historial',{token:consultantToken})).status,403)
 const web=await request('login',{method:'POST',body:{correo:config.ADMIN_EMAIL,password:config.ADMIN_PASSWORD,web:true}})
 assert.equal(web.status,200)
 const {token:jwt}=await web.json()
 const [header,claims,signature]=jwt.split('.')
 assert.equal(JSON.parse(Buffer.from(header,'base64url')).alg,'HS256')
 assert.ok(JSON.parse(Buffer.from(claims,'base64url')).exp>Date.now()/1000)
 assert.equal((await request('perfil',{token:header+'.'+claims+'.'+(signature[0]==='a'?'b':'a')+signature.slice(1)})).status,401)
 assert.equal((await request('login',{method:'POST',body:{correo:config.ADMIN_EMAIL,password:'incorrecta',web:true}})).status,401)
 const calibrate=(body,credential=jwt)=>request('edificios/ED-A/calibracion',{method:'POST',token:credential,body})
 assert.equal((await calibrate({aforo:12,motivo:'Verificación manual en las puertas'},consultantToken)).status,403)
 assert.equal((await calibrate({aforo:12,motivo:'corto'})).status,400)
 const delayed=make('entradas',1,{timestamp:new Date(Date.now()-1000).toISOString()})
 assert.equal((await calibrate({aforo:12,motivo:'Verificación manual en las puertas'})).status,200)
 assert.equal((await (await push(delayed)).json()).aforo,12)
 assert.equal((await db.query('SELECT confirmado FROM eventos_monitoreo WHERE event_id=$1',[delayed.event_id])).rows[0].confirmado,0)
 const maintain=(activo,credential=jwt)=>request('dispositivos/'+device.id+'/mantenimiento',{method:'POST',token:credential,body:{activo,motivo:'Verificación de alimentación'}})
 assert.equal((await maintain(true,consultantToken)).status,403)
 assert.equal((await maintain(true)).status,200)
 const hot=physical('temperatura',80,'°C')
 assert.equal((await submitPhysical(physical('wifi_rssi',-81,'dBm'))).status,200)
 assert.equal((await submitPhysical(hot)).status,200)
 assert.equal((await submitPhysical({...hot,value:170,event_id:randomUUID()})).status,422)
 const activeAlerts=await (await request('alertas',{token:jwt})).json()
 assert.ok(activeAlerts.some(a=>a.clave==='wifi_rssi:'+device.id&&!a.resuelta))
 assert.ok(activeAlerts.some(a=>a.clave==='temperatura:'+device.id&&!a.resuelta))
 const latest=await (await request('sensores/ultimo?sensor=SENSOR-PRUEBA&origen=fisico',{token:jwt})).json()
 assert.ok(latest.rows.some(row=>row.variable==='temperatura'&&row.valor===80))
 const readings=await (await request('sensores/historial?sensor=SENSOR-PRUEBA&ubicacion=Vest%C3%ADbulo&tipo=entrada',{token:jwt})).json()
 assert.equal(readings.total,1)
 assert.equal((await request('sensores/historial?desde=2026-11-30&hasta=2026-11-29',{token:jwt})).status,400)
 const json=await request('reportes?formato=json&sensor=SENSOR-PRUEBA&origen=fisico',{token:jwt})
 assert.equal(json.status,200)
 assert.equal((await json.json()).eventos.length,2)
 const reboot=(confirmado,credential=jwt)=>request('dispositivos/'+device.id+'/reinicio',{method:'POST',token:credential,body:{confirmado}})
 assert.equal((await reboot(true,consultantToken)).status,403)
 assert.equal((await reboot(false)).status,400)
 assert.equal((await reboot(true)).status,409)
 assert.equal((await maintain(false)).status,200)
 const auditTrail=await (await request('auditoria',{token:jwt})).json()
 assert.ok(auditTrail.some(row=>row.accion.includes('Calibró aforo ED-A')))
 assert.ok(auditTrail.some(row=>row.accion.includes('sin canal de comandos')))
 assert.ok(auditTrail.some(row=>row.accion.includes('Paus? '+device.id)))
 await t.test('simulador CLI publica lecturas persistentes y actualiza el dashboard',async(simulation)=>{
  const active=once(socket,'cambio')
  const oldCount=(await db.query("SELECT count(*)::int AS n FROM lecturas_sensores WHERE origen='simulador'")).rows[0].n
  const temp=await mkdtemp(join(tmpdir(),'smartaccess-sim-'))
  simulation.after(()=>rm(temp,{recursive:true,force:true}))
  const file=join(temp,'config.json')
  const defaults=JSON.parse(await readFile(new URL('../../simulator/config/default.json',import.meta.url),'utf8'))
  await writeFile(file,JSON.stringify({...defaults,seed:'actividad-3.6',overflowEvery:2}))
  const child=await promisify(execFile)(process.execPath,['simulator/src/index.ts','--config',file,'--connected','--json','--ticks','2','--url',root.replace(/\/api\/$/,'')],{
   env:{...process.env,IOT_DEMO_TOKEN:config.IOT_DEMO_TOKEN},timeout:15000
  })
  await active
  const lines=child.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  const storedRows=(await db.query("SELECT count(*)::int AS n FROM lecturas_sensores WHERE origen='simulador'")).rows[0].n
  assert.equal(storedRows-oldCount,lines.length)
  const liveMetrics=await (await request('sensores/ultimo?origen=simulador&dispositivo=ESP32-001',{token:jwt})).json()
  assert.ok(liveMetrics.rows.some(row=>row.variable==='fps'))
  const liveState=await (await request('dashboard?origen=simulador&edificio=ED-A',{token:jwt})).json()
  assert.ok(liveState.edificios.find(row=>row.id==='ED-A').aforo>12)
  assert.ok(liveState.dispositivos.some(row=>row.id==='ESP32-001'&&row.conectado))
 })
 await t.test('contador HTTP acumulado, persistencia e interrupciones',async()=>{
  const endpoint='dispositivos/'+device.id+'/contador-http'
  const payload={ip:'172.16.1.81',habilitado:true}
  const edit=body=>request(endpoint,{method:'PUT',token:jwt,body})
  const historyRows=async()=>(await (await request('historial?dispositivo='+device.id+'&origen=fisico',{token:jwt})).json()).rows
  const status=async()=>(await (await request('dispositivos',{token:jwt})).json()).find(row=>row.id===device.id)
  const poll=async()=>{
   const {rows:[registration]}=await db.query('SELECT id,ip_contador,revision_contador FROM dispositivos WHERE id=$1',[device.id])
   await delay(5)
   await pollCounter(db,registration,counter)
  }
  assert.equal((await maintain(true)).status,200)
  assert.equal((await edit({...payload,ip:'127.0.0.1'})).status,400)
  assert.equal((await request(endpoint,{method:'PUT',token:consultantToken,body:payload})).status,403)
  const probe=await request(endpoint+'/prueba',{method:'POST',token:jwt,body:payload})
  assert.deepEqual(await probe.json(),raw)
  const current=(await historyRows()).length
  assert.equal((await edit(payload)).status,200)
  assert.equal((await push(make('entradas',1))).status,423)
  raw={...raw,heap:221616,rssi:-44}
  await poll()
  const {rows:heap}=await db.query("SELECT valor,unidad FROM lecturas_sensores WHERE dispositivo_id=$1 AND variable='heap_reportado'",[device.id])
  assert.ok(heap.some(row=>row.valor===221616&&row.unidad==='bytes'))
  assert.equal((await historyRows()).length,current)
  assert.equal((await status()).contador_salidas,24)
  const nextUpdate=once(socket,'cambio')
  raw={entradas:10,salidas:25}
  // The watcher uses the same read and publishes to existing dashboards.
  await Promise.race([nextUpdate,delay(4000).then(()=>{throw Error('El contador no notificó por Socket.IO')})])
  await poll()
  const events=await historyRows()
  assert.equal(events.length,current+2)
  assert.equal(events.find(row=>row.tipo==='entrada'&&row.aforo===null).confirmado,2)
  assert.equal(events.find(row=>row.tipo==='salida'&&row.aforo===null).confirmado,1)
  await poll()
  assert.equal((await historyRows()).length,current+2)
  const dashboard=await (await request('dashboard',{token:jwt})).json()
  assert.equal(dashboard.edificio,newBuilding.id)
  assert.equal(dashboard.edificios.find(row=>row.id===newBuilding.id).aforo_disponible,false)
  raw=null
  await poll()
  assert.equal((await status()).estado_contador,'desconectado')
  raw={entradas:10,salidas:25}
  await poll()
  assert.equal((await status()).estado_contador,'conectado')
  assert.equal((await historyRows()).length,current+2)
  raw={entradas:0,salidas:0}
  await poll()
  assert.equal((await historyRows()).length,current+2)
  assert.equal((await edit({...payload,habilitado:false})).status,200)
  assert.equal((await status()).estado_contador,'pausado')
  assert.equal((await push(make('entradas',1))).status,200)
 })
 await t.test('visión selecciona una sola fuente y guarda cruces idempotentes',async()=>{
  const body={ip:'172.16.1.81',enabled:true,a:[.1,.5],b:[.9,.5],reverse:false,confidence:.4,fps:8,size:480,objects:false,occupancy:4,reason:'Calibración manual de prueba'}
  assert.equal((await request('vision/'+device.id,{method:'PUT',token:consultantToken,body})).status,403)
  assert.equal((await request('vision/'+device.id,{method:'PUT',token:jwt,body})).status,200)
  assert.equal((await request('vision-worker/config')).status,401)
  const [{config:{generation}}]=await (await request('vision-worker/config',{token:workerToken})).json()
  const pushVision=(body)=>request('vision-worker/'+device.id+'/state',{method:'POST',token:workerToken,body})
  const event={id:randomUUID(),at:new Date().toISOString(),direction:'entrada',confidence:.92,track:randomUUID()}
  const status={generation,runner:randomUUID(),state:'connected',fps:12,processing:8,latency:31,gpu:10,visible:1,engine:'test',detections:[],events:[event]}
  const changed=once(socket,'cambio')
  assert.equal((await pushVision(status)).status,200)
  await Promise.race([changed,delay(2000).then(()=>{throw Error('Sin actualizacion Socket.IO de vision')})])
  assert.equal((await pushVision(status)).status,200)
  const history=(await (await request('historial?origen=fisico&dispositivo='+device.id,{token:jwt})).json()).rows
  assert.equal(history.filter(row=>row.event_id===event.id).length,1)
  assert.equal(history.find(row=>row.event_id===event.id).vision.clase,'persona')
  assert.equal(history.find(row=>row.event_id===event.id).aforo,5)
  const [vision]=await (await request('vision',{token:jwt})).json()
  assert.equal(vision.aforo,5)
  assert.equal((await request('dispositivos/'+device.id+'/contador-http',{method:'PUT',token:jwt,body:{ip:'172.16.1.81',habilitado:true}})).status,409)
  assert.equal((await push(make('entradas',1))).status,423)
  assert.equal((await pushVision({...status,runner:randomUUID()})).status,409)
  assert.equal((await pushVision({...status,state:'offline',events:[]})).status,200)
  assert.equal((await (await request('vision',{token:jwt})).json())[0].aforo,null)
  assert.equal((await request('vision/'+device.id,{method:'PUT',token:jwt,body:{...body,enabled:false}})).status,200)
  assert.equal((await pushVision(status)).status,409)
 })
 assert.equal((await request('logout',{method:'POST',token:jwt})).status,200)
 assert.equal((await request('perfil',{token:jwt})).status,401)
 assert.equal((await request('logout',{method:'POST',token})).status,200)
 assert.equal((await request('perfil',{token})).status,401)
})
