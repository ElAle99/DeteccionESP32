import {createServer} from 'node:http'
import {Server} from 'socket.io'

const token='android-monitor-fixture'
const usuario={id:1,nombre:'Alumno de prueba',rol_id:'usuario',permisos:{monitoreo:false}}
let offline=false
let entries=10
let exits=5
let occupancy=5
const server=createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost')
 const send=(code,body)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(body))}
 if(url.pathname==='/fixture'&&req.method==='POST'){
  const state=url.searchParams.get('state')
  if(state==='up-count'){entries=11;occupancy=6}
  if(state==='down-count'){exits=6;occupancy=5}
  if(state==='offline'){
   offline=true
   for(const socket of io.sockets.sockets.values())socket.conn.close()
  }
  if(state==='reconnect'){offline=false;entries=12;occupancy=6}
  io.emit('cambio')
  return send(200,{ok:true})
 }
 if(offline)return send(503,{error:'Sin conexión.'})
 if(url.pathname==='/api/login'&&req.method==='POST'){
  let text=''
  req.on('data',data=>{text+=data})
  return req.on('end',()=>{
   const {correo,password}=JSON.parse(text)
   return correo==='alumno@smartaccess.invalid'&&password==='Monitor-fixture-2026'
    ?send(200,{usuario,token,vence:new Date(Date.now()+86400000).toISOString()})
    :send(401,{error:'Credenciales incorrectas.'})
  })
 }
 if(req.headers.authorization!=='Bearer '+token)return send(401,{error:'Inicia sesión.'})
 if(url.pathname==='/api/perfil')return send(200,usuario)
 if(url.pathname==='/api/logout')return send(200,{ok:true})
 if(url.pathname==='/api/dashboard'){
  const origen=url.searchParams.get('origen')
  if(!['fisico','simulador'].includes(origen))return send(400,{error:'Falta el origen.'})
  const demo=origen==='simulador'
  return send(200,{origen,edificio:demo?'B':'A',edificios:[{id:demo?'B':'A',nombre:demo?'Zona de pruebas':'Biblioteca',
   demostrativo:demo,aforo_disponible:true,aforo:demo?3:occupancy}],
   accesos:[{id:'1',nombre:demo?'Acceso simulado':'Entrada principal'}],
   stats:{summary:{entradas:demo?21:entries,salidas:demo?18:exits}}})
 }
 return send(404,{error:'Ruta inexistente.'})
})
const io=new Server(server,{allowRequest:(_,callback)=>callback(null,!offline)})
io.use((socket,next)=>socket.handshake.auth.token===token?next():next(Error('Sin acceso')))
server.listen(3002,'127.0.0.1',()=>console.log('Fixture Android en 127.0.0.1:3002'))
