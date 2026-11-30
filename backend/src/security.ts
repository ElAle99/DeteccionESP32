
import {createHash, randomBytes, scrypt, timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
const derive = promisify(scrypt)
export const digest = (input:string) => createHash('sha256').update(input).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
export async function hashPassword(password:string) {
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + (await derive(password,salt,64)).toString('hex')
}
export async function verifyPassword(password:string, hash?:string) {
  const [salt, key] = (hash || '00000000000000000000000000000000:' + '00'.repeat(64)).split(':')
  return timingSafeEqual(await derive(password,salt,64),Buffer.from(key,'hex')) && Boolean(hash)
}
export async function authenticate(db,token) {
  if (!token) return null
  const {rows:[user]}=await db.query(
    'SELECT u.id,u.nombre,u.correo,u.rol_id FROM sesiones s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token_hash=$1 AND s.vence>now() AND u.activo',
    [digest(token)]
  )
  if (!user) return null
  const {rows}=await db.query('SELECT modulo_id,escritura FROM permisos WHERE rol_id=$1',[user.rol_id])
  return {...user,permisos:Object.fromEntries(rows.map(row=>[row.modulo_id,row.escritura]))}
}
export const can = (user,module,write=false) => Boolean(user && (user.rol_id==='administrador' || (write ? user.permisos[module]===true : Object.hasOwn(user.permisos,module))))

