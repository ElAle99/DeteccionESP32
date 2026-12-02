package mx.upb.smartaccess

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val campusTime = ZoneId.of("America/Cancun")
private val fullDate = DateTimeFormatter.ofPattern("EEEE d 'de' MMMM · HH:mm:ss", Locale.forLanguageTag("es-MX")).withZone(campusTime)
private val updateDate = DateTimeFormatter.ofPattern("d MMM · HH:mm:ss", Locale.forLanguageTag("es-MX")).withZone(campusTime)
private val editionColors = lightColorScheme(
    primary = Color(0xFF00695D), primaryContainer = Color(0xFFD2F2E9),
    onPrimaryContainer = Color(0xFF003A33), background = Color(0xFFF1F6F6),
    surface = Color.White, onSurface = Color(0xFF142C35), onSurfaceVariant = Color(0xFF455F65)
)

class UserMonitorActivity : ComponentActivity() {
    private val model by viewModels<SmartViewModel>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            val state by model.state.collectAsStateWithLifecycle()
            MaterialTheme(colorScheme = editionColors) {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    when {
                        !state.initialized -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                        state.user == null -> Login(state, configureServer = false, submit = model::login)
                        else -> UserMonitor(state, model.allowed("monitoreo"), model::chooseOrigin, model::chooseBuilding) { model.logout() }
                    }
                }
            }
        }
    }

    override fun onStart() { super.onStart(); model.foreground(true) }
    override fun onStop() { model.foreground(false); super.onStop() }
}

private fun JSONObject?.count(name: String): Int? {
    val value = this?.opt(name)?.toString()?.toIntOrNull()
    return value?.takeIf { it >= 0 }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun UserMonitor(
    state: UiState, allowed: Boolean, changeOrigin: (String) -> Unit,
    changeBuilding: (String) -> Unit, signOut: () -> Unit
) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) { now = System.currentTimeMillis(); delay(1000) }
    }
    val snapshot = state.dashboard?.takeIf { it.optString("origen") == state.origin }
    val buildings = snapshot.rows("edificios").filter {
        it.optBoolean("activo", true) && it.optBoolean("demostrativo") == (state.origin == "simulador")
    }
    val activeBuilding = buildings.firstOrNull { it.optString("id") == snapshot?.optString("edificio") }
    LaunchedEffect(snapshot, activeBuilding) {
        if (snapshot != null && activeBuilding == null) buildings.firstOrNull()?.optString("id")?.let(changeBuilding)
    }
    val summary = snapshot?.takeIf { activeBuilding != null }?.optJSONObject("stats")?.optJSONObject("summary")
    val occupancy = activeBuilding?.takeIf {
        it.optBoolean("aforo_disponible", true) && it.optBoolean("demostrativo") == (state.origin == "simulador")
    }.count("aforo")
    val fresh = snapshot != null && state.snapshotLive && state.connected && now - state.time in 0L..45000L
    val connection = when {
        fresh -> "En tiempo real"
        snapshot != null -> "Datos no actualizados"
        state.error != null -> "Sin conexión"
        else -> "Conectando…"
    }

    Scaffold(topBar = {
        TopAppBar(title = { Text("SmartAccess", fontWeight = FontWeight.Bold) },
            actions = { TextButton(onClick = signOut) { Text("Cerrar sesión") } })
    }) { inset ->
        Box(Modifier.fillMaxSize().padding(inset).windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal)),
            contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 960.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text("Universidad Politécnica de Bacalar", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                Text("Monitoreo del campus", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Text(fullDate.format(Instant.ofEpochMilli(now)), color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (!allowed) {
                    Text("Tu cuenta no tiene acceso al monitoreo.")
                    return@Column
                }
                Surface(shape = CircleShape, color = if (fresh) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant) {
                    Text(connection, Modifier.padding(horizontal = 14.dp, vertical = 7.dp).testTag("estadoUsuario"),
                        style = MaterialTheme.typography.labelLarge)
                }
                if (snapshot != null && state.time > 0) {
                    Text("Última actualización · " + updateDate.format(Instant.ofEpochMilli(state.time)),
                        style = MaterialTheme.typography.bodySmall)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    FilterChip(selected = state.origin == "fisico", onClick = { changeOrigin("fisico") }, label = { Text("Datos reales") })
                    FilterChip(selected = state.origin == "simulador", onClick = { changeOrigin("simulador") }, label = { Text("Simulación") })
                }
                if (state.origin == "simulador") Text("Modo de prueba · Datos simulados", color = MaterialTheme.colorScheme.primary)
                if (buildings.isNotEmpty()) {
                    Choice("Edificio", activeBuilding?.optString("id").orEmpty(),
                        buildings.map { it.optString("id") to it.optString("nombre") }, changeBuilding)
                }
                if (snapshot != null && activeBuilding == null) Text("No hay zonas disponibles para este origen.")
                BoxWithConstraints {
                    if (maxWidth >= 560.dp) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Reading("Entradas", summary.count("entradas"), "entradasUsuario", Modifier.weight(1f))
                        Reading("Salidas", summary.count("salidas"), "salidasUsuario", Modifier.weight(1f))
                        Reading("Ocupación", occupancy, "ocupacionUsuario", Modifier.weight(1f))
                    } else Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Reading("Entradas", summary.count("entradas"), "entradasUsuario", Modifier.weight(1f))
                            Reading("Salidas", summary.count("salidas"), "salidasUsuario", Modifier.weight(1f))
                        }
                        Reading("Ocupación", occupancy, "ocupacionUsuario", Modifier.fillMaxWidth())
                    }
                }
                if (occupancy == null && snapshot != null) Text("Ocupación no disponible para esta zona.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text("Accesos monitoreados", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                val accesses = snapshot.takeIf { activeBuilding != null }.rows("accesos").filter { it.optBoolean("activo", true) }
                if (accesses.isEmpty()) Text("Sin accesos disponibles.")
                accesses.forEach { access ->
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                        Text(access.value("nombre", "Acceso"), Modifier.fillMaxWidth().padding(16.dp),
                            style = MaterialTheme.typography.titleSmall)
                    }
                }
            }
        }
    }
}

@Composable
private fun Reading(label: String, value: Int?, tag: String, modifier: Modifier = Modifier) {
    Card(modifier, colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            AnimatedContent(value, Modifier.testTag(tag), label = label, transitionSpec = {
                val direction = if ((targetState ?: 0) >= (initialState ?: 0)) 1 else -1
                ((fadeIn(tween(180)) + slideInVertically(tween(220)) { direction * it / 3 }) togetherWith
                    (fadeOut(tween(130)) + slideOutVertically(tween(170)) { -direction * it / 3 }))
                    .using(SizeTransform(clip = true))
            }) { number ->
                Text(number?.toString() ?: "—", style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
            }
        }
    }
}
