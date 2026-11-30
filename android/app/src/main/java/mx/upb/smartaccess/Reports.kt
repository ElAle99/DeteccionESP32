package mx.upb.smartaccess

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import kotlinx.coroutines.*
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder
import java.time.LocalDate
import java.time.temporal.ChronoUnit

internal fun parameters(vararg pairs: Pair<String, String>): String = pairs.filter { it.second.isNotBlank() }
    .joinToString("&") { (key, value) -> key + "=" + URLEncoder.encode(value, "UTF-8") }

internal data class Loaded(val value: String = "", val offline: Boolean = false, val error: String? = null)

@Composable
internal fun load(model: SmartViewModel, route: String, revision: Any?): Loaded {
    var result by remember(route) { mutableStateOf(Loaded()) }
    LaunchedEffect(route, revision) {
        if (route.isBlank()) return@LaunchedEffect
        try {
            val (payload, offline) = model.read(route)
            result = Loaded(payload, offline)
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { result = result.copy(error = message(e)) }
    }
    return result
}

@Composable
internal fun LoadStatus(result: Loaded) {
    result.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    if (result.offline || (result.error != null && result.value.isNotBlank())) Text("Datos guardados · sin conexión")
    if (result.value.isEmpty() && result.error == null) LinearProgressIndicator(Modifier.fillMaxWidth())
}

@Composable
private fun DateFields(from: String, to: String, changeFrom: (String) -> Unit, changeTo: (String) -> Unit) {
    Field(from, changeFrom, "Desde (AAAA-MM-DD)")
    Field(to, changeTo, "Hasta (AAAA-MM-DD)")
}

private fun validDates(from: String, to: String): Boolean = runCatching {
    val first = from.takeIf(String::isNotBlank)?.let(LocalDate::parse)
    val last = to.takeIf(String::isNotBlank)?.let(LocalDate::parse)
    first == null || last == null || !first.isAfter(last)
}.getOrDefault(false)

@Composable
private fun filterCatalog(model: SmartViewModel, state: UiState): JSONObject? {
    val catalog = load(model, "api/filtros", state.connected)
    return remember(catalog.value) { runCatching { JSONObject(catalog.value) }.getOrNull() }
}

@Composable
internal fun HistoryScreen(model: SmartViewModel, state: UiState) = Page {
    var query by rememberSaveable { mutableStateOf("") }
    var start by rememberSaveable { mutableStateOf("") }
    var end by rememberSaveable { mutableStateOf("") }
    var building by rememberSaveable { mutableStateOf("") }
    var access by rememberSaveable { mutableStateOf("") }
    var type by rememberSaveable { mutableStateOf("") }
    var origin by rememberSaveable { mutableStateOf("") }
    var applied by rememberSaveable { mutableStateOf("") }
    var page by rememberSaveable { mutableIntStateOf(1) }
    var error by remember { mutableStateOf("") }
    val catalog = filterCatalog(model, state)
    val buildings = catalog.rows("edificios").ifEmpty { state.dashboard.rows("edificios") }
    val doors = catalog.rows("accesos").filter { building.isBlank() || it.value("edificio_id") == building }
    Panel {
        Heading("Filtrar movimientos")
        Field(query, { query = it }, "Buscar movimiento")
        Choice("Edificio", building, listOf("" to "Todos") + buildings.map { it.value("id") to it.value("nombre") }) { building = it; access = "" }
        Choice("Puerta", access, listOf("" to "Todas") + doors.map { it.value("id") to it.value("nombre") }) { access = it }
        Choice("Movimiento", type, listOf("" to "Todos", "entrada" to "Entradas", "salida" to "Salidas")) { type = it }
        Choice("Origen", origin, listOf("" to "Todos", "simulador" to "Simulador", "fisico" to "Sensor físico")) { origin = it }
        DateFields(start, end, { start = it }, { end = it })
        Button({
            error = if (validDates(start, end)) "" else "Revisa el rango de fechas."
            if (error.isEmpty()) { applied = parameters("buscar" to query, "desde" to start, "hasta" to end, "edificio" to building,
                "acceso" to access, "tipo" to type, "origen" to origin); page = 1 }
        }) { Text("Aplicar filtros") }
        if (error.isNotBlank()) Text(error, color = MaterialTheme.colorScheme.error)
    }
    val result = load(model, "api/historial?pagina=$page&$applied", state.time / 4000)
    LoadStatus(result)
    if (result.value.isNotBlank()) {
        val listing = JSONObject(result.value)
        val count = listing.optInt("total")
        Text("$count movimientos")
        listing.rows("rows").forEach { EventCard(it) }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            OutlinedButton({ page-- }, enabled = page > 1) { Text("Anterior") }
            OutlinedButton({ page++ }, enabled = page * 20 < count) { Text("Siguiente") }
        }
    }
}

@Composable
internal fun FlowChart(title: String, data: List<JSONObject>) = Panel {
    Heading(title)
    var chosen by remember(title) { mutableStateOf("") }
    var shown by remember(title) { mutableIntStateOf(8) }
    val max = data.maxOfOrNull { it.optInt("entradas") + it.optInt("salidas") }?.coerceAtLeast(1) ?: 1
    if (data.isEmpty()) Text("Sin movimientos en este rango.")
    else {
        val selected = data.find { it.value("etiqueta") == chosen }
        Text(selected?.let { it.value("etiqueta") + " · " + it.value("entradas") + " entradas · " + it.value("salidas") + " salidas" }
            ?: "Toca una barra para ver entradas y salidas.", style = MaterialTheme.typography.bodySmall)
        data.take(shown).forEach { row ->
            TextButton({ chosen = row.value("etiqueta") }, Modifier.fillMaxWidth(), contentPadding = PaddingValues(0.dp)) {
                Text(row.value("etiqueta"), Modifier.weight(.42f), maxLines = 1)
                val entry = row.optInt("entradas")
                val exit = row.optInt("salidas")
                Column(Modifier.weight(.58f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    LinearProgressIndicator(progress = { entry.toFloat() / max }, Modifier.fillMaxWidth(), color = Green)
                    LinearProgressIndicator(progress = { exit.toFloat() / max }, Modifier.fillMaxWidth(), color = Red)
                }
            }
        }
        if (shown < data.size) TextButton({ shown += 16 }) { Text("Ver más") }
    }
}

@Composable
internal fun HourlyChart(title: String, hours: List<JSONObject>) = Panel {
    var selected by remember { mutableStateOf<Int?>(null) }
    val maximum = hours.maxOfOrNull { maxOf(it.optInt("entradas"), it.optInt("salidas")) }?.coerceAtLeast(1) ?: 1
    Heading(title)
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("Entradas", color = Green, style = MaterialTheme.typography.labelMedium)
        Text("Salidas", color = Red, style = MaterialTheme.typography.labelMedium)
    }
    Row(Modifier.fillMaxWidth().height(86.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        hours.forEachIndexed { index, hour ->
            val entries = hour.optInt("entradas").toFloat() / maximum
            val exits = hour.optInt("salidas").toFloat() / maximum
            Row(Modifier.weight(1f).fillMaxHeight().background(
                if (selected == index) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface,
                RoundedCornerShape(3.dp)).clickable { selected = index }.padding(horizontal = 1.dp),
                horizontalArrangement = Arrangement.spacedBy(1.dp), verticalAlignment = Alignment.Bottom) {
                Spacer(Modifier.weight(1f).fillMaxHeight(entries.coerceAtLeast(.025f)).background(Green, RoundedCornerShape(2.dp)))
                Spacer(Modifier.weight(1f).fillMaxHeight(exits.coerceAtLeast(.025f)).background(Red, RoundedCornerShape(2.dp)))
            }
        }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        listOf("00:00", "06:00", "12:00", "18:00", "23:00").forEach {
            Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    val picked = selected?.let(hours::getOrNull)
    Text(picked?.let { it.value("etiqueta") + " · " + it.value("entradas") + " entradas · " + it.value("salidas") + " salidas" }
        ?: "Toca una hora para ver el total.", style = MaterialTheme.typography.bodySmall)
}

@Composable
internal fun StatsScreen(model: SmartViewModel, state: UiState) = Page {
    val today = LocalDate.now(cancun)
    var start by rememberSaveable { mutableStateOf(today.minusDays(6).toString()) }
    var end by rememberSaveable { mutableStateOf(today.toString()) }
    var building by rememberSaveable { mutableStateOf("") }
    var range by rememberSaveable { mutableStateOf(parameters("desde" to start, "hasta" to end)) }
    var comparison by rememberSaveable { mutableStateOf("") }
    var bucket by rememberSaveable { mutableStateOf("hours") }
    var error by remember { mutableStateOf("") }
    val options = listOf("hours" to "Por hora", "days" to "Diaria", "weeks" to "Semanal", "months" to "Mensual", "access" to "Por acceso")
    val buildings = filterCatalog(model, state).rows("edificios").ifEmpty { state.dashboard.rows("edificios") }
    Panel {
        DateFields(start, end, { start = it }, { end = it })
        Choice("Edificio", building, listOf("" to "Todos") + buildings.map { it.value("id") to it.value("nombre") }) { building = it }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button({
                if (!validDates(start, end) || start.isEmpty() || end.isEmpty()) error = "Selecciona un rango válido."
                else { error = ""; range = parameters("desde" to start, "hasta" to end, "edificio" to building); comparison = "" }
            }) { Text("Aplicar") }
            OutlinedButton({
                if (!validDates(start, end) || start.isEmpty() || end.isEmpty()) error = "Selecciona un rango válido."
                else {
                    val first = LocalDate.parse(start)
                    val last = LocalDate.parse(end)
                    val length = ChronoUnit.DAYS.between(first, last) + 1
                    error = ""
                    range = parameters("desde" to start, "hasta" to end, "edificio" to building)
                    comparison = parameters("desde" to first.minusDays(length).toString(), "hasta" to first.minusDays(1).toString(), "edificio" to building)
                }
            }) { Text("Comparar periodo anterior") }
        }
        if (error.isNotBlank()) Text(error, color = MaterialTheme.colorScheme.error)
    }
    val result = load(model, "api/estadisticas?$range", state.time / 4000)
    LoadStatus(result)
    if (result.value.isNotBlank()) {
        val stats = JSONObject(result.value)
        val summary = stats.optJSONObject("summary")
        Panel {
            Heading("Ocupación y afluencia")
            Text("Hora pico: " + summary.value("pico") + " · Entradas: " + summary.value("entradas") + " · Salidas: " + summary.value("salidas"))
            Text("Promedio por registro: " + summary.value("promedio") + " · Máxima registrada: " + summary.value("maximo"))
        }
        Choice("Agrupar", bucket, options) { bucket = it }
        if (bucket == "hours") HourlyChart("Flujo por hora", stats.rows(bucket))
        else FlowChart(options.find { it.first == bucket }?.second ?: "Afluencia", stats.rows(bucket))
        Panel {
            Heading("Aforo actual por edificio")
            stats.rows("occupancy").forEach { row ->
                Text(row.value("etiqueta") + " · " + (if (row.isNull("aforo")) "Aforo no disponible" else row.value("aforo") + "/" + row.value("capacidad")))
                if (!row.isNull("aforo")) LinearProgressIndicator(progress = { (row.optInt("aforo").toFloat() / row.optInt("capacidad").coerceAtLeast(1)).coerceIn(0f, 1f) }, Modifier.fillMaxWidth())
            }
        }
        if (comparison.isNotBlank()) {
            val previous = load(model, "api/estadisticas?$comparison", state.connected)
            LoadStatus(previous)
            if (previous.value.isNotBlank()) {
                val old = JSONObject(previous.value).optJSONObject("summary")
                Panel {
                    Heading("Comparación con el periodo anterior")
                    Text("Entradas: " + summary.value("entradas") + " vs. " + old.value("entradas"))
                    Text("Salidas: " + summary.value("salidas") + " vs. " + old.value("salidas"))
                    Text("Máxima: " + summary.value("maximo") + " vs. " + old.value("maximo"))
                }
            }
        }
    }
}

@Composable
internal fun ReportsScreen(model: SmartViewModel, state: UiState) = Page {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val today = LocalDate.now(cancun)
    var preset by rememberSaveable { mutableStateOf("Diario") }
    var start by rememberSaveable { mutableStateOf(today.toString()) }
    var end by rememberSaveable { mutableStateOf(today.toString()) }
    var building by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var output by remember { mutableStateOf<File?>(null) }
    val buildings = filterCatalog(model, state).rows("edificios").ifEmpty { state.dashboard.rows("edificios") }
    val saveFile = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        val file = output
        if (uri != null && file != null) scope.launch {
            try { withContext(Dispatchers.IO) { context.contentResolver.openOutputStream(uri)?.use { stream -> file.inputStream().use { it.copyTo(stream) } }
                ?: error("No se pudo guardar el archivo.") } }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = message(e) }
        }
    }
    Panel {
        Choice("Periodo", preset, listOf("Diario", "Semanal", "Mensual", "Personalizado").map { it to it }) {
            preset = it
            end = today.toString()
            start = when (it) { "Semanal" -> today.minusDays(6); "Mensual" -> today.withDayOfMonth(1); else -> today }.toString()
        }
        Choice("Edificio", building, listOf("" to "Todos") + buildings.map { it.value("id") to it.value("nombre") }) { building = it }
        if (preset == "Personalizado") DateFields(start, end, { start = it }, { end = it })
        else Text("$start a $end")
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("pdf", "csv").forEach { format ->
                Button({
                    if (!validDates(start, end) || start.isBlank() || end.isBlank()) error = "Selecciona un rango válido."
                    else scope.launch {
                        error = ""; busy = true; output = null
                        try {
                            val bytes = model.report(parameters("formato" to format, "desde" to start, "hasta" to end, "edificio" to building))
                            output = withContext(Dispatchers.IO) {
                                val folder = File(context.cacheDir, "reportes").apply { mkdirs() }
                                File(folder, "SmartAccess-" + System.currentTimeMillis() + ".$format").apply { writeBytes(bytes) }
                            }
                        } catch (e: CancellationException) { throw e }
                        catch (e: Exception) { error = message(e) }
                        finally { busy = false }
                    }
                }, enabled = !busy) { Text("Generar " + format.uppercase()) }
            }
        }
        output?.let { file ->
            Text(file.name)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton({ saveFile.launch(file.name) }) { Text("Descargar") }
                OutlinedButton({
                    val uri = FileProvider.getUriForFile(context, "mx.upb.smartaccess.reportes", file)
                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = if (file.extension == "pdf") "application/pdf" else "text/csv"
                        putExtra(Intent.EXTRA_STREAM, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    context.startActivity(Intent.createChooser(intent, "Compartir reporte"))
                }) { Text("Compartir") }
            }
        }
        if (error.isNotBlank()) Text(error, color = MaterialTheme.colorScheme.error)
    }
}
