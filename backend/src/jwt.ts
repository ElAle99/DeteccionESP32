import {createHmac, timingSafeEqual} from 'node:crypto'
import {secret} from './security.ts'

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const header = encode({alg:'HS256',typ:'JWT'})
const configured = process.env.JWT_SECRET
if (configured && Buffer.byteLength(configured) < 32) throw new Error('JWT_SECRET requiere al menos 32 bytes.')
const key = configured || secret()
const sign = value => createHmac('sha256', key).update(value).digest('base64url')

export function webToken(user, expiry) {
  const data = header + '.' + encode({sub:String(user),exp:Math.floor(expiry.getTime()/1000),jti:secret()})
  return data + '.' + sign(data)
}

export function validWebToken(token) {
  if (!/^[\w-]+\.[\w-]+\.[\w-]{43}$/.test(token)) return false
  const [head, body, signature] = token.split('.')
  if (head !== header || !timingSafeEqual(Buffer.from(signature), Buffer.from(sign(head+'.'+body)))) return false
  try {
    const claims = JSON.parse(Buffer.from(body,'base64url').toString('utf8'))
    return /^\d+$/.test(claims.sub) && Number.isSafeInteger(claims.exp) && claims.exp > Date.now()/1000
  } catch { return false }
}
