package mx.upb.smartaccess

import android.Manifest
import android.os.Bundle
import android.content.pm.PackageManager
import android.graphics.Color as AndroidColor
import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.*
import org.json.JSONObject
import java.time.Instant

internal val Navy = Color(0xFF102D4F)
internal val Blue = Color(0xFF2563EB)
internal val LightBlue = Color(0xFFDBEAFE)
internal val Green = Color(0xFF16A34A)
internal val Red = Color(0xFFDC2626)
internal val Amber = Color(0xFFF59E0B)
internal val moduleNames = linkedMapOf("edificios" to "Edificios", "accesos" to "Accesos", "dispositivos" to "Dispositivos",
    "alertas" to "Alertas", "reportes" to "Reportes", "usuarios" to "Usuarios", "roles" to "Roles y permisos",
    "auditoria" to "Auditoría", "configuracion" to "Configuración", "perfil" to "Mi perfil")
private data class Tab(val route: String, val label: String, val icon: ImageVector)
private val tabs = listOf(Tab("inicio", "Inicio", Symbols.home), Tab("monitoreo", "Monitoreo", Symbols.monitor),
    Tab("historial", "Historial", Symbols.history), Tab("estadisticas", "Estadísticas", Symbols.stats),
    Tab("mas", "Más", Symbols.more))

class MainActivity : ComponentActivity() {
    private val model by viewModels<SmartViewModel>()
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        window.statusBarColor = AndroidColor.rgb(16, 45, 79)
        WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightStatusBars = false
        setContent {
            val state by model.state.collectAsStateWithLifecycle()
            val dark = state.theme == "Oscuro" || (state.theme == "Sistema" && isSystemInDarkTheme())
            val colors = if (dark) darkColorScheme(primary = Color(0xFF93B6FF), background = Color(0xFF0E1829),
                surface = Color(0xFF17253B), surfaceVariant = Color(0xFF26374F), secondaryContainer = Navy,
                onSecondaryContainer = LightBlue)
            else lightColorScheme(primary = Blue, background = Color(0xFFF5F7FA), surface = Color.White,
                onSurface = Color(0xFF0F172A), onSurfaceVariant = Color(0xFF64748B), primaryContainer = LightBlue,
                onPrimaryContainer = Navy, surfaceVariant = Color(0xFFE8EEF6), secondaryContainer = LightBlue,
                onSecondaryContainer = Navy)
            MaterialTheme(colorScheme = colors) {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    when {
                        !state.initialized -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                        state.user == null -> Login(state, submit = model::login)
                        else -> Shell(state, model) {
                            if (android.os.Build.VERSION.SDK_INT >= 33 &&
                                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                                askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
                        }
                    }
                }
            }
        }
    }
    override fun onStart() { super.onStart(); model.foreground(true) }
    override fun onStop() { model.foreground(false); super.onStop() }
}

@Composable
internal fun Login(state: UiState, configureServer: Boolean = true, submit: (String, String, String, Boolean) -> Unit) {
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var visible by remember { mutableStateOf(false) }
    var rememberSession by rememberSaveable { mutableStateOf(true) }
    var endpoint by rememberSaveable { mutableStateOf(state.server) }
    var serverEditor by rememberSaveable { mutableStateOf(false) }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 490.dp).verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Image(painterResource(R.drawable.logo), "Logotipo SmartAccess", Modifier.size(72.dp))
            Text("SmartAccess", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
            Text("Universidad Politécnica de Bacalar", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Panel {
                Text("Iniciar sesión", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Field(email, { email = it }, "Correo electrónico", KeyboardType.Email)
                OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(), label = { Text("Contraseña") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = { IconButton({ visible = !visible }) {
                        Icon(if (visible) Symbols.hidden else Symbols.visible, if (visible) "Ocultar contraseña" else "Mostrar contraseña")
                    } })
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(rememberSession, { rememberSession = it })
                    Text("Recordar sesión")
                }
                state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                Button({ submit(endpoint, email, password, rememberSession) }, Modifier.fillMaxWidth(), enabled = !state.busy) {
                    if (state.busy) CircularProgressIndicator(Modifier.size(20.dp), color = MaterialTheme.colorScheme.onPrimary, strokeWidth = 2.dp)
                    else Text("Iniciar sesión")
                }
            }
            if (configureServer) {
                TextButton({ serverEditor = !serverEditor }) { Text("Configurar servidor") }
                if (serverEditor) Field(endpoint, { endpoint = it }, "URL del servidor", KeyboardType.Uri)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Shell(state: UiState, model: SmartViewModel, permission: () -> Unit) {
    val nav = rememberNavController()
    val current = nav.currentBackStackEntryAsState().value?.destination?.route ?: "inicio"
    val permitted = tabs.filter { it.route == "mas" || model.allowed(if (it.route == "inicio") "monitoreo" else it.route) }
    val isPrimary = tabs.any { it.route == current }
    val start = if (model.allowed("monitoreo")) "inicio" else "mas"
    val allowed = current in listOf("mas", "configuracion", "perfil") || model.allowed(if (current == "inicio") "monitoreo" else current)
    LaunchedEffect(current, allowed) {
        if (!allowed) nav.navigate(start) { popUpTo(nav.graph.findStartDestination().id); launchSingleTop = true }
    }
    Scaffold(containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(title = {
                Column {
                    Text(if (current == "inicio") "SmartAccess" else tabs.find { it.route == current }?.label
                        ?: moduleNames[current].orEmpty(), fontWeight = FontWeight.Bold, color = Color.White)
                    if (current == "inicio") Text("Universidad Politécnica de Bacalar", style = MaterialTheme.typography.labelSmall, color = LightBlue)
                }
            }, navigationIcon = {
                if (!isPrimary) IconButton({ nav.popBackStack() }) { Icon(Symbols.back, "Volver", tint = Color.White) }
                else if (current == "inicio") Image(painterResource(R.drawable.logo), null, Modifier.padding(start = 12.dp).size(42.dp))
            }, actions = {
                if (model.allowed("alertas")) IconButton({ nav.navigate("alertas") { launchSingleTop = true } }) {
                    Icon(Symbols.bell, "Alertas", tint = Color.White)
                }
            }, colors = TopAppBarDefaults.topAppBarColors(containerColor = Navy))
        }, bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                permitted.forEach { tab ->
                    NavigationBarItem(selected = current == tab.route || (tab.route == "mas" && !isPrimary), onClick = {
                        nav.navigate(tab.route) { popUpTo(nav.graph.findStartDestination().id) { saveState = true }; launchSingleTop = true; restoreState = true }
                    }, icon = { Icon(tab.icon, null) }, label = { Text(tab.label, maxLines = 1) })
                }
            }
        }) { padding ->
        NavHost(nav, start, Modifier.padding(padding)) {
            composable("inicio") { if (model.allowed("monitoreo")) Dashboard(state, model, false) }
            composable("monitoreo") { if (model.allowed("monitoreo")) Dashboard(state, model, true) }
            composable("historial") { if (model.allowed("historial")) HistoryScreen(model, state) }
            composable("estadisticas") { if (model.allowed("estadisticas")) StatsScreen(model, state) }
            composable("mas") {
                Page {
                    moduleNames.forEach { (id, name) ->
                        if (id in listOf("configuracion", "perfil") || model.allowed(id)) Panel(Modifier.clickable { nav.navigate(id) }) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(name, fontWeight = FontWeight.Medium)
                                Icon(Symbols.next, null)
                            }
                        }
                    }
                    var confirm by remember { mutableStateOf(false) }
                    OutlinedButton({ confirm = true }, Modifier.fillMaxWidth()) {
                        Icon(Symbols.exit, null); Spacer(Modifier.width(8.dp)); Text("Cerrar sesión")
                    }
                    if (confirm) AlertDialog(onDismissRequest = { confirm = false }, title = { Text("Cerrar sesión") },
                        text = { Text("Confirma el cierre de tu sesión en este dispositivo.") },
                        confirmButton = { TextButton({ confirm = false; model.logout() }) { Text("Cerrar sesión") } },
                        dismissButton = { TextButton({ confirm = false }) { Text("Cancelar") } })
                }
            }
            moduleNames.forEach { (route, _) ->
                composable(route) {
                    if (route in listOf("configuracion", "perfil") || model.allowed(route)) when (route) {
                        "configuracion" -> Page {
                            Panel {
                                Choice("Apariencia", state.theme, listOf("Sistema", "Claro", "Oscuro").map { it to it }) {
                                    model.settings(it, state.notifications)
                                }
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    Switch(state.notifications, { model.settings(state.theme, it); if (it) permission() })
                                    Text("Notificaciones locales")
                                }
                                TextButton(permission) { Text("Autorizar notificaciones en Android") }
                                Text(state.server, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        "perfil" -> Page {
                            Panel {
                                Heading(state.user.value("nombre"))
                                Text(state.user.value("correo"))
                                Text(roleLabel(state.user.value("rol_id")))
                            }
                        }
                        "reportes" -> ReportsScreen(model, state)
                        "roles" -> RolesScreen(model, state)
                        else -> CatalogScreen(route, model, state)
                    }
                }
            }
        }
    }
}

@Composable
internal fun Page(content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.widthIn(max = 760.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
    }
}

@Composable
internal fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Card(modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp), colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

@Composable internal fun Heading(title: String) = Text(title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
@Composable internal fun Field(value: String, change: (String) -> Unit, label: String, type: KeyboardType = KeyboardType.Text) {
    OutlinedTextField(value, change, Modifier.fillMaxWidth(), label = { Text(label) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = type))
}

@Composable
internal fun Choice(label: String, selected: String, items: List<Pair<String, String>>, change: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton({ open = true }, Modifier.fillMaxWidth(), enabled = items.isNotEmpty()) {
            Text(label + " · " + (items.find { it.first == selected }?.second ?: "Seleccionar"), Modifier.weight(1f))
            Icon(Symbols.down, null)
        }
        DropdownMenu(open, { open = false }) {
            items.forEach { (id, name) -> DropdownMenuItem(text = { Text(name) }, onClick = { change(id); open = false }) }
        }
    }
}

@Composable
internal fun SyncLine(state: UiState) {
    val label = if (state.connected) "En tiempo real" else "Sin conexión en tiempo real"
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(Symbols.status, null, Modifier.size(12.dp), tint = if (state.connected) Green else Amber)
        Text(label, style = MaterialTheme.typography.labelMedium)
    }
    if (!state.connected) Text(if (state.time == 0L) "Todavía no hay datos sincronizados."
        else "Datos guardados · " + dateTime(Instant.ofEpochMilli(state.time).toString()), style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun Dashboard(state: UiState, model: SmartViewModel, monitor: Boolean) = Page {
    SyncLine(state)
    state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    val snapshot = state.dashboard
    if (snapshot != null) {
        val id = snapshot.optString("edificio")
        val buildings = snapshot.rows("edificios")
        val building = buildings.find { it.optString("id") == id }
        Choice("Edificio", id, buildings.map { it.optString("id") to it.optString("nombre") }, model::chooseBuilding)
        val occupancyAvailable = building?.optBoolean("aforo_disponible", true) ?: false
        val count = building?.optInt("aforo") ?: 0
        val capacity = building?.optInt("capacidad") ?: 0
        val fraction = if (capacity > 0) count.toFloat() / capacity else 0f
        val progress by animateFloatAsState(fraction.coerceIn(0f, 1f), label = "Aforo")
        val color = when { fraction >= 1f -> Red; fraction >= .8f -> Amber; else -> Blue }
        if (building == null) Text("No hay edificios activos.")
        else Panel {
            Text("AFORO ACTUAL", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(if (occupancyAvailable) count.toString() else "No disponible", Modifier.testTag("aforoActual"), style = MaterialTheme.typography.displayLarge, fontWeight = FontWeight.Bold)
                    if (occupancyAvailable) Text("de $capacity personas")
                    Text(if (building.optBoolean("demostrativo")) "Origen · Simulador" else "Origen · Sensores físicos",
                        color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelMedium)
                }
                if (occupancyAvailable) Box(Modifier.size(106.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(progress = { progress }, Modifier.fillMaxSize(), color = color,
                        strokeWidth = 10.dp, trackColor = MaterialTheme.colorScheme.surfaceVariant)
                    Text("${(fraction * 100).toInt()} %", fontWeight = FontWeight.Bold)
                }
            }
        }
        val stats = snapshot.optJSONObject("stats")
        val summary = stats?.optJSONObject("summary")
        if (!monitor) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(Triple("Entradas", summary.value("entradas", "0"), Green),
                    Triple("Salidas", summary.value("salidas", "0"), Red), Triple("Hora pico", summary.value("pico"), Blue)).forEach {
                    Panel(Modifier.weight(1f)) { Text(it.first, style = MaterialTheme.typography.labelSmall); Text(it.second, color = it.third, fontWeight = FontWeight.Bold) }
                }
            }
            HourlyChart("Flujo de hoy", stats.rows("hours"))
            FlowChart("Conteo por puerta de hoy", stats.rows("access"))
        }
        val devices = snapshot.rows("dispositivos")
        Panel {
            Heading(if (monitor) "Estado de los sensores" else "Dispositivos conectados")
            Text("${devices.count { it.optBoolean("conectado") }} de ${devices.size} conectados")
            devices.forEach {
                Text(it.value("nombre") + " · " + source(it.value("origen")) + " · " +
                    when (it.optString("estado_contador")) {
                        "conectado" -> "Conectado"
                        "desconectado" -> "Desconectado"
                        "sin_comunicacion" -> "Sin comunicación"
                        "pausado" -> "Monitoreo pausado"
                        else -> if (it.optBoolean("conectado")) "Conectado" else "Sin conexión"
                    }, style = MaterialTheme.typography.bodySmall)
                if (it.optBoolean("vision_activa")) {
                    Text("Visión artificial · Aforo del acceso " + it.value("vision_aforo", "No disponible"), style = MaterialTheme.typography.bodySmall)
                } else if (!it.isNull("contador_entradas")) {
                    Text("Acumulados del nodo · Entradas "+it.value("contador_entradas")+" · Salidas "+it.value("contador_salidas"), style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        if (monitor && model.allowed("vision")) {
            val active = devices.firstOrNull { it.optBoolean("vision_activa") }?.optString("id")
            VisionViewer(model, active)
        }
        val events = snapshot.rows("eventos")
        if (monitor) {
            Heading("Puertas monitoreadas")
            snapshot.rows("accesos").forEach { door ->
                val movement = events.find { it.optString("acceso_id") == door.optString("id") }
                val fresh = movement?.let { runCatching { Instant.parse(it.optString("fecha")).plusSeconds(6).isAfter(Instant.now()) }.getOrDefault(false) } == true
                DoorCard(door, movement, fresh && state.connected)
            }
        } else {
            val alerts = snapshot.rows("alertas")
            if (model.allowed("alertas")) {
                Heading("Alertas recientes")
                if (alerts.isEmpty()) Text("Sin alertas recientes.")
                alerts.take(3).forEach { AlertCard(it) }
            }
        }
        Heading("Últimos movimientos")
        if (events.isEmpty()) Text("Todavía no se registran movimientos.")
        events.take(if (monitor) 10 else 5).forEach { EventCard(it) }
    }
}

@Composable
private fun VisionViewer(model: SmartViewModel, device: String?) {
    var show by rememberSaveable(device) { mutableStateOf(false) }
    var frame by remember(device) { mutableStateOf<ImageBitmap?>(null) }
    var available by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(show, device) {
        do {
            try {
                available = model.visionStatus().optBoolean("procesador")
                if (show && device != null && available == true) {
                    val jpeg = model.visionFrame(device)
                    frame = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size)?.asImageBitmap()
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (!show) available = null
            }
            delay(if (show) 700L else 5000L)
        } while (true)
    }
    Panel {
        Heading("Visión artificial")
        Text(when (available) {
            true -> "Procesador disponible"
            false -> "Procesador sin comunicación"
            null -> "Estado sin confirmar"
        })
        if (device != null) {
            TextButton(onClick = { show = !show }) { Text(if (show) "Ocultar video" else "Ver video procesado") }
            if (show) {
                val image = frame
                if (image == null) Text("En espera de un fotograma.")
                else Image(image, "Fotograma procesado de la cámara", modifier = Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun DoorCard(door: JSONObject, movement: JSONObject?, fresh: Boolean) {
    val entry = movement?.optString("tipo") == "entrada"
    val offset by androidx.compose.animation.core.animateDpAsState(if (!fresh) 0.dp else if (entry) 12.dp else (-12).dp, label = "Cruce")
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            Icon(Symbols.door, null, Modifier.size(42.dp), tint = MaterialTheme.colorScheme.primary)
            if (fresh) Row(Modifier.offset(x = offset)) {
                Icon(if (entry) Symbols.forward else Symbols.back, null, tint = if (entry) Green else Red)
                Icon(Symbols.person, null, tint = if (entry) Green else Red)
            }
            Column {
                Heading(door.value("nombre"))
                Text(if (!fresh) "En espera" else (if (entry) "Ingresan " else "Salen ") + movement.value("confirmado") + " · " + source(movement.value("origen")))
            }
        }
    }
}

internal fun roleLabel(role: String) = role.replaceFirstChar { it.uppercase() }
internal fun source(source: String) = when (source) { "simulador" -> "Simulador"; "fisico" -> "Sensor físico"; else -> "—" }

@Composable
internal fun EventCard(event: JSONObject) {
    val entry = event.optString("tipo") == "entrada"
    Panel {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text((if (entry) "Entrada" else "Salida") + " · " + event.value("confirmado"), color = if (entry) Green else Red, fontWeight = FontWeight.Bold)
            Text(if (event.optJSONObject("vision") != null) "Visión artificial" else source(event.value("origen")), style = MaterialTheme.typography.labelMedium)
        }
        if (event.value("cantidad") != event.value("confirmado")) Text("Detectadas: " + event.value("cantidad"), style = MaterialTheme.typography.labelSmall)
        Text(event.value("edificio") + " · " + event.value("acceso"))
        Text(event.value("dispositivo_id") + " · " + dateTime(event.value("fecha")), style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
internal fun AlertCard(alert: JSONObject, action: (@Composable () -> Unit)? = null) = Panel {
    Text(alert.value("importancia"), color = when (alert.value("importancia")) { "Crítica" -> Red; "Advertencia" -> Amber; else -> Blue },
        fontWeight = FontWeight.Bold)
    Text(alert.value("mensaje"))
    Text(dateTime(alert.value("fecha")) + when { !alert.isNull("atendida") -> " · Atendida"; !alert.isNull("resuelta") -> " · Resuelta"; else -> "" },
        style = MaterialTheme.typography.bodySmall)
    action?.invoke()
}
