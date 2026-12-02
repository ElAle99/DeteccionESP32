package mx.upb.smartaccess

import android.app.*
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.datastore.preferences.core.*
import androidx.datastore.preferences.preferencesDataStore
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.room.*
import androidx.room.Query
import io.socket.client.IO
import io.socket.client.Socket
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.RequestBody
import okhttp3.ResponseBody
import org.json.JSONArray
import org.json.JSONObject
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.http.*
import java.net.URI
import java.security.KeyStore
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal val cancun = ZoneId.of("America/Cancun")
internal fun dateTime(raw: String): String = runCatching {
    Instant.parse(raw).atZone(cancun).format(DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm:ss"))
}.getOrDefault("—")
internal fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else
    (0 until length()).mapNotNull(::optJSONObject)
internal fun JSONObject?.rows(key: String) = this?.optJSONArray(key).objects()
internal fun JSONObject?.value(key: String, fallback: String = "—"): String =
    if (this == null || isNull(key)) fallback else optString(key, fallback)

private val Context.prefs by preferencesDataStore("smartaccess")
private val serverKey = stringPreferencesKey("server")
private val tokenKey = stringPreferencesKey("token")
private val expiryKey = stringPreferencesKey("expiry")
private val profileKey = stringPreferencesKey("profile")
private val themeKey = stringPreferencesKey("theme")
private val remindersKey = booleanPreferencesKey("notifications")
private val buildingKey = stringPreferencesKey("building")
private val originKey = stringPreferencesKey("monitoring_origin")
internal val defaultServer = if (BuildConfig.FLAVOR == "usuario" && BuildConfig.USER_SERVER.isNotBlank())
    BuildConfig.USER_SERVER else if (BuildConfig.DEBUG) "http://172.16.1.203:3001" else ""

@Entity(tableName = "snapshots")
data class Snapshot(@PrimaryKey val id: String, val payload: String, val time: Long)

@Dao
interface CacheDao {
    @Query("SELECT * FROM snapshots WHERE id = :id") suspend fun get(id: String): Snapshot?
    @Insert(onConflict = OnConflictStrategy.REPLACE) suspend fun put(entry: Snapshot)
    @Query("DELETE FROM snapshots") suspend fun clear()
}
@Database(entities = [Snapshot::class], version = 1, exportSchema = false)
abstract class Cache : RoomDatabase() { abstract fun snapshots(): CacheDao }

private object Vault {
    private const val alias = "SmartAccess.session"
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }
    fun seal(text: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        return Base64.encodeToString(cipher.iv + cipher.doFinal(text.toByteArray()), Base64.NO_WRAP)
    }
    fun open(encrypted: String): String {
        val bytes = Base64.decode(encrypted, Base64.NO_WRAP)
        return Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
            doFinal(bytes.copyOfRange(12, bytes.size)).decodeToString()
        }
    }
}

interface Api {
    @GET suspend fun get(@Url route: String, @Header("Authorization") authorization: String?): Response<ResponseBody>
    @POST suspend fun post(@Url route: String, @Header("Authorization") authorization: String?, @Body body: RequestBody): Response<ResponseBody>
    @PUT suspend fun put(@Url route: String, @Header("Authorization") authorization: String, @Body body: RequestBody): Response<ResponseBody>
    @PATCH suspend fun patch(@Url route: String, @Header("Authorization") authorization: String, @Body body: RequestBody): Response<ResponseBody>
}

data class UiState(
    val initialized: Boolean = false, val user: JSONObject? = null, val server: String = defaultServer,
    val dashboard: JSONObject? = null, val building: String = "", val connected: Boolean = false,
    val time: Long = 0, val busy: Boolean = false, val error: String? = null,
    val theme: String = "Sistema", val notifications: Boolean = true,
    val origin: String = "fisico", val snapshotLive: Boolean = false
)
private class ApiFailure(val code: Int, message: String) : Exception(message)

class SmartViewModel(application: Application) : AndroidViewModel(application) {
    private val userEdition = BuildConfig.FLAVOR == "usuario"
    private val prefs = application.prefs
    private val cache = Room.databaseBuilder(application, Cache::class.java, "smartaccess-cache").build().snapshots()
    private val model = MutableStateFlow(UiState())
    val state = model.asStateFlow()
    private val refresh = Channel<Unit>(Channel.CONFLATED)
    private var socket: Socket? = null
    private var token: String? = null
    private var expiry = Instant.EPOCH
    private var epoch = 0L
    private var foreground = false
    private var seenAlerts: Set<String>? = null
    private var endpoint: Pair<String, Api>? = null
    private val notificationManager = application.getSystemService(NotificationManager::class.java)

    init {
        if (!userEdition) notificationManager.createNotificationChannel(NotificationChannel("alerts", "Alertas de aforo", NotificationManager.IMPORTANCE_DEFAULT))
        viewModelScope.launch {
            val settings = prefs.data.first()
            model.update { it.copy(server = settings[serverKey] ?: defaultServer, theme = settings[themeKey] ?: "Sistema",
                notifications = settings[remindersKey] ?: true,
                origin = if (userEdition && settings[originKey] == "simulador") "simulador" else "fisico") }
            runCatching {
                expiry = Instant.parse(settings[expiryKey])
                if (expiry.isAfter(Instant.now())) {
                    token = Vault.open(requireNotNull(settings[tokenKey]))
                    val identity = JSONObject(Vault.open(requireNotNull(settings[profileKey])))
                    model.update { it.copy(user = identity, building = settings[buildingKey].orEmpty()) }
                    loadSnapshot()
                    if (foreground) connect()
                }
            }
            model.update { it.copy(initialized = true) }
        }
        viewModelScope.launch {
            for (change in refresh) {
                sync()
                delay(550)
            }
        }
        viewModelScope.launch {
            while (true) {
                delay(15000)
                if (foreground && token != null) refresh.trySend(Unit)
            }
        }
    }

    private fun api(): Api {
        val url = model.value.server
        endpoint?.takeIf { it.first == url }?.let { return it.second }
        return Retrofit.Builder().baseUrl(url.trimEnd('/') + "/").build().create(Api::class.java)
            .also { endpoint = url to it }
    }

    private suspend fun bytes(method: String, route: String, data: JSONObject? = null): ByteArray {
        val auth = token?.let { "Bearer $it" }
        val request = (data ?: JSONObject()).toString().toRequestBody("application/json".toMediaType())
        val response = when (method) {
            "POST" -> api().post(route, auth, request)
            "PUT" -> api().put(route, requireNotNull(auth), request)
            "PATCH" -> api().patch(route, requireNotNull(auth), request)
            else -> api().get(route, auth)
        }
        if (!response.isSuccessful) {
            val message = response.errorBody()?.use { runCatching { JSONObject(it.string()).optString("error") }.getOrNull() }
            throw ApiFailure(response.code(), message?.takeIf(String::isNotBlank) ?: "Error HTTP ${response.code()}")
        }
        return response.body()?.use { it.bytes() } ?: byteArrayOf()
    }

    fun login(server: String, email: String, password: String, remember: Boolean) = viewModelScope.launch {
        model.update { it.copy(busy = true, error = null) }
        try {
            val url = server.trim().trimEnd('/')
            val uri = URI(url)
            require(uri.scheme in listOf("https", "http") && uri.host != null && uri.userInfo == null &&
                uri.path.isNullOrEmpty() && uri.query == null && uri.fragment == null) { "Escribe la URL del servidor." }
            require(uri.scheme == "https" || (BuildConfig.DEBUG && uri.host in setOf("172.16.1.203", "10.0.2.2"))) { "Usa HTTPS para servidores externos." }
            require(android.util.Patterns.EMAIL_ADDRESS.matcher(email.trim()).matches() && password.isNotBlank()) { "Revisa el correo y la contraseña." }
            model.update { it.copy(server = url) }
            val result = JSONObject(bytes("POST", "api/login", JSONObject().put("correo", email.trim()).put("password", password)
                .put("recordar", remember)).decodeToString())
            val newToken = result.getString("token")
            val identity = result.getJSONObject("usuario")
            val newExpiry = result.getString("vence")
            val sealed = if (remember) Vault.seal(newToken) to Vault.seal(identity.toString()) else null
            prefs.edit {
                it[serverKey] = url
                it.remove(tokenKey); it.remove(expiryKey); it.remove(profileKey); it.remove(buildingKey)
                if (sealed != null) { it[tokenKey] = sealed.first; it[profileKey] = sealed.second; it[expiryKey] = newExpiry }
            }
            cache.clear()
            epoch++
            token = newToken
            expiry = Instant.parse(newExpiry)
            model.update { it.copy(user = identity, building = "", dashboard = null, time = 0L) }
            if (foreground) connect()
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { model.update { it.copy(error = message(e)) } }
        finally { model.update { it.copy(busy = false) } }
    }

    fun allowed(module: String, write: Boolean = false): Boolean {
        val user = model.value.user ?: return false
        if (user.optString("rol_id") == "administrador") return true
        val perms = user.optJSONObject("permisos") ?: return false
        return if (write) perms.optBoolean(module) else perms.has(module)
    }

    fun foreground(active: Boolean) {
        foreground = active
        if (active && token != null) connect()
        if (!active) {
            socket?.apply { off(); disconnect() }
            socket = null
            model.update { it.copy(connected = false, snapshotLive = false) }
        }
    }

    private fun connect() {
        if (socket == null && allowed("monitoreo")) {
            val options = IO.Options.builder().setAuth(mapOf("token" to requireNotNull(token)))
                .setForceNew(true).setReconnection(true).build()
            socket = IO.socket(URI(model.value.server), options).apply {
                on(Socket.EVENT_CONNECT) { model.update { it.copy(connected = true) }; refresh.trySend(Unit) }
                on(Socket.EVENT_DISCONNECT) { model.update { it.copy(connected = false, snapshotLive = false) } }
                on(Socket.EVENT_CONNECT_ERROR) { model.update { it.copy(connected = false, snapshotLive = false) } }
                on("cambio") { refresh.trySend(Unit) }
                connect()
            }
        }
        refresh.trySend(Unit)
    }

    private fun cacheId(route: String) = "${model.value.server}|${model.value.user?.optString("id")}|$route"
    private fun dashboardRoute(building: String, origin: String = model.value.origin): String {
        val params = mutableListOf<String>()
        if (building.isNotBlank()) params += "edificio=" + android.net.Uri.encode(building)
        if (userEdition) params += "origen=" + android.net.Uri.encode(origin)
        return "api/dashboard" + if (params.isEmpty()) "" else params.joinToString("&", prefix = "?")
    }
    private suspend fun loadSnapshot() {
        if (!allowed("monitoreo")) return
        val building = model.value.building
        val origin = model.value.origin
        val currentEpoch = epoch
        val entry = cache.get(cacheId(dashboardRoute(building, origin))) ?: return
        if (epoch == currentEpoch && building == model.value.building && origin == model.value.origin &&
            model.value.user != null && model.value.time <= entry.time)
            model.update { it.copy(dashboard = JSONObject(entry.payload), time = entry.time, snapshotLive = false) }
    }

    fun chooseBuilding(id: String) {
        if (id == model.value.building) return
        model.update { it.copy(building = id, dashboard = null, time = 0, snapshotLive = false) }
        viewModelScope.launch {
            prefs.edit { it[buildingKey] = id }
            loadSnapshot()
            refresh.trySend(Unit)
        }
    }

    fun chooseOrigin(origin: String) {
        if (!userEdition || origin !in setOf("fisico", "simulador") || model.value.origin == origin) return
        model.update { it.copy(origin = origin, building = "", dashboard = null, time = 0, snapshotLive = false, error = null) }
        viewModelScope.launch {
            prefs.edit { it[originKey] = origin; it.remove(buildingKey) }
            loadSnapshot()
            refresh.trySend(Unit)
        }
    }

    private suspend fun sync() {
        val currentEpoch = epoch
        val currentToken = token ?: return
        if (expiry.isBefore(Instant.now())) { clearSession(); return }
        val building = model.value.building
        val origin = model.value.origin
        try {
            val identity = JSONObject(bytes("GET", "api/perfil").decodeToString())
            if (epoch != currentEpoch || token != currentToken) return
            val changed = model.value.user.toString() != identity.toString()
            model.update { it.copy(user = identity) }
            if (changed) prefs.edit { if (it[tokenKey] != null) it[profileKey] = Vault.seal(identity.toString()) }
            if (!allowed("monitoreo")) {
                socket?.apply { off(); disconnect() }
                socket = null
                model.update { it.copy(dashboard = null, connected = false, time = 0) }
                return
            }
            val route = dashboardRoute(building, origin)
            val content = bytes("GET", route).decodeToString()
            val dashboard = JSONObject(content)
            if (epoch != currentEpoch || token != currentToken || building != model.value.building || origin != model.value.origin) return
            val now = System.currentTimeMillis()
            cache.put(Snapshot(cacheId(route), content, now))
            model.update { if (it.building == building && it.origin == origin && epoch == currentEpoch)
                it.copy(dashboard = dashboard, time = now, error = null, snapshotLive = true,
                    connected = if (userEdition) socket?.connected() == true else it.connected) else it }
            if (!userEdition) alert(dashboard.rows("alertas"))
        } catch (e: CancellationException) { throw e }
        catch (e: ApiFailure) {
            if (epoch != currentEpoch || origin != model.value.origin || building != model.value.building) return
            if (e.code == 401) clearSession()
            else if (e.code == 404 && building.isNotBlank() && model.value.building == building) chooseBuilding("")
            else model.update { it.copy(connected = false, snapshotLive = false, error = e.message) }
        } catch (e: Exception) {
            if (epoch == currentEpoch && origin == model.value.origin && building == model.value.building)
                model.update { it.copy(connected = false, snapshotLive = false, error = message(e)) }
        }
    }

    private fun alert(alerts: List<JSONObject>) {
        val previous = seenAlerts
        val ids = alerts.map { it.optString("id") }.toSet()
        seenAlerts = (previous.orEmpty() + ids).takeLastBounded()
        if (previous == null || !model.value.notifications || !foreground) return
        alerts.filter { it.optString("id") !in previous && it.isNull("resuelta") }.forEach {
            val intent = android.content.Intent(getApplication(), MainActivity::class.java)
            val pending = PendingIntent.getActivity(getApplication(), 0, intent, PendingIntent.FLAG_IMMUTABLE)
            runCatching {
                notificationManager.notify(it.optInt("id"), Notification.Builder(getApplication(), "alerts")
                    .setSmallIcon(android.R.drawable.stat_notify_more).setContentTitle(it.optString("importancia"))
                    .setContentText(it.optString("mensaje")).setContentIntent(pending).setAutoCancel(true).build())
            }
        }
    }

    suspend fun read(route: String): Pair<String, Boolean> {
        val currentEpoch = epoch
        val id = cacheId(route)
        return try {
            val payload = bytes("GET", route).decodeToString()
            if (epoch != currentEpoch) throw CancellationException()
            cache.put(Snapshot(id, payload, System.currentTimeMillis()))
            payload to false
        } catch (e: java.io.IOException) {
            val saved = cache.get(id) ?: throw e
            saved.payload to true
        } catch (e: ApiFailure) {
            if (e.code == 401 && epoch == currentEpoch) clearSession()
            throw e
        }
    }

    suspend fun save(method: String, route: String, data: JSONObject) {
        bytes(method, route, data)
        refresh.trySend(Unit)
    }

    suspend fun visionStatus(): JSONObject = JSONObject(bytes("GET", "api/vision/status").decodeToString())

    suspend fun visionFrame(device: String): ByteArray =
        bytes("GET", "api/vision/"+android.net.Uri.encode(device)+"/frame")

    suspend fun report(parameters: String): ByteArray = bytes("GET", "api/reportes?$parameters")

    fun logout() = viewModelScope.launch {
        try { withTimeoutOrNull(1800) { bytes("POST", "api/logout") } }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { }
        clearSession()
    }

    private suspend fun clearSession() {
        epoch++
        token = null
        seenAlerts = null
        socket?.apply { off(); disconnect() }
        socket = null
        model.update { it.copy(user = null, dashboard = null, connected = false, time = 0, building = "", error = null) }
        prefs.edit { it.remove(tokenKey); it.remove(profileKey); it.remove(expiryKey); it.remove(buildingKey) }
        cache.clear()
    }

    fun settings(theme: String, notifications: Boolean) = viewModelScope.launch {
        prefs.edit { it[themeKey] = theme; it[remindersKey] = notifications }
        model.update { it.copy(theme = theme, notifications = notifications) }
    }

    private fun Set<String>.takeLastBounded() = toList().takeLast(300).toSet()
}

internal fun message(error: Throwable): String = when (error) {
    is java.io.IOException -> "Sin conexión con el servidor."
    else -> error.message ?: "Ocurrió un error."
}
