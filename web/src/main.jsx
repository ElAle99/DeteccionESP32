import React,{useCallback,useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {io} from 'socket.io-client'
import {Dashboard,History,Records,Catalog,Roles} from './modules.jsx'
import Vision from './Vision.jsx'
import './styles.css'

const tabs={
  vision:'Visión artificial',
  monitoreo:'Panel general',historial:'Historial',reportes:'Reportes',alertas:'Alertas',
  edificios:'Espacios y edificios',accesos:'Accesos',dispositivos:'Dispositivos y sensores',
  usuarios:'Usuarios',roles:'Roles y permisos',auditoria:'Auditoría'
}
function App(){
  const [session,setSession]=useState(null)
  const [tab,setTab]=useState('monitoreo')
  const [revision,setRevision]=useState(0)
  const [live,setLive]=useState(false)
  const [error,setError]=useState('')
  const token=session?.token
  const user=session?.usuario
  const can=(module,write=false)=>user?.rol_id==='administrador'||
    (write?user?.permisos[module]===true:Object.hasOwn(user?.permisos??{},module))
  const api=useCallback(async(path,options={})=>{
    const {download,body,...rest}=options
    const response=await fetch('/api/'+path,{
      ...rest,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
      body:body?JSON.stringify(body):undefined
    })
    if(!response.ok){
      if(response.status===401&&token)setSession(null)
      throw Error((await response.json().catch(()=>({}))).error||'No se pudo completar la solicitud.')
    }
    return download?response.blob():response.json()
  },[token])
  useEffect(()=>{
    if(!token)return
    const socket=io({auth:{token}})
    let dirty=false
    const changed=()=>{dirty=true}
    socket.on('connect',()=>{setLive(true);changed()})
    socket.on('cambio',changed)
    socket.on('disconnect',()=>setLive(false))
    const refresh=setInterval(()=>{
      if(dirty||!socket.connected){dirty=false;setRevision(value=>value+1)}
    },2500)
    const identity=setInterval(()=>api('perfil').then(usuario=>setSession(current=>current&&({...current,usuario}))).catch(()=>{}),30000)
    return ()=>{socket.disconnect();clearInterval(refresh);clearInterval(identity);setLive(false)}
  },[token,api])
  async function login(event){
    event.preventDefault()
    setError('')
    const data=new FormData(event.currentTarget)
    try{
      const value=await api('login',{method:'POST',body:{correo:data.get('correo').trim(),password:data.get('password'),web:true}})
      setSession(value)
    }catch(e){setError(e.message)}
  }
  async function logout(){
    try{await api('logout',{method:'POST'});setSession(null);setError('')}
    catch(e){setError(e.message)}
  }
  if(!session)return <main className="login"><section className="login-card">
    <Brand/><p className="eyebrow mt-8">Universidad Politécnica de Bacalar</p>
    <h1>Iniciar sesión</h1><p>Panel administrativo de monitoreo</p>
    <form onSubmit={login} className="grid gap-4 mt-6">
      <label>Correo institucional<input name="correo" type="email" autoComplete="username" required/></label>
      <label>Contraseña<input name="password" type="password" autoComplete="current-password" required/></label>
      <button className="primary">Ingresar</button>
    </form>
    {error&&<p role="alert" className="error">{error}</p>}
  </section></main>
  const allowed=Object.keys(tabs).filter(name=>can(name))
  const current=allowed.includes(tab)?tab:allowed[0]
  const props={api,revision,rocky:user.adaptador==='rocky',write:can(current,true),admin:user.rol_id==='administrador',historyAllowed:can('historial'),name:current}
  return <div className="shell">
    <aside><Brand/><nav aria-label="Módulos">{allowed.map(name=><button key={name} aria-current={name===current?'page':undefined} onClick={()=>setTab(name)}>{tabs[name]}</button>)}</nav>
      <div className="identity"><strong>{user.nombre}</strong><small>{user.rol_id}</small><button onClick={logout}>Cerrar sesión</button></div>
    </aside>
    <main className="workspace">
      <header><div><p className="eyebrow">Monitoreo administrativo · UPB</p><h1>{tabs[current]??'Mi cuenta'}</h1></div><span className={live?'status online':'status'}>{live?'En vivo':'Actualización periódica'}</span></header>
      {error&&<p role="alert" className="error">{error}</p>}
      {current==='monitoreo'&&<Dashboard {...props}/>}
      {['historial','reportes'].includes(current)&&<History key={current} {...props}/>}
      {['alertas','auditoria'].includes(current)&&<Records key={current} {...props}/>}
      {['edificios','accesos','dispositivos','usuarios'].includes(current)&&<Catalog key={current} {...props}/>}
      {current==='vision'&&<Vision {...props}/>}
      {current==='roles'&&<Roles {...props}/>}
      {!current&&<p>Tu cuenta aún no tiene módulos asignados.</p>}
    </main>
  </div>
}
function Brand(){return <div className="brand"><span aria-hidden="true">SA</span><div><strong>SmartAccess</strong><small>UNIVERSIDAD POLITÉCNICA DE BACALAR</small></div></div>}
createRoot(document.getElementById('root')).render(<App/>)
