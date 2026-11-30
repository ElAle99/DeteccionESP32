import express from 'express'
import {rateLimit} from 'express-rate-limit'
import {randomUUID,timingSafeEqual} from 'node:crypto'
import {z} from 'zod'
import bcrypt from 'bcryptjs'
import PDFDocument from 'pdfkit'
import {installRockyAdmin,roleName} from './rocky-admin.ts'
import {installRockySimulator} from './rocky-simulator.ts'
import {transaction} from './db.ts'
import {digest,secret,verifyPassword,can} from './security.ts'
import {webToken,validWebToken} from './jwt.ts'
import {address,probeFrame,readCounter} from './counter-http.ts'
import {invalid,key} from './monitor.ts'

const aliases={MOD_DASH:['monitoreo','historial','estadisticas','alertas'],MOD_DISP:['dispositivos'],MOD_UBIC:['edificios','accesos'],MOD_REP:['reportes'],MOD_USR:['usuarios'],ISAI_DASH:['monitoreo','historial','estadisticas'],ISAI_USR:['usuarios'],ISAI_INF:['auditoria'],ISAI_ALT:['alertas'],ISAI_REP:['reportes'],SA_VISION:['vision']}
const login=z.object({correo:z.email().max(150),password:z.string().min(1).max(256),recordar:z.boolean().optional(),web:z.boolean().optional()})
const unit=z.number().min(0).max(1)
const settings=z.object({ip:address,enabled:z.boolean(),a:z.tuple([unit,unit]),b:z.tuple([unit,unit]),reverse:z.boolean(),
 confidence:unit.min(.15).max(.95),fps:z.int().min(1).max(20),size:z.union([z.literal(320),z.literal(480),z.literal(640)]),objects:z.boolean(),
 roi:z.tuple([unit,unit,unit,unit]).default([0,0,1,1]),motion:z.number().min(.005).max(.2).default(.025),
 occupancy:z.int().min(0).max(1000000).optional(),reason:z.string().trim().min(10).max(255).optional()})
 .refine(x=>Math.hypot(x.a[0]-x.b[0],x.a[1]-x.b[1])>=.15&&x.roi[0]<x.roi[2]&&x.roi[1]<x.roi[3]&&((x.occupancy===undefined)===(x.reason===undefined)))
const sample=z.object({generation:z.uuid(),runner:z.uuid(),state:z.enum(['connecting','connected','offline','error']),
 fps:z.number().min(0).max(240),processing:z.number().min(0).max(240),latency:z.number().min(0).max(60000),
 gpu:z.number().min(0).max(100).nullable(),visible:z.int().min(0).max(300),engine:z.string().max(80),motion:z.boolean(),
 detections:z.array(z.object({label:z.string().max(60),confidence:unit})).max(30),
 jpeg:z.base64().max(600000).optional(),raw:z.base64().max(600000).optional(),
 events:z.array(z.object({id:z.uuid(),at:z.iso.datetime(),direction:z.enum(['entrada','salida']),confidence:unit,track:z.uuid()})).max(128)})
const source="CASE WHEN e.origen IN ('simulacion','simulador') THEN 'simulador' ELSE 'fisico' END"
const movements=`SELECT e.evento_externo AS event_id,d.codigo AS dispositivo_id,a.id::text AS acceso_id,u.id::text AS edificio_id,
 a.nombre AS acceso,u.nombre AS edificio,e.direccion AS tipo,e.cantidad,e.cantidad AS confirmado,e.ocurrido_en AS fecha,
 ${source} AS origen,e.smartaccess AS vision,(e.smartaccess->>'aforo')::int AS aforo
 FROM public.eventos_conteo e JOIN public.dispositivos d ON d.id=e.dispositivo_id JOIN public.accesos a ON a.id=d.acceso_id
 JOIN public.ubicaciones u ON u.id=a.ubicacion_id`
const buildings=`SELECT id::text AS id,nombre,descripcion,capacidad_maxima AS capacidad,activa AS activo,
 smartaccess_demo AS demostrativo,false AS aforo_disponible,NULL::int AS aforo FROM public.ubicaciones`
const doors=`SELECT a.id::text AS id,a.ubicacion_id::text AS edificio_id,a.nombre,a.activo,u.direccion AS ubicacion,u.nombre AS edificio
 FROM public.accesos a JOIN public.ubicaciones u ON u.id=a.ubicacion_id`
const devices=`SELECT d.codigo AS id,coalesce(c.smartaccess->>'sensor_id',d.codigo) AS sensor_id,d.nombre,d.modelo,d.modelo_camera AS tipo,d.acceso_id::text AS acceso_id,
 a.ubicacion_id::text AS edificio_id,coalesce((c.smartaccess->>'intervalo')::int,1000) AS intervalo,d.ultima_conexion AS ultima_comunicacion,
 d.ultima_conexion>=now()-interval '10 seconds' AS conectado,lower(d.estado)<>'mantenimiento' AS activo,
 coalesce(c.smartaccess->>'origen','fisico') AS origen,coalesce(c.smartaccess->'http'->>'ip',c.smartaccess->'config'->>'ip') AS ip_contador,
 COALESCE((c.smartaccess->'http'->>'habilitado')::boolean,false) AS monitoreo_http,
 (c.smartaccess->'http'->>'entradas')::int AS contador_entradas,(c.smartaccess->'http'->>'salidas')::int AS contador_salidas,
 CASE WHEN c.smartaccess->'http'->>'habilitado'='true' THEN CASE WHEN d.ultima_conexion IS NULL THEN 'sin_comunicacion' WHEN d.ultima_conexion>=now()-interval '10 seconds' THEN 'conectado' ELSE 'desconectado' END END AS estado_contador,
 COALESCE((c.smartaccess->'config'->>'enabled')::boolean,false) AS vision_activa,
 CASE WHEN (c.smartaccess->>'contact')::timestamptz>=now()-interval '8 seconds' THEN (c.smartaccess->>'aforo')::int END AS vision_aforo
 FROM public.dispositivos d JOIN public.accesos a ON a.id=d.acceso_id LEFT JOIN public.configuraciones_dispositivo c ON c.dispositivo_id=d.id`
const audit=(db,user,accion)=>db.query(`INSERT INTO public.auditoria(codigo_accion,usuario_id,entidad,operacion,detalle)
 VALUES ($1,$2,'smartaccess','actividad',jsonb_build_object('accion',$3::text))`,[randomUUID(),user,accion])
const bearer=value=>value?.startsWith('Bearer ')?value.slice(7):''
const csv=value=>'"'+String(value??'').replace(/^([=+@\-])/,"'$1").replaceAll('"','""')+'"'

export function attachRocky(app,io,db,signal){
 const frames=new Map()
 let heartbeat=0
 async function identity(token){
  if(!/^[\w-]{43}$/.test(token)&&!validWebToken(token))return null
  const {rows:[u]}=await db.query(`SELECT u.id,u.nombre,u.correo,r.nombre AS rol FROM public.sesiones_usuario s
   JOIN public.usuarios u ON u.id=s.usuario_id JOIN public.roles r ON r.id=u.rol_id
   WHERE s.token_hash=$1 AND NOT s.revocada AND s.expira_en>now() AND u.activo`,[digest(token)])
  if(!u)return null
  const {rows}=await db.query(`SELECT m.clave,p.puede_crear OR p.puede_editar AS escritura
   FROM public.permisos p JOIN public.modulos m ON m.id=p.modulo_id JOIN public.usuarios u ON u.rol_id=p.rol_id
   WHERE u.id=$1 AND p.puede_ver`,[u.id])
  const permisos={}
  for(const row of rows)for(const alias of aliases[row.clave]??[])permisos[alias]=Boolean(permisos[alias]||row.escritura)
  return {id:u.id,nombre:u.nombre,correo:u.correo,rol_id:roleName(u.rol),permisos,adaptador:'rocky'}
 }
 io.use(async(socket,next)=>{
  try{const user=await identity(String(socket.handshake.auth?.token??'')); if(!user)return next(Error('Acceso denegado'));socket.data.user=user.id;next()}
  catch{next(Error('Servicio no disponible'))}
 })
 app.get('/api/salud',async(_,res)=>{await db.query('SELECT 1');res.json({estado:'activo'})})
 app.post('/api/login',rateLimit({windowMs:60000,limit:12}),async(req,res)=>{
  const data=login.parse(req.body)
  const email=data.correo.toLowerCase()
  const {rows:[u]}=await db.query('SELECT id,password_hash FROM public.usuarios WHERE lower(correo)=$1 AND activo LIMIT 1',[email])
  const hash=u?.password_hash??''
  const valid=/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(hash)?await bcrypt.compare(data.password,hash):
    /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash)?await verifyPassword(data.password,hash):false
  await db.query('INSERT INTO public.intentos_login(usuario_id,correo_intentado,exitoso,motivo) VALUES ($1,$2,$3,$4)',
   [u?.id??null,email,valid,valid?'sesion iniciada':'credenciales invalidas'])
  if(!valid)throw invalid(401,'Credenciales incorrectas.')
  const expires=new Date(Date.now()+(data.recordar&&!data.web?720:12)*3600000)
  const token=data.web?webToken(u.id,expires):secret()
  await db.query('INSERT INTO public.sesiones_usuario(usuario_id,token_hash,expira_en) VALUES ($1,$2,$3)',[u.id,digest(token),expires])
  res.json({token,usuario:await identity(token),vence:expires})
 })
 const worker=(req,_,next)=>{
  const configured=process.env.SMARTACCESS_VISION_TOKEN
  const a=Buffer.from(bearer(req.headers.authorization)),b=Buffer.from(configured??'')
  if(b.length<32||a.length!==b.length||!timingSafeEqual(a,b))return next(invalid(401,'Procesador no autorizado.'))
  heartbeat=Date.now();next()
 }
 app.get('/api/vision-worker/config',worker,async(_,res)=>{
  const {rows}=await db.query(`SELECT d.codigo AS id,c.smartaccess->'config' AS config FROM public.configuraciones_dispositivo c
  JOIN public.dispositivos d ON d.id=c.dispositivo_id JOIN public.accesos a ON a.id=d.acceso_id JOIN public.ubicaciones u ON u.id=a.ubicacion_id
  WHERE c.smartaccess->'config'->>'enabled'='true' AND c.smartaccess->>'origen' IS DISTINCT FROM 'simulador' AND lower(d.estado)<>'mantenimiento' AND a.activo AND u.activa`)
  res.json(rows)
 })
 app.post('/api/vision-worker/:id/state',worker,express.json({limit:'1250kb'}),async(req,res)=>{
  const id=key.parse(req.params.id)
  const {events,jpeg,raw,...state}=sample.parse(req.body)
  await transaction(db,async client=>{
   const {rows:[d]}=await client.query(`SELECT d.id,c.smartaccess,a.activo,u.activa FROM public.dispositivos d
    JOIN public.configuraciones_dispositivo c ON c.dispositivo_id=d.id JOIN public.accesos a ON a.id=d.acceso_id
    JOIN public.ubicaciones u ON u.id=a.ubicacion_id WHERE d.codigo=$1 AND lower(d.estado)<>'mantenimiento' FOR UPDATE OF c`,[id])
   const meta=d?.smartaccess
   if(!d?.activo||!d?.activa||meta?.origen==='simulador'||!meta?.config?.enabled||meta.config.generation!==state.generation)throw invalid(409,'Configuracion cambiada.')
   const recent=Date.now()-Date.parse(meta.contact)<8000
   if(recent&&meta.runner&&meta.runner!==state.runner)throw invalid(409,'Procesador activo.')
   let aforo=(!meta.runner||recent&&meta.runner===state.runner)&&['connected','connecting'].includes(state.state)?meta.aforo??null:null
   for(const event of events){
    if(Date.parse(event.at)>Date.now()+120000||Date.parse(event.at)<Date.now()-7*86400000)throw invalid(422,'Fecha fuera de rango.')
    const next=aforo===null?null:aforo+(event.direction==='entrada'?1:-1)
    const estimate=next!==null&&next<0?null:next
    const result=await client.query(`INSERT INTO public.eventos_conteo(dispositivo_id,evento_externo,direccion,cantidad,confianza,origen,ocurrido_en,smartaccess)
     VALUES($1,$2,$3,1,$4,'smartaccess_vision',$5,$6) ON CONFLICT(evento_externo) DO NOTHING`,
     [d.id,event.id,event.direction,event.confidence,event.at,JSON.stringify({clase:'persona',seguimiento:event.track,confianza:event.confidence,origen:'vision',aforo:estimate})])
    if(result.rowCount)aforo=estimate
   }
   await client.query('UPDATE public.configuraciones_dispositivo SET smartaccess=$2 WHERE dispositivo_id=$1',
    [d.id,JSON.stringify({...meta,aforo,runner:state.runner,contact:new Date().toISOString()})])
   if(state.state==='connected')await client.query('UPDATE public.dispositivos SET ultima_conexion=now() WHERE id=$1',[d.id])
  })
  const previous=frames.get(id)
  const decode=(value,fallback)=>{
   if(!value)return previous?.generation===state.generation?fallback:null
   const binary=Buffer.from(value,'base64')
   return binary[0]===255&&binary[1]===216&&binary.at(-2)===255&&binary.at(-1)===217?binary:null
  }
  frames.set(id,{...state,at:Date.now(),jpeg:decode(jpeg,previous?.jpeg),raw:decode(raw,previous?.raw)})
  if(events.length||previous?.state!==state.state)signal()
  res.json({ok:true})
 })
 installRockySimulator(app,db,signal)
 app.use('/api',async(req,_,next)=>{
  req.user=await identity(bearer(req.headers.authorization))
  if(!req.user)throw invalid(401,'Inicia sesion.')
  next()
 })
 const guard=(module,write=false)=>(req,_,next)=>can(req.user,module,write)?next():next(invalid(403,'Permiso insuficiente.'))
 const admin=(req,_,next)=>req.user.rol_id==='administrador'?next():next(invalid(403,'Se requiere administracion.'))
 installRockyAdmin(app,db,guard,admin,audit,signal)
 app.get('/api/perfil',(req,res)=>res.json(req.user))
 app.post('/api/logout',async(req,res)=>{
  await db.query('UPDATE public.sesiones_usuario SET revocada=true WHERE token_hash=$1',[digest(bearer(req.headers.authorization))])
  for(const socket of io.sockets.sockets.values())if(socket.data.user===req.user.id)socket.disconnect(true)
  res.json({ok:true})
 })
 async function eventsFor(q,limit=200){
  const parsed=z.object({edificio:z.string().regex(/^\d+$/).optional(),acceso:z.string().regex(/^\d+$/).optional(),
   dispositivo:key.optional(),sensor:key.optional(),tipo:z.enum(['entrada','salida']).optional(),origen:z.enum(['fisico','simulador']).optional(),
   desde:z.iso.date().optional(),hasta:z.iso.date().optional(),buscar:z.string().max(100).optional(),ubicacion:z.string().max(100).optional(),
   pagina:z.coerce.number().int().min(1).max(100000).default(1)}).parse(q)
  if(parsed.desde&&parsed.hasta&&parsed.desde>parsed.hasta)throw invalid(400,'Rango de fechas invalido.')
  const {rows}=await db.query(`${movements} WHERE ($1::bigint IS NULL OR u.id=$1)
   AND ($2::bigint IS NULL OR a.id=$2) AND ($3::text IS NULL OR d.codigo=$3) AND ($4::text IS NULL OR e.direccion=$4)
   AND ($5::text IS NULL OR ${source}=$5) AND ($6::date IS NULL OR (e.ocurrido_en AT TIME ZONE 'America/Cancun')::date >= $6)
   AND ($7::date IS NULL OR (e.ocurrido_en AT TIME ZONE 'America/Cancun')::date <= $7)
   AND ($8::text IS NULL OR strpos(lower(concat_ws(' ',d.codigo,u.nombre,a.nombre,e.evento_externo)),lower($8))>0)
   AND ($9::text IS NULL OR strpos(lower(coalesce(u.direccion,'')),lower($9))>0)
   ORDER BY e.ocurrido_en DESC,e.id DESC LIMIT $10 OFFSET $11`,
   [parsed.edificio??null,parsed.acceso??null,parsed.dispositivo??parsed.sensor??null,parsed.tipo??null,parsed.origen??null,parsed.desde??null,
    parsed.hasta??null,parsed.buscar??null,parsed.ubicacion??null,limit,(parsed.pagina-1)*limit])
  return {rows,total:(parsed.pagina-1)*limit+rows.length+(rows.length===limit?1:0),page:parsed.pagina}
 }
 const summarize=rows=>{
  const hours=Array.from({length:24},(_,hour)=>({etiqueta:String(hour).padStart(2,'0')+':00',entradas:0,salidas:0}))
  const clock=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23',timeZone:'America/Cancun'})
  const summary={entradas:0,salidas:0,maximo:null,promedio:null}
  for(const row of rows){
   const name=row.tipo==='entrada'?'entradas':'salidas'
   hours[Number(clock.format(row.fecha))][name]+=row.cantidad
   summary[name]+=row.cantidad
  }
  return {hours,summary,days:[],weeks:[],months:[],access:[],occupancy:[]}
 }
 app.get('/api/dashboard',guard('monitoreo'),async(req,res)=>{
  const {rows:edificios}=await db.query(buildings+' WHERE activa ORDER BY id')
  const {rows:registered}=await db.query(devices+' ORDER BY d.id')
  const origen=z.enum(['fisico','simulador']).default('fisico').parse(req.query.origen)
  const edificio=req.query.edificio??(origen==='fisico'?registered.find(d=>d.vision_activa)?.edificio_id:edificios.find(s=>s.demostrativo)?.id)??edificios[0]?.id
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Cancun',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
  const {rows:eventos}=await eventsFor({edificio,origen},200)
  const {rows:today}=await eventsFor({edificio,origen,desde:date},10000)
  const {rows:accesos}=await db.query(doors+' WHERE a.ubicacion_id=$1',[edificio??null])
  res.json({edificios,edificio,origen,stats:summarize(today),eventos,accesos,
   dispositivos:registered.filter(row=>row.edificio_id===edificio&&row.origen===origen),alertas:[],fecha:new Date()})
 })
 app.get('/api/filtros',guard('historial'),async(_,res)=>{
  const [site,door,device]=await Promise.all([db.query(buildings),db.query(doors),db.query(devices)])
  res.json({edificios:site.rows,accesos:door.rows,dispositivos:device.rows})
 })
 app.get('/api/historial',guard('historial'),async(req,res)=>res.json(await eventsFor(req.query,20)))
 app.get('/api/estadisticas',guard('estadisticas'),async(req,res)=>res.json(summarize((await eventsFor(req.query,10000)).rows)))
 for(const [path,query] of Object.entries({
  edificios:buildings,accesos:doors,dispositivos:devices,
  usuarios:`SELECT u.id,u.nombre,u.correo,u.activo,CASE r.nombre WHEN 'Administrador' THEN 'administrador' WHEN 'Operador' THEN 'operador' ELSE r.nombre END AS rol_id FROM public.usuarios u JOIN public.roles r ON r.id=u.rol_id`,
  alertas:`SELECT id,mensaje,severidad AS importancia,creada_en AS fecha,atendida_en AS atendida,
          CASE WHEN estado='resuelta' THEN atendida_en END AS resuelta FROM public.alertas ORDER BY creada_en DESC LIMIT 200`,
  auditoria:`SELECT a.id,u.nombre,a.realizada_en AS fecha,coalesce(a.detalle->>'accion',a.entidad||' '||a.operacion) AS accion
   FROM public.auditoria a LEFT JOIN public.usuarios u ON u.id=a.usuario_id ORDER BY a.id DESC LIMIT 200`
 }))app.get('/api/'+path,guard(path),async(_,res)=>res.json((await db.query(query)).rows))
 app.get('/api/roles',guard('roles'),async(_,res)=>{
  const [roles,modules,permissions]=await Promise.all([
   db.query(`SELECT CASE nombre WHEN 'Administrador' THEN 'administrador' WHEN 'Operador' THEN 'operador' ELSE nombre END AS id,nombre FROM public.roles`),db.query('SELECT clave AS id,nombre FROM public.modulos'),
   db.query(`SELECT CASE r.nombre WHEN 'Administrador' THEN 'administrador' WHEN 'Operador' THEN 'operador' ELSE r.nombre END AS rol_id,m.clave AS modulo_id,p.puede_crear OR p.puede_editar AS escritura
    FROM public.permisos p JOIN public.modulos m ON m.id=p.modulo_id JOIN public.roles r ON r.id=p.rol_id WHERE p.puede_ver`)])
  res.json({roles:roles.rows,modulos:modules.rows,permisos:permissions.rows})
 })
 app.patch('/api/alertas/:id',guard('alertas',true),async(req,res)=>{
  const id=z.string().regex(/^\d+$/).parse(req.params.id)
  await transaction(db,async client=>{
   const result=await client.query("UPDATE public.alertas SET estado='atendida',atendida_en=now(),atendida_por=$2 WHERE id=$1 AND atendida_en IS NULL",[id,req.user.id])
   if(!result.rowCount)throw invalid(404,'Alerta inexistente o atendida.')
   await audit(client,req.user.id,'Atendio alerta '+id)
  })
  signal();res.json({ok:true})
 })
 app.get('/api/reportes',guard('reportes'),async(req,res)=>{
  const format=z.enum(['json','csv','pdf']).parse(req.query.formato)
  const {rows}=await eventsFor(req.query,10000)
  const {rows:[site]}=await db.query('SELECT id FROM public.ubicaciones WHERE ($1::bigint IS NULL OR id=$1) ORDER BY id LIMIT 1',[req.query.edificio??null])
  if(site)await db.query(`INSERT INTO public.reportes(codigo_reporte,ubicacion_id,generado_por,tipo,periodo_inicio,periodo_fin)
   VALUES($1,$2,$3,$4,coalesce($5::date,current_date),coalesce($6::date,current_date)+interval '1 day')`,
   [randomUUID(),site.id,req.user.id,format,req.query.desde??null,req.query.hasta??null])
  res.attachment('SmartAccess.'+format)
  if(format==='json')return res.json({eventos:rows,estadisticas:summarize(rows)})
  if(format==='csv')return res.send([['Fecha','Dispositivo','Direccion','Cantidad','Origen'],...rows.map(x=>[x.fecha.toISOString(),x.dispositivo_id,x.tipo,x.cantidad,x.origen])].map(x=>x.map(csv).join(',')).join('\r\n'))
  const pdf=new PDFDocument()
  pdf.pipe(res);pdf.fontSize(18).text('SmartAccess - Movimientos').moveDown().fontSize(10)
  for(const row of rows)pdf.text([row.fecha.toISOString(),row.dispositivo_id,row.tipo,row.cantidad,row.origen].join(' | '))
  pdf.end()
 })
 const telemetry=`SELECT t.id,d.codigo AS dispositivo_id,d.codigo AS sensor_id,a.id::text AS acceso_id,
   a.nombre AS acceso,u.nombre AS edificio,t.registrado_en AS fecha,coalesce(c.smartaccess->>'origen','fisico') AS origen,s.variable,s.valor,s.unidad
   FROM public.telemetria_dispositivo t JOIN public.dispositivos d ON d.id=t.dispositivo_id
   JOIN public.accesos a ON a.id=d.acceso_id JOIN public.ubicaciones u ON u.id=a.ubicacion_id
   LEFT JOIN public.configuraciones_dispositivo c ON c.dispositivo_id=d.id
   CROSS JOIN LATERAL (VALUES ('wifi_rssi',t.rssi_dbm::numeric,'dBm'),('heap_reportado',t.memoria_libre_bytes::numeric,'bytes'),
    ('fps',t.fps_real,'fps')) s(variable,valor,unidad) WHERE s.valor IS NOT NULL AND ($1::text IS NULL OR d.codigo=$1)`
 for(const [path,permission] of [['ultimo','monitoreo'],['historial','historial']]){
  app.get('/api/sensores/'+path,guard(permission),async(req,res)=>{
   const id=key.optional().parse(req.query.dispositivo??req.query.sensor)
   const last=path==='ultimo'
   const {rows}=await db.query(last?'SELECT DISTINCT ON(dispositivo_id,variable) * FROM ('+telemetry+') x ORDER BY dispositivo_id,variable,fecha DESC':
    telemetry+" AND ($2::text IS NULL OR s.variable=$2) ORDER BY fecha DESC LIMIT 200",last?[id??null]:[id??null,req.query.canal??null])
   res.json({rows,total:rows.length,page:1})
  })
 }
 app.get('/api/vision/status',guard('vision'),async(_,res)=>{
  await db.query('SELECT 1');res.json({servidor:true,postgresql:true,procesador:Date.now()-heartbeat<8000})
 })
 app.get('/api/vision',guard('vision'),async(_,res)=>{
  const {rows}=await db.query(`SELECT d.codigo AS id,d.nombre,c.smartaccess,
   (SELECT count(*)::int FROM public.eventos_conteo e WHERE e.dispositivo_id=d.id AND e.origen='smartaccess_vision' AND e.direccion='entrada') AS entradas,
   (SELECT count(*)::int FROM public.eventos_conteo e WHERE e.dispositivo_id=d.id AND e.origen='smartaccess_vision' AND e.direccion='salida') AS salidas
   FROM public.dispositivos d LEFT JOIN public.configuraciones_dispositivo c ON c.dispositivo_id=d.id WHERE c.smartaccess->>'origen' IS DISTINCT FROM 'simulador' ORDER BY d.codigo`)
  res.json(rows.map(({smartaccess,...row})=>{
   const config=smartaccess?.config
   const state=frames.get(row.id)
   const valid=config?.enabled&&state?.generation===config.generation
   const {jpeg,raw,...metrics}=valid?state:{}
   const recent=valid&&Date.now()-state.at<8000
   return {...row,config,aforo:recent?smartaccess.aforo:null,frame:Boolean(jpeg),metrics:{...metrics,state:config?.enabled?recent?state.state:'offline':'stopped'}}
  }))
 })
 app.get('/api/vision/:id/eventos',guard('vision'),async(req,res)=>{
  const id=key.parse(req.params.id)
  const {rows}=await db.query(movements+" WHERE d.codigo=$1 AND e.origen='smartaccess_vision' ORDER BY e.ocurrido_en DESC LIMIT 10",[id])
  res.json(rows)
 })
 app.get('/api/vision/:id/frame',guard('vision'),async(req,res)=>{
  const id=key.parse(req.params.id)
  const {rows:[d]}=await db.query(`SELECT c.smartaccess->'config' AS config FROM public.configuraciones_dispositivo c
   JOIN public.dispositivos d ON d.id=c.dispositivo_id WHERE d.codigo=$1 AND lower(d.estado)<>'mantenimiento'`,[id])
  const frame=frames.get(id)
  if(!d?.config?.enabled||frame?.generation!==d.config.generation)return res.sendStatus(404)
  const selected=req.query.tipo==='original'?frame.raw:frame.jpeg
  return selected?res.type('jpeg').send(selected):res.sendStatus(404)
 })
 app.post('/api/vision/probe',guard('vision',true),admin,async(req,res)=>{
  const ip=address.parse(req.body?.ip)
  const start=Date.now()
  const result=await probeFrame(ip).catch(()=>null)
  if(!result)throw invalid(424,'Camara sin JPEG.')
  res.json({...result,latencia:Date.now()-start})
 })
 app.put('/api/vision/:id',guard('vision',true),admin,async(req,res)=>{
  const id=key.parse(req.params.id)
  const {occupancy,reason,...config}=settings.parse(req.body)
  await transaction(db,async client=>{
   const {rows:[d]}=await client.query(`SELECT d.id,a.ubicacion_id,c.smartaccess FROM public.dispositivos d JOIN public.accesos a ON a.id=d.acceso_id
    LEFT JOIN public.configuraciones_dispositivo c ON c.dispositivo_id=d.id WHERE d.codigo=$1 FOR UPDATE OF d`,[id])
   if(!d)throw invalid(404,'Dispositivo inexistente.')
   if(d.smartaccess?.origen==='simulador')throw invalid(409,'Vision requiere un dispositivo fisico.')
   const meta={...(d.smartaccess??{}),config:{...config,generation:randomUUID()},aforo:occupancy??null,runner:null,contact:null}
   if(config.enabled)meta.http=null
   await client.query(`INSERT INTO public.configuraciones_dispositivo(dispositivo_id,algoritmo,confianza_minima,fps_objetivo,smartaccess)
    VALUES($1,'YOLO11n ByteTrack',$2,$3,$4) ON CONFLICT(dispositivo_id) DO UPDATE
    SET smartaccess=excluded.smartaccess,actualizada_en=now()`,[d.id,config.confidence,config.fps,JSON.stringify(meta)])
   if(reason)await client.query(`INSERT INTO public.ajustes_aforo(codigo_ajuste,ubicacion_id,usuario_id,delta,motivo)
    VALUES($1,$2,$3,$4,$5)`,[randomUUID(),d.ubicacion_id,req.user.id,occupancy-(d.smartaccess?.aforo??0),reason])
   await audit(client,req.user.id,(config.enabled?'Activo':'Detuvo')+' vision en '+id)
  })
  frames.delete(id);signal();res.json({ok:true})
 })
 app.post('/api/vision/:id/reinicio',guard('vision',true),admin,async(req,res)=>{
  const id=key.parse(req.params.id)
  const generation=randomUUID()
  await transaction(db,async client=>{
   const result=await client.query(`UPDATE public.configuraciones_dispositivo c SET smartaccess=
    jsonb_set(c.smartaccess,'{config,generation}',to_jsonb($2::text))||'{"aforo":null,"runner":null,"contact":null}'::jsonb
    FROM public.dispositivos d WHERE d.id=c.dispositivo_id AND d.codigo=$1 AND c.smartaccess->'config'->>'enabled'='true'`,[id,generation])
   if(!result.rowCount)throw invalid(409,'Vision detenida.')
   await audit(client,req.user.id,'Solicito reiniciar vision de '+id)
  })
  frames.delete(id);signal();res.status(202).json({estado:'pendiente',generation})
 })
 app.put('/api/dispositivos/:id/contador-http',guard('dispositivos',true),admin,async(req,res)=>{
  const id=key.parse(req.params.id)
  const {ip,habilitado}=z.object({ip:address,habilitado:z.boolean()}).parse(req.body)
  await transaction(db,async client=>{
   const {rows:[d]}=await client.query(`SELECT d.id,c.smartaccess FROM public.dispositivos d LEFT JOIN public.configuraciones_dispositivo c
    ON c.dispositivo_id=d.id WHERE d.codigo=$1 FOR UPDATE OF d`,[id])
   if(!d)throw invalid(404,'Dispositivo inexistente.')
   const previous=d.smartaccess??{}
   if(previous.origen==='simulador')throw invalid(409,'HTTP requiere un dispositivo fisico.')
   if(habilitado&&previous.config?.enabled)throw invalid(409,'Deten la vision antes de iniciar HTTP.')
   const same=previous.http?.ip===ip&&previous.http?.habilitado===habilitado
   const http={...(same?previous.http:{}),ip,habilitado,revision:randomUUID()}
   await client.query(`INSERT INTO public.configuraciones_dispositivo(dispositivo_id,algoritmo,smartaccess) VALUES($1,'HTTP',$2)
    ON CONFLICT(dispositivo_id) DO UPDATE SET smartaccess=excluded.smartaccess,actualizada_en=now()`,[d.id,JSON.stringify({...previous,http})])
   await audit(client,req.user.id,(habilitado?'Activo':'Pauso')+' contador HTTP '+id)
  })
  signal();res.json({ok:true})
 })
 app.post('/api/dispositivos/:id/contador-http/prueba',guard('dispositivos',true),admin,async(req,res)=>{
  const ip=address.parse(req.body?.ip)
  const result=await readCounter(ip).catch(()=>null)
  if(!result)throw invalid(424,'Contador sin respuesta.')
  res.json(result)
 })
 let polling=false
 const timer=setInterval(async()=>{
  if(polling)return
  polling=true
  try{
   const {rows}=await db.query(`SELECT d.id,c.smartaccess->'http' AS http FROM public.configuraciones_dispositivo c
     JOIN public.dispositivos d ON d.id=c.dispositivo_id JOIN public.accesos a ON a.id=d.acceso_id JOIN public.ubicaciones u ON u.id=a.ubicacion_id
     WHERE c.smartaccess->'http'->>'habilitado'='true' AND c.smartaccess->'config'->>'enabled' IS DISTINCT FROM 'true' AND c.smartaccess->>'origen' IS DISTINCT FROM 'simulador'
       AND lower(d.estado)<>'mantenimiento' AND a.activo AND u.activa`)
   const results=await Promise.allSettled(rows.map(async row=>{
    const data=await readCounter(row.http.ip).catch(()=>null)
    if(!data)return false
    return transaction(db,async client=>{
     const {rows:[current]}=await client.query(`SELECT smartaccess FROM public.configuraciones_dispositivo
      WHERE dispositivo_id=$1 FOR UPDATE`,[row.id])
     const meta=current?.smartaccess
     const previous=meta?.http
     if(!previous?.habilitado||previous.revision!==row.http.revision||meta.config?.enabled)return false
     const ordered=Number.isInteger(previous.entradas)&&Number.isInteger(previous.salidas)&&data.entradas>=previous.entradas&&data.salidas>=previous.salidas
     if(ordered)for(const [field,direction] of [['entradas','entrada'],['salidas','salida']]){
      let diff=data[field]-previous[field]
      while(diff>0&&diff<=100000){
       const amount=Math.min(diff,32767)
       await client.query(`INSERT INTO public.eventos_conteo(dispositivo_id,evento_externo,direccion,cantidad,origen)
        VALUES($1,$2,$3,$4,'smartaccess_http')`,[row.id,randomUUID(),direction,amount])
       diff-=amount
      }
     }
     const renewed=Date.now()-Date.parse(previous.telemetry??0)>10000
     if(renewed&&(data.heap!==undefined||data.rssi!==undefined))await client.query(`INSERT INTO public.telemetria_dispositivo
        (dispositivo_id,memoria_libre_bytes,rssi_dbm) VALUES($1,$2,$3)`,[row.id,data.heap??null,data.rssi??null])
     await client.query('UPDATE public.configuraciones_dispositivo SET smartaccess=$2 WHERE dispositivo_id=$1',
      [row.id,JSON.stringify({...meta,http:{...previous,entradas:data.entradas,salidas:data.salidas,telemetry:renewed?new Date():previous.telemetry}})])
     await client.query('UPDATE public.dispositivos SET ultima_conexion=now() WHERE id=$1',[row.id])
     return true
    })
   }))
   if(results.some(item=>item.status==='fulfilled'&&item.value))signal()
   if(results.some(item=>item.status==='rejected'))console.error('Contador HTTP Rocky: persistencia fallida.')
  }catch(error){console.error('Contador HTTP Rocky:',error.code??error.name)}
  finally{polling=false}
 },2000)
 timer.unref()
 return ()=>clearInterval(timer)
}
