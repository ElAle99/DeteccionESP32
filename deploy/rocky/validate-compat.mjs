import assert from 'node:assert/strict'
import {once} from 'node:events'
import {randomBytes,randomUUID} from 'node:crypto'
import pg from 'pg'
import bcrypt from 'bcryptjs'
import {createService} from '../../backend/src/index.ts'

process.env.SMARTACCESS_VISION_TOKEN=randomBytes(32).toString('hex')
const db=new pg.Pool(process.env.SMARTACCESS_COMPAT_DATABASE_URL?{connectionString:process.env.SMARTACCESS_COMPAT_DATABASE_URL}:{host:process.argv[2],database:'smartaccess_restore'})
const {rows:[scope]}=await db.query('SELECT current_database() AS name')
assert.equal(scope.name,'smartaccess_restore')
const {rows:[inventory]}=await db.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")
assert.equal(inventory.n,16)
const password=randomBytes(24).toString('hex')
const email=randomUUID()+'@smartaccess.invalid'
await db.query(`INSERT INTO public.usuarios(nombre,correo,password_hash,rol_id)
 SELECT 'Prueba aislada',$1,$2,id FROM public.roles WHERE nombre='Administrador'`,[email,await bcrypt.hash(password,10)])
const {server,io}=createService(db,{rocky:true})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
let token
async function request(path,method='GET',body,auth=token,status=200){
 const res=await fetch(base+'/api/'+path,{method,headers:{authorization:'Bearer '+auth,'content-type':'application/json'},
  body:body===undefined?undefined:JSON.stringify(body)})
 const raw=await res.text()
 assert.equal(res.status,status,path+' '+(res.ok?'':raw))
 return JSON.parse(raw)
}
try{
 const data=await request('login','POST',{correo:email,password,web:true})
 token=data.token
 assert.equal(data.usuario.rol_id,'administrador')
 for(const path of ['dashboard','filtros','historial','estadisticas','usuarios','roles','reportes?formato=json','auditoria','alertas','sensores/ultimo','vision/status'])
  await request(path)
 const id='CAM-PABLO-001'
 await request('vision/'+id,'PUT',{ip:'172.16.1.81',enabled:true,a:[.1,.5],b:[.9,.5],reverse:false,confidence:.5,fps:8,size:320,objects:false,occupancy:4,reason:'Verificacion aislada'})
 const worker=process.env.SMARTACCESS_VISION_TOKEN
 const config=(await request('vision-worker/config','GET',undefined,worker)).find(row=>row.id===id).config
 const event={id:randomUUID(),at:new Date().toISOString(),direction:'entrada',confidence:.91,track:randomUUID()}
 const state={generation:config.generation,runner:randomUUID(),state:'connected',fps:8,processing:7,latency:100,gpu:12,visible:1,engine:'fixture',motion:true,detections:[],events:[event]}
 await request('vision-worker/'+id+'/state','POST',state,worker)
 await request('vision-worker/'+id+'/state','POST',state,worker)
 const {rows:[check]}=await db.query('SELECT count(*)::int AS n FROM public.eventos_conteo WHERE evento_externo=$1',[event.id])
 assert.equal(check.n,1)
 assert.equal((await request('vision')).find(row=>row.id===id).aforo,5)
 if(process.argv.includes('--camera')){
  await request('vision/'+id,'PUT',{ip:'172.16.1.81',enabled:false,a:[.1,.5],b:[.9,.5],reverse:false,confidence:.5,fps:8,size:320,objects:false})
  await request('dispositivos/'+id+'/contador-http','PUT',{ip:'172.16.1.81',habilitado:true})
  let current
  for(let attempt=0;attempt<8;attempt++){
   await new Promise(resolve=>setTimeout(resolve,1500))
   current=(await request('dispositivos')).find(row=>row.id===id)
   if(current.contador_entradas!==null&&current.contador_salidas!==null)break
  }
  assert.equal(typeof current.contador_entradas,'number')
  assert.equal(typeof current.contador_salidas,'number')
  const {rows:[fresh]}=await db.query(`SELECT count(*)::int AS n FROM public.telemetria_dispositivo t
   JOIN public.dispositivos d ON d.id=t.dispositivo_id WHERE d.codigo=$1 AND t.registrado_en>=now()-interval '20 seconds'`,[id])
  assert.ok(fresh.n>0)
  await request('dispositivos/'+id+'/contador-http','PUT',{ip:'172.16.1.81',habilitado:false})
  console.log('Rocky: contador real HTTP y telemetria persistidos en la copia restaurada.')
 }
 if(process.argv.includes('--admin')){
  const suffix=randomUUID().slice(0,8)
  const siteName='Simulacion aislada '+suffix
  await request('edificios','POST',{nombre:siteName,descripcion:'Prueba',capacidad:30,activo:true,demostrativo:true},token,201)
  const site=(await request('edificios')).find(row=>row.nombre===siteName)
  await request('edificios/'+site.id,'PUT',{nombre:siteName,capacidad:35,activo:true,demostrativo:true})
  const doorName='Puerta '+suffix
  await request('accesos','POST',{nombre:doorName,edificio_id:site.id,activo:true},token,201)
  const door=(await request('accesos')).find(row=>row.nombre===doorName)
  await request('accesos/'+door.id,'PUT',{nombre:doorName,edificio_id:site.id,activo:true})
  const code='SIM-'+suffix, secret=randomBytes(24).toString('hex')
  const device={id:code,nombre:code,modelo:'Simulador',tipo:'prueba',acceso_id:door.id,sensor_id:code,intervalo:1000,origen:'simulador',activo:true,token:secret}
  await request('dispositivos','POST',device,token,201)
  await request('dispositivos/'+code,'PUT',device)
  const row={device_id:code,sensor_id:code,access_id:door.id,event_id:randomUUID(),timestamp:new Date().toISOString(),
   source:'simulador',variable:'entradas',value:2,unit:'personas'}
  const telemetry={...row,event_id:randomUUID(),variable:'wifi_rssi',value:-42,unit:'dBm'}
  assert.equal((await request('sensores/lecturas','POST',[row,telemetry],secret)).accepted,2)
  assert.equal((await request('sensores/lecturas','POST',[row,telemetry],secret)).accepted,0)
  assert.equal((await request('historial?origen=simulador&dispositivo='+code)).rows.length,1)
  assert.equal((await request('historial?origen=fisico&dispositivo='+code)).rows.length,0)
  const user={nombre:'Operador aislado',correo:suffix+'@smartaccess.invalid',rol_id:'operador',activo:true,password}
  await request('usuarios','POST',user,token,201)
  const listed=(await request('usuarios')).find(row=>row.correo===user.correo)
  await request('usuarios/'+listed.id,'PUT',{...user,password:undefined})
  const prior=(await request('roles')).permisos.filter(row=>row.rol_id==='operador')
  await request('roles/operador','PUT',{...Object.fromEntries(prior.map(row=>[row.modulo_id,row.escritura])),SA_VISION:false})
  const operator=(await request('login','POST',{correo:user.correo,password,web:true},null)).token
  await request('usuarios','POST',user,operator,403)
  await request('vision/status','GET',undefined,operator)
  console.log('Rocky: catalogos, usuarios, permisos, simulador idempotente y origen separado.')
 }
 await request('logout','POST')
 await request('perfil','GET',undefined,token,401)
 console.log('Rocky: 16 tablas, login bcrypt, revocacion, dashboard, historial, reporte, calibracion y evento idempotente.')
} finally {
 await new Promise(resolve=>io.close(resolve))
 await db.end()
}
