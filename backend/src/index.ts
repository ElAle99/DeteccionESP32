import express from 'express'
import helmet from 'helmet'
import {rateLimit} from 'express-rate-limit'
import {createServer} from 'node:http'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {Server} from 'socket.io'
import {z} from 'zod'
import PDFDocument from 'pdfkit'
import {pool,transaction} from './db.ts'
import {authenticate,can,digest,hashPassword,secret,verifyPassword} from './security.ts'
import {capacity,deviceConditions,ingest,invalid,key} from './monitor.ts'
import {webToken,validWebToken} from './jwt.ts'
import {address,readCounter,watchCounters} from './counter-http.ts'
import {attachRocky} from './rocky.ts'
import {createVision} from './vision.ts'
import {telemetry} from './telemetry.ts'
import {devicesSql,filters,history,statistics} from './queries.ts'

const label=z.string().trim().min(1).max(150)
const active=z.boolean().default(true)
const login=z.object({correo:z.email(),password:z.string().min(1).max(256),recordar:z.boolean().default(false),web:z.boolean().default(false)})
const password=z.string().min(12).max(256)
const roles=['administrador','operador','consultor']
const accessSql=`SELECT a.*,b.nombre AS edificio,
 (SELECT string_agg(d.nombre,', ') FROM dispositivos d WHERE d.acceso_id=a.id AND d.activo) AS dispositivo,
 COALESCE(sum(e.confirmado) FILTER (WHERE e.tipo='entrada'),0)::int AS entradas,
 COALESCE(sum(e.confirmado) FILTER (WHERE e.tipo='salida'),0)::int AS salidas,max(e.fecha) AS ultima_actividad
 FROM accesos a JOIN edificios b ON b.id=a.edificio_id LEFT JOIN eventos_monitoreo e ON e.acceso_id=a.id GROUP BY a.id,b.nombre`
const buildingSql=`SELECT b.*, NOT EXISTS(SELECT 1 FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id WHERE a.edificio_id=b.id AND (d.ip_contador IS NOT NULL OR d.vision->>'enabled'='true')) AS aforo_disponible,(SELECT count(*)::int FROM accesos a WHERE a.edificio_id=b.id AND a.activo) AS puertas FROM edificios b`
const resources={
 edificios:{sql:buildingSql,schema:z.object({id:key,nombre:label,descripcion:z.string().max(250),capacidad:z.int().positive(),activo:active,demostrativo:z.boolean().default(false)})},
 accesos:{sql:accessSql,schema:z.object({id:key,nombre:label,edificio_id:key,ubicacion:z.string().max(250),activo:active})},
 dispositivos:{sql:devicesSql,schema:z.object({id:key,nombre:label,acceso_id:key,sensor_id:key,modelo:label,tipo:label,intervalo:z.int().min(500).max(3600000),origen:z.enum(['simulador','fisico']),activo:active,token:z.string().min(24).max(200).optional()})},
 usuarios:{sql:'SELECT id,nombre,correo,rol_id,activo FROM usuarios',schema:z.object({nombre:label,correo:z.email(),rol_id:z.enum(roles),activo:active,password:password.optional()})}
}
const audit=(db,user,action)=>db.query('INSERT INTO auditoria(usuario_id,accion) VALUES ($1,$2)',[user?.id??null,action])
const auth=(db,header)=>{
 const token=header?.startsWith('Bearer ')?header.slice(7):''
 if(!/^[A-Za-z0-9_-]{43}$/.test(token)&&!validWebToken(token))return null
 return authenticate(db,token)
}
const csvCell=value=>{
 const raw=String(value??'')
 return '"'+(/^[=+@\-\t\r]/.test(raw)?"'"+raw:raw).replaceAll('"','""')+'"'
}
export function createService(db,{counterReader=readCounter,rocky=false}={}){
 const app=express()
 app.disable('x-powered-by')
 if(process.env.SMARTACCESS_TRUST_PROXY_LOOPBACK==='1')app.set('trust proxy','loopback')
 const images=["'self'",'data:','blob:']
 const secureHeaders=helmet({contentSecurityPolicy:{directives:{'img-src':images}}})
 const lanHeaders=helmet({strictTransportSecurity:false,contentSecurityPolicy:{directives:{
  'img-src':images,upgradeInsecureRequests:null
 }}})
 app.use((req,res,next)=>(req.secure?secureHeaders:lanHeaders)(req,res,next))
 const readJson=express.json({limit:'96kb'})
 app.use((req,res,next)=>req.path.startsWith('/api/vision-worker/')?next():readJson(req,res,next))
 app.use('/api',(_req,res,next)=>{res.set('Cache-Control','no-store');next()})
 const server=createServer(app)
 const io=new Server(server)
 const signal=()=>io.emit('cambio')
 if(rocky){
  const stop=attachRocky(app,io,db,signal)
  server.on('close',stop)
  app.use('/api',(_,res)=>res.status(404).json({error:'Ruta inexistente.'}))
  app.use(express.static(fileURLToPath(new URL('../../web/dist/',import.meta.url))))
  app.use((error,req,res,next)=>{
   if(res.headersSent)return next(error)
   const status=error.status??(error instanceof z.ZodError?400:error.code==='23505'?409:500)
   if(status===500)console.error('Rocky:',error.code??error.name)
   res.status(status).json({error:status>=500?'Error interno del servidor.':error instanceof z.ZodError?'Datos invalidos.':error.message})
  })
  return {server,io}
 }
 const vision=createVision(db,signal)
 vision.internal(app)
 io.use(async(socket,next)=>{
  try{
   const user=await auth(db,'Bearer '+String(socket.handshake.auth?.token??''))
   if(!can(user,'monitoreo'))return next(new Error('Acceso denegado'))
   socket.data.user=user.id
   next()
  }catch{next(new Error('Servicio no disponible'))}
 })
 app.get('/api/salud',async(_,res)=>{await db.query('SELECT 1');res.json({estado:'activo'})})
 app.post('/api/sensores/lecturas',async(req,res)=>{
  try {
   const result=await ingest(db,req.body,req.headers.authorization)
   signal()
   res.json(result)
  } catch(error) {
   if(error.status===422)signal()
   throw error
  }
 })
 app.post('/api/login',rateLimit({windowMs:60000,limit:12,message:{error:'Espera un minuto antes de volver a intentar.'}}),async(req,res)=>{
  const data=login.parse(req.body)
  const {rows:[user]}=await db.query('SELECT * FROM usuarios WHERE correo=$1 AND activo',[data.correo.toLowerCase()])
  if(!await verifyPassword(data.password,user?.password_hash))throw invalid(401,'Correo o contraseña incorrectos.')
  const hours=data.recordar&&!data.web?720:12
  const expiry=new Date(Date.now()+hours*3600000)
  const token=data.web?webToken(user.id,expiry):secret()
  await transaction(db,async client=>{
   await client.query('DELETE FROM sesiones WHERE vence<=now()')
   await client.query("INSERT INTO sesiones VALUES ($1,$2,now()+$3*interval '1 hour')",[digest(token),user.id,hours])
   await audit(client,user,'Inicio de sesión')
  })
  res.json({token,usuario:await auth(db,'Bearer '+token),vence:expiry})
 })
 app.use('/api',async(req,res,next)=>{
  req.user=await auth(db,req.headers.authorization)
  if(!req.user)throw invalid(401,'Inicia sesión para continuar.')
  next()
 })
 const guard=(module,write=false)=>(req,res,next)=>{
  const administrative=write&&['usuarios','roles'].includes(module)
  return can(req.user,module,write)&&(!administrative||req.user.rol_id==='administrador')
   ?next():next(invalid(403,'Permiso insuficiente.'))
 }
 vision.publicRoutes(app,guard)
 app.get('/api/perfil',(req,res)=>res.json(req.user))
 app.get('/api/filtros',async(req,res)=>{
  if(!['historial','estadisticas','reportes'].some(module=>can(req.user,module)))throw invalid(403,'Permiso insuficiente.')
  const [buildings,doors,devices]=await Promise.all([
   db.query('SELECT id,nombre FROM edificios ORDER BY nombre,id'),
   db.query('SELECT id,nombre,edificio_id,ubicacion FROM accesos ORDER BY nombre,id'),
   db.query('SELECT id,nombre,sensor_id,acceso_id,origen FROM dispositivos ORDER BY nombre,id')
  ])
  res.json({edificios:buildings.rows,accesos:doors.rows,dispositivos:devices.rows})
 })
 app.post('/api/logout',async(req,res)=>{
  await transaction(db,async client=>{
   await client.query('DELETE FROM sesiones WHERE token_hash=$1',[digest(req.headers.authorization.slice(7))])
   await audit(client,req.user,'Cierre de sesión')
  })
  for(const socket of io.sockets.sockets.values())if(socket.data.user===req.user.id)socket.disconnect(true)
  res.json({ok:true})
 })
 app.get('/api/sensores/ultimo',guard('monitoreo'),async(req,res)=>res.json(await telemetry(db,req.query,true)))
 app.get('/api/sensores/historial',guard('historial'),async(req,res)=>res.json(await telemetry(db,req.query)))
 app.post('/api/edificios/:id/calibracion',guard('edificios',true),async(req,res)=>{
  if(req.user.rol_id!=='administrador')throw invalid(403,'Solo administración puede calibrar el aforo.')
  const id=key.parse(req.params.id)
  const {aforo,motivo}=z.object({aforo:z.int().min(0).max(1000000),motivo:z.string().trim().min(10).max(400)}).parse(req.body)
  await transaction(db,async client=>{
   const {rows:[previous]}=await client.query('SELECT aforo FROM edificios WHERE id=$1 AND activo FOR UPDATE',[id])
   if(!previous)throw invalid(404,'Edificio activo inexistente.')
   const {rows:[building]}=await client.query('UPDATE edificios SET aforo=$2,aforo_calibrado_en=clock_timestamp() WHERE id=$1 RETURNING *',[id,aforo])
   await capacity(client,building)
   await audit(client,req.user,'Calibró aforo '+id+' de '+previous.aforo+' a '+aforo+' personas. Motivo '+motivo)
  })
  signal()
  res.json({aforo})
 })
 app.post('/api/dispositivos/:id/mantenimiento',guard('dispositivos',true),async(req,res)=>{
  if(req.user.rol_id!=='administrador')throw invalid(403,'Solo administración puede cambiar el estado de mantenimiento.')
  const id=key.parse(req.params.id)
  const {activo,motivo}=z.object({activo:z.boolean(),motivo:z.string().trim().min(10).max(400)}).parse(req.body)
  await transaction(db,async client=>{
   const result=await client.query('UPDATE dispositivos SET activo=$2 WHERE id=$1 AND activo<>$2',[id,activo])
   if(!result.rowCount)throw invalid(409,'El dispositivo no existe o ya tiene ese estado.')
   await audit(client,req.user,(activo?'Reactiv? ':'Paus? ')+id+' por mantenimiento. Motivo '+motivo)
  })
  signal()
  res.json({activo})
 })
 app.post('/api/dispositivos/:id/reinicio',guard('dispositivos',true),async(req,res)=>{
  if(req.user.rol_id!=='administrador')throw invalid(403,'Solo administración puede solicitar reinicios.')
  const id=key.parse(req.params.id)
  z.object({confirmado:z.literal(true)}).parse(req.body)
  const {rows}=await db.query('SELECT id FROM dispositivos WHERE id=$1',[id])
  if(!rows.length)throw invalid(404,'Dispositivo inexistente.')
  await audit(db,req.user,'Solicitó reinicio de '+id+'. Resultado: dispositivo sin canal de comandos compatible.')
  throw invalid(409,'Este dispositivo no admite reinicio remoto. No se envió ningún comando.')
 })
 app.put('/api/dispositivos/:id/contador-http',guard('dispositivos',true),async(req,res)=>{
  if(req.user.rol_id!=='administrador')throw invalid(403,'Solo administración puede configurar el contador.')
  const id=key.parse(req.params.id)
  const {ip,habilitado}=z.object({ip:address,habilitado:z.boolean()}).parse(req.body)
  await transaction(db,async client=>{
   const {rows:[device]}=await client.query('SELECT * FROM dispositivos WHERE id=$1 FOR UPDATE',[id])
   if(!device)throw invalid(404,'Dispositivo inexistente.')
   if(habilitado&&device.vision?.enabled)throw invalid(409,'Detén primero el modo visión artificial.')
   if(habilitado&&!device.activo)throw invalid(409,'Activa el dispositivo antes de conectar el monitoreo.')
   if(device.origen!=='fisico')throw invalid(409,'Selecciona un dispositivo de origen físico.')
   const newBaseline=device.ip_contador!==ip||(!device.monitoreo_http&&habilitado)
   await client.query(`UPDATE dispositivos SET ip_contador=$2,monitoreo_http=$3,revision_contador=revision_contador+1,
    contador_entradas=CASE WHEN $4 THEN NULL ELSE contador_entradas END,
    contador_salidas=CASE WHEN $4 THEN NULL ELSE contador_salidas END,
    ultima_comunicacion=CASE WHEN $4 THEN NULL ELSE ultima_comunicacion END,
    intento_contador=NULL,error_contador=false WHERE id=$1`,[id,ip,habilitado,newBaseline])
   await audit(client,req.user,(habilitado?'Habilitó':'Pausó')+' el monitoreo HTTP de '+id+' en '+ip)
  })
  signal()
  res.json({ok:true})
 })
 app.post('/api/dispositivos/:id/contador-http/reconexion',guard('dispositivos',true),async(req,res)=>{
  if(req.user.rol_id!=='administrador')throw invalid(403,'Se requiere autorización administrativa.')
  const id=key.parse(req.params.id)
  await transaction(db,async client=>{
   const result=await client.query(`UPDATE dispositivos SET revision_contador=revision_contador+1,
    intento_contador=NULL,error_contador=true WHERE id=$1 AND activo AND monitoreo_http`,[id])
   if(!result.rowCount)throw invalid(409,'El contador HTTP no está activo.')
   await audit(client,req.user,'Solicitó reconectar el contador HTTP de '+id)
  })
  signal()
  res.status(202).json({estado:'pendiente'})
 })
 app.post('/api/dispositivos/:id/contador-http/prueba',guard('dispositivos',true),async(req,res)=>{
  if(req.user.rol_id!=='administrador')throw invalid(403,'Solo administración puede probar la conexión.')
  const id=key.parse(req.params.id)
  const {rows:[device]}=await db.query("SELECT ip_contador FROM dispositivos WHERE id=$1 AND origen='fisico'",[id])
  if(!device)throw invalid(404,'Dispositivo físico inexistente.')
  const ip=address.parse(req.body?.ip??device.ip_contador)
  let result
  try{result=await counterReader(ip)}catch{}
  await audit(db,req.user,'Probó conexión HTTP de '+id+' en '+ip+'. '+(result?'Conectado':'Sin respuesta válida'))
  if(!result)throw invalid(424,'El dispositivo no devolvió una lectura válida de /datos.')
  res.json(result)
 })
 app.get('/api/historial',guard('historial'),async(req,res)=>res.json(await history(db,req.query)))
 app.get('/api/estadisticas',guard('estadisticas'),async(req,res)=>res.json(await statistics(db,req.query)))
 app.get('/api/alertas',guard('alertas'),async(req,res)=>res.json((await db.query('SELECT * FROM alertas ORDER BY fecha DESC,id DESC LIMIT 200')).rows))
 app.patch('/api/alertas/:id',guard('alertas',true),async(req,res)=>{
  await transaction(db,async client=>{
   const updated=await client.query('UPDATE alertas SET atendida=now(),atendida_por=$2 WHERE id=$1 AND atendida IS NULL',[z.string().regex(/^\d+$/).parse(req.params.id),req.user.id])
   if(!updated.rowCount)throw invalid(404,'Alerta inexistente o atendida.')
   await audit(client,req.user,'Atendió alerta '+req.params.id)
  })
  signal()
  res.json({ok:true})
 })
 app.get('/api/dashboard',guard('monitoreo'),async(req,res)=>{
  const origin=z.enum(['simulador','fisico']).optional().parse(req.query.origen)
  const physicalDefault=!origin&&(await db.query("SELECT a.edificio_id FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id JOIN edificios b ON b.id=a.edificio_id WHERE d.origen='fisico' AND (d.monitoreo_http OR d.vision->>'enabled'='true') AND d.activo AND a.activo AND b.activo ORDER BY d.id LIMIT 1")).rows[0]?.edificio_id
  const edificios=(await db.query(buildingSql+' WHERE b.activo AND ($1::boolean IS NULL OR b.demostrativo=$1) ORDER BY b.nombre',[origin?origin==='simulador':null])).rows
  const edificio=req.query.edificio?key.parse(req.query.edificio):(physicalDefault||edificios[0]?.id)
  if(edificio&&!edificios.some(row=>row.id===edificio))throw invalid(404,'Edificio no disponible.')
  const [stats,events,doors,devices,alerts]=await Promise.all([
   statistics(db,{edificio,origen:origin},true),history(db,{edificio,origen:origin}),
   db.query(accessSql.replace(' GROUP BY',' WHERE a.edificio_id=$1 AND a.activo GROUP BY'),[edificio??null]),
   db.query(devicesSql+' WHERE b.id=$1 AND d.activo AND a.activo',[edificio??null]),
   can(req.user,'alertas')?db.query("SELECT * FROM alertas WHERE clave IN ('capacidad:'||$1,'ocupacion:'||$1) OR split_part(clave,':',2) IN (SELECT d.id FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id WHERE a.edificio_id=$1) ORDER BY id DESC LIMIT 12",[edificio??null]):{rows:[]}
  ])
  res.json({edificios,edificio,origen:origin??(edificios.find(row=>row.id===edificio)?.demostrativo?'simulador':'fisico'),stats,eventos:events.rows,accesos:doors.rows,dispositivos:devices.rows,alertas:alerts.rows,fecha:new Date()})
 })
 for(const [name,resource] of Object.entries(resources)){
  app.get('/api/'+name,guard(name),async(req,res)=>res.json((await db.query('SELECT * FROM ('+resource.sql+') catalogo ORDER BY nombre,id')).rows))
  const save=async(req,res)=>{
   const data=resource.schema.parse(req.body)
   const editing=Boolean(req.params.id)
   if(editing&&name!=='usuarios'&&data.id!==req.params.id)throw invalid(400,'El identificador es fijo.')
   if(name==='usuarios'){
    if(!editing&&!data.password)throw invalid(400,'La contraseña es obligatoria.')
    if(editing&&String(req.user.id)===req.params.id&&(!data.activo||data.rol_id!=='administrador'))throw invalid(400,'Conserva activa tu cuenta de administración.')
    if(data.password)data.password_hash=await hashPassword(data.password)
    delete data.password
    data.correo=data.correo.toLowerCase()
   }
   if(name==='dispositivos'){
    if(!editing&&!data.token)throw invalid(400,'Proporciona un token IoT de al menos 24 caracteres.')
    if(data.token)data.token_hash=digest(data.token)
    delete data.token
   }
   if(editing)delete data.id
   const columns=Object.keys(data),values=Object.values(data)
   await transaction(db,async client=>{
    if(name==='edificios'&&editing){
     const {rows:[existing]}=await client.query('SELECT demostrativo FROM edificios WHERE id=$1 FOR UPDATE',[req.params.id])
     if(existing&&existing.demostrativo!==data.demostrativo){
      const {rows}=await client.query('SELECT 1 FROM eventos_monitoreo WHERE edificio_id=$1 UNION ALL SELECT 1 FROM dispositivos d JOIN accesos a ON a.id=d.acceso_id WHERE a.edificio_id=$1 LIMIT 1',[req.params.id])
      if(rows.length)throw invalid(409,'El origen del edificio es fijo si tiene dispositivos o movimientos.')
     }
    }
    if(name==='dispositivos'){
     const {rows:[access]}=await client.query('SELECT b.demostrativo FROM accesos a JOIN edificios b ON b.id=a.edificio_id WHERE a.id=$1',[data.acceso_id])
     if(access&&access.demostrativo!==(data.origen==='simulador'))throw invalid(409,'El origen del dispositivo debe coincidir con el edificio.')
    }
    if(name==='accesos'&&editing){
     const {rows:[building]}=await client.query('SELECT demostrativo FROM edificios WHERE id=$1',[data.edificio_id])
     const {rows}=await client.query('SELECT origen FROM dispositivos WHERE acceso_id=$1',[req.params.id])
     if(building&&rows.some(d=>(d.origen==='simulador')!==building.demostrativo))throw invalid(409,'Los dispositivos tienen un origen distinto al del edificio de destino.')
    }
    const query=editing
     ? 'UPDATE '+name+' SET '+columns.map((column,i)=>column+'=$'+(i+1)).join(',')+' WHERE id=$'+(columns.length+1)
     : 'INSERT INTO '+name+'('+columns.join(',')+') VALUES ('+columns.map((_,i)=>'$'+(i+1)).join(',')+')'
    const result=await client.query(query,editing?[...values,req.params.id]:values)
    if(!result.rowCount)throw invalid(404,'Registro inexistente.')
    if(name==='edificios'){
     const {rows:[building]}=await client.query('SELECT * FROM edificios WHERE id=$1',[editing?req.params.id:data.id])
     await capacity(client,building)
    }
   if(name==='usuarios'&&editing&&(!data.activo||data.password_hash))
    await client.query('DELETE FROM sesiones WHERE usuario_id=$1',[req.params.id])
    await audit(client,req.user,(editing?'Actualizó ':'Registró ')+name+' '+(req.params.id??data.id??data.correo))
   })
   signal()
   res.status(editing?200:201).json({ok:true})
  }
  app.post('/api/'+name,guard(name,true),save)
  app.put('/api/'+name+'/:id',guard(name,true),save)
 }
 app.get('/api/roles',guard('roles'),async(req,res)=>{
  const [roles,modules,permissions]=await Promise.all([db.query('SELECT * FROM roles ORDER BY id'),db.query('SELECT * FROM modulos ORDER BY id'),db.query('SELECT * FROM permisos ORDER BY modulo_id')])
  res.json({roles:roles.rows,modulos:modules.rows,permisos:permissions.rows})
 })
 app.put('/api/roles/:id',guard('roles',true),async(req,res)=>{
  const role=z.enum(['operador','consultor']).parse(req.params.id)
  const permissions=z.record(key,z.boolean()).parse(req.body)
  await transaction(db,async client=>{
   await client.query('DELETE FROM permisos WHERE rol_id=$1',[role])
   for(const [module,write] of Object.entries(permissions)){
    if(write&&['usuarios','roles'].includes(module))throw invalid(400,'Solo el administrador puede modificar usuarios y permisos.')
    await client.query('INSERT INTO permisos VALUES ($1,$2,$3)',[role,module,write])
   }
   await audit(client,req.user,'Actualizó permisos de '+role)
  })
  signal()
  res.json({ok:true})
 })
 app.get('/api/auditoria',guard('auditoria'),async(req,res)=>res.json((await db.query('SELECT a.*,u.nombre FROM auditoria a LEFT JOIN usuarios u ON u.id=a.usuario_id ORDER BY a.id DESC LIMIT 200')).rows))
 app.get('/api/reportes',guard('reportes'),async(req,res)=>{
  const format=z.enum(['csv','pdf','json']).parse(req.query.formato)
  const {raw}=filters(req.query)
  const [events,stats,alerts]=await Promise.all([history(db,req.query,true),statistics(db,req.query),
   db.query(`SELECT al.importancia,al.mensaje,al.fecha FROM alertas al
    LEFT JOIN dispositivos d ON split_part(al.clave,':',1) NOT IN ('capacidad','ocupacion') AND d.id=split_part(al.clave,':',2)
    LEFT JOIN accesos a ON a.id=d.acceso_id
    LEFT JOIN edificios b ON b.id=COALESCE(a.edificio_id,split_part(al.clave,':',2))
    WHERE ($1::text IS NULL OR b.id=$1)
    AND ($2::date IS NULL OR (al.fecha AT TIME ZONE 'America/Cancun')::date >= $2::date)
    AND ($3::date IS NULL OR (al.fecha AT TIME ZONE 'America/Cancun')::date <= $3::date)
    AND ($4::text IS NULL OR a.id=$4)
    AND ($5::text IS NULL OR d.id=$5)
    AND ($6::text IS NULL OR d.sensor_id=$6)
    AND ($7::boolean IS NULL OR b.demostrativo=$7)
    AND ($8::text IS NULL OR strpos(lower(a.ubicacion),lower($8))>0)
    ORDER BY al.fecha DESC`,[raw.edificio??null,raw.desde??null,raw.hasta??null,raw.acceso??null,
     raw.dispositivo??null,raw.sensor??null,raw.origen?raw.origen==='simulador':null,raw.ubicacion??null])])
  await transaction(db,async client=>{
   await client.query('INSERT INTO reportes(usuario_id,filtros,formato) VALUES ($1,$2,$3)',[req.user.id,JSON.stringify(req.query),format])
   await audit(client,req.user,'Generó reporte '+format)
  })
  res.attachment('SmartAccess-reporte.'+format)
  const date=new Date().toLocaleString('es-MX',{timeZone:'America/Cancun'})
  const summary=stats.summary
  if(format==='json')return res.json({generado:new Date(),zona:'America/Cancun',estadisticas:stats,eventos:events.rows,alertas:alerts.rows})
  if(format==='csv'){
   const lines=[['Generación',date],['Entradas',summary.entradas],['Salidas',summary.salidas],['Hora pico',summary.pico],
    ['Ocupación promedio por registro',summary.promedio],['Ocupación máxima registrada',summary.maximo],
    [],['Hora (Cancún)','Entradas','Salidas'],...stats.hours.map(h=>[h.etiqueta,h.entradas,h.salidas]),
    [],['Acceso','Entradas','Salidas'],...stats.access.map(a=>[a.etiqueta,a.entradas,a.salidas]),
    [],['Edificio','Aforo actual','Capacidad'],...stats.occupancy.map(b=>[b.etiqueta,b.aforo,b.capacidad]),
    [],['Fecha','Edificio','Puerta','Dispositivo','Tipo','Detectadas','Confirmadas','Origen'],
    ...events.rows.map(e=>[e.fecha.toISOString(),e.edificio,e.acceso,e.dispositivo_id,e.tipo,e.cantidad,e.confirmado,e.vision?'vision':e.origen]),
    [],['Fecha de alerta','Importancia','Mensaje'],...alerts.rows.map(a=>[a.fecha.toISOString(),a.importancia,a.mensaje])]
   return res.send('\uFEFF'+lines.map(line=>line.map(csvCell).join(',')).join('\r\n'))
  }
  const doc=new PDFDocument({margin:44})
  doc.pipe(res)
  doc.fillColor('#102D4F').fontSize(24).text('SmartAccess | Reporte de aforo').moveDown()
  doc.fontSize(11).text('Generación: '+date).text('Entradas: '+summary.entradas+'   Salidas: '+summary.salidas+'   Hora pico: '+(summary.pico??'—'))
   .text('Ocupación promedio por registro: '+(summary.promedio??'No disponible')+'   Ocupación máxima: '+(summary.maximo??'No disponible')).moveDown()
  doc.text('Flujo por hora').moveDown()
  const max=Math.max(1,...stats.hours.map(h=>h.entradas+h.salidas))
  for(const hour of stats.hours){
   if(doc.y>doc.page.height-70)doc.addPage()
   const y=doc.y
   doc.text(hour.etiqueta,44,y)
   const entry=hour.entradas*360/max
   doc.rect(92,y+3,entry,6).fill('#16A34A').rect(92+entry,y+3,hour.salidas*360/max,6).fill('#DC2626')
   doc.fillColor('#102D4F').text(hour.entradas+' / '+hour.salidas,460,y)
  }
  doc.moveDown().text('Edificios y capacidad')
  for(const b of stats.occupancy)doc.text(b.etiqueta+' · '+(b.aforo===null?'Aforo no disponible':b.aforo+' de '+b.capacidad+' personas'))
  doc.moveDown().text('Flujo por acceso')
  for(const a of stats.access)doc.text(a.etiqueta+' · '+a.entradas+' entradas · '+a.salidas+' salidas')
  doc.moveDown().text('Alertas')
  for(const alert of alerts.rows)doc.text(alert.importancia+' · '+alert.mensaje)
  doc.moveDown().text('Movimientos')
  for(const event of events.rows)doc.text([event.fecha.toLocaleString('es-MX',{timeZone:'America/Cancun'}),event.edificio,event.acceso,event.tipo,event.confirmado,event.vision?'vision':event.origen].join(' · '))
  doc.end()
 })
 app.use('/api',(_,res)=>res.status(404).json({error:'Ruta inexistente.'}))
 app.use(express.static(fileURLToPath(new URL('../../web/dist/',import.meta.url))))
 app.use((error,req,res,next)=>{
  if(res.headersSent)return next(error)
  const status=error.status??(error instanceof z.ZodError?400:['23503','23505','23514'].includes(error.code)?409:500)
  if(status>=500)console.error(error.code??error.name)
  res.status(status).json({error:status>=500?'Error interno del servidor.':error instanceof z.ZodError?'Revisa los campos de la solicitud.':status===409&&!error.status?'El registro está duplicado o tiene una relación inválida.':error.message})
 })
 const watchdog=setInterval(async()=>{
  try{if(await deviceConditions(db))signal()}catch(error){console.error('Supervisión de sensores:',error.code??error.name)}
 },3000)
 watchdog.unref()
 const stopCounters=watchCounters(db,signal,counterReader)
 server.on('close',()=>{clearInterval(watchdog);stopCounters()})
 return {server,io}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 if(!pool)throw new Error('Configura DATABASE_URL.')
 const {rows:[target]}=await pool.query("SELECT current_database() AS name,to_regclass('public.eventos_conteo') IS NOT NULL AS original")
 const rocky=target.original
 if(target.name==='smartaccess_pablo'&&!rocky){await pool.end();throw new Error('Esquema Rocky inesperado.')}
 if(rocky)await pool.query('SELECT smartaccess FROM public.configuraciones_dispositivo LIMIT 0')
 const {server,io}=createService(pool,{rocky})
 server.listen(Number(process.env.PORT??3001),process.env.BIND_HOST??'127.0.0.1',()=>console.log('SmartAccess API disponible'))
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>io.close(()=>pool.end()))
}
