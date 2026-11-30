package mx.upb.smartaccess

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

private data class Input(val id: String, val name: String, val kind: String = "")
private val forms = mapOf(
    "edificios" to listOf(Input("id", "Identificador"), Input("nombre", "Nombre"), Input("descripcion", "Ubicación"), Input("capacidad", "Capacidad máxima", "int")),
    "accesos" to listOf(Input("id", "Identificador"), Input("nombre", "Puerta"), Input("edificio_id", "Edificio", "edificios"), Input("ubicacion", "Ubicación")),
    "dispositivos" to listOf(Input("id", "Identificador"), Input("nombre", "Nombre"), Input("sensor_id", "Identificador del sensor"), Input("acceso_id", "Puerta", "accesos"),
        Input("modelo", "Modelo"), Input("tipo", "Tipo de sensor"), Input("intervalo", "Frecuencia (ms)", "int"), Input("origen", "Origen", "source"), Input("token", "Token IoT", "secret")),
    "usuarios" to listOf(Input("nombre", "Nombre"), Input("correo", "Correo electrónico", "email"), Input("rol_id", "Rol", "roles"), Input("password", "Contraseña", "secret"))
)

@Composable
internal fun CatalogScreen(route: String, model: SmartViewModel, state: UiState) = Page {
    var revision by remember { mutableIntStateOf(0) }
    var edit by remember { mutableStateOf<JSONObject?>(null) }
    var actionError by remember { mutableStateOf("") }
    var working by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val data = load(model, "api/$route", Triple(revision, state.connected, if (route == "dispositivos" || route == "alertas") state.time / 5000 else 0))
    val writable = model.allowed(route, true) && !data.offline
    if (route in forms && writable) Button({ edit = JSONObject() }) { Text("Registrar") }
    if (actionError.isNotEmpty()) Text(actionError, color = MaterialTheme.colorScheme.error)
    LoadStatus(data)
    if (data.value.isNotBlank()) {
        val rows = JSONArray(data.value).objects()
        if (rows.isEmpty()) Text("Todavía no hay registros.")
        rows.forEach { row ->
            when (route) {
                "alertas" -> AlertCard(row) {
                    if (writable && row.isNull("atendida")) TextButton({
                        scope.launch {
                            working = true; actionError = ""
                            try { model.save("PATCH", "api/alertas/" + row.value("id"), JSONObject()); revision++ }
                            catch (e: CancellationException) { throw e }
                            catch (e: Exception) { actionError = message(e) }
                            finally { working = false }
                        }
                    }, enabled = !working) { Text("Marcar atendida") }
                }
                "auditoria" -> Panel {
                    Heading(row.value("accion"))
                    Text(row.value("nombre", "Sistema") + " · " + dateTime(row.value("fecha")))
                }
                else -> Panel {
                    Heading(row.value("nombre"))
                    when (route) {
                        "edificios" -> {
                            val fraction = row.optInt("aforo").toFloat() / row.optInt("capacidad").coerceAtLeast(1)
                            Text(row.value("descripcion", "") + " · " + row.value("puertas") + " puertas")
                            if (row.optBoolean("aforo_disponible", true)) Text("${row.value("aforo")}/${row.value("capacidad")} personas · ${(fraction * 100).toInt()} %")
                            else Text("Aforo no disponible")
                            if (row.optBoolean("demostrativo")) Text("Edificio de demostración")
                        }
                        "accesos" -> {
                            Text(row.value("edificio") + " · " + row.value("ubicacion", ""))
                            Text("Dispositivos: " + row.value("dispositivo"))
                            Text("${row.value("entradas")} entradas · ${row.value("salidas")} salidas")
                            Text("Última actividad: " + dateTime(row.value("ultima_actividad")))
                        }
                        "dispositivos" -> {
                            Text(row.value("id") + " · " + row.value("sensor_id") + " · " + row.value("modelo") + " · " + row.value("tipo"))
                            Text(row.value("edificio_id") + " · " + row.value("acceso_id") + " · " + source(row.value("origen")))
                            Text(if (row.optBoolean("conectado")) "Conectado" else "Sin conexión")
                            Text("Última comunicación: " + dateTime(row.value("ultima_comunicacion")))
                            Text("Cada ${row.value("intervalo")} ms · ${row.value("eventos")} movimientos")
                        }
                        "usuarios" -> Text(row.value("correo") + " · " + roleLabel(row.value("rol_id")))
                    }
                    Text(if (row.optBoolean("activo")) "Activo" else "Inactivo", color = if (row.optBoolean("activo")) Green else MaterialTheme.colorScheme.onSurfaceVariant)
                    if (writable) TextButton({ edit = row }) { Text("Editar") }
                }
            }
        }
    }
    edit?.let { record ->
        EditRecord(route, record, model, { edit = null }) { revision++; edit = null }
    }
}

@Composable
private fun EditRecord(route: String, row: JSONObject, model: SmartViewModel, cancel: () -> Unit, saved: () -> Unit) {
    val inputs = forms.getValue(route)
    val editing = row.has("id")
    val values = remember(row) { mutableStateMapOf<String, String>().apply {
        inputs.forEach { put(it.id, row.value(it.id, when (it.id) { "intervalo" -> "1000"; "origen" -> "simulador"; "rol_id" -> "consultor"; else -> "" })) }
    } }
    var active by remember(row) { mutableStateOf(row.optBoolean("activo", true)) }
    var demo by remember(row) { mutableStateOf(row.optBoolean("demostrativo")) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    AlertDialog(onDismissRequest = { if (!busy) cancel() }, title = { Text(if (editing) "Editar registro" else "Nuevo registro") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                inputs.forEach { input ->
                    val value = values[input.id].orEmpty()
                    val change: (String) -> Unit = { values[input.id] = it }
                    when {
                        editing && input.id == "id" -> Text("ID: $value")
                        input.kind in listOf("edificios", "accesos") -> {
                            val result = load(model, "api/" + input.kind, Unit)
                            if (result.value.isBlank()) LoadStatus(result)
                            val rows = runCatching { JSONArray(result.value).objects() }.getOrDefault(emptyList())
                            Choice(input.name, value, rows.map { it.value("id") to it.value("nombre") }, change)
                        }
                        input.kind == "source" -> Choice(input.name, value, listOf("simulador" to "Simulador", "fisico" to "Sensor físico"), change)
                        input.kind == "roles" -> Choice(input.name, value, listOf("administrador", "operador", "consultor").map { it to roleLabel(it) }, change)
                        input.kind == "secret" -> OutlinedTextField(value, change, Modifier.fillMaxWidth(),
                            label = { Text(input.name + if (editing) " (opcional)" else "") },
                            singleLine = true, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                        else -> Field(value, change, input.name, when (input.kind) { "int" -> KeyboardType.Number; "email" -> KeyboardType.Email; else -> KeyboardType.Text })
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(active, { active = it }); Text("Activo") }
                if (route == "edificios") Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(demo, { demo = it }); Text("Demostrativo") }
                if (error.isNotBlank()) Text(error, color = MaterialTheme.colorScheme.error)
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            }
        },
        confirmButton = { TextButton({
            scope.launch {
                error = ""; busy = true
                try {
                    val payload = JSONObject().put("activo", active)
                    if (route == "edificios") payload.put("demostrativo", demo)
                    inputs.forEach { input ->
                        val value = values.getValue(input.id).trim()
                        if (input.kind != "secret" || value.isNotEmpty())
                            payload.put(input.id, if (input.kind == "int") requireNotNull(value.toIntOrNull()) { "Escribe un valor numérico en " + input.name } else value)
                    }
                    model.save(if (editing) "PUT" else "POST", "api/$route" + if (editing) "/" + row.value("id") else "", payload)
                    saved()
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { error = message(e) }
                finally { busy = false }
            }
        }, enabled = !busy) { Text("Guardar") } },
        dismissButton = { TextButton(cancel, enabled = !busy) { Text("Cancelar") } })
}

@Composable
internal fun RolesScreen(model: SmartViewModel, state: UiState) = Page {
    var reload by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf("operador") }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val result = load(model, "api/roles", reload to state.connected)
    LoadStatus(result)
    if (result.value.isNotBlank()) {
        val roles = JSONObject(result.value)
        val modules = roles.rows("modulos")
        val perms = remember(selected, result.value) { mutableStateMapOf<String, String>().apply {
            roles.rows("permisos").filter { it.value("rol_id") == selected }.forEach {
                put(it.value("modulo_id"), if (it.optBoolean("escritura")) "Modificar" else "Consultar")
            }
        } }
        Panel {
            Choice("Rol", selected, roles.rows("roles").map { it.value("id") to it.value("nombre") }) { selected = it; message = "" }
            if (selected == "administrador") Text("Acceso completo a todos los módulos.")
            else {
                val writable = model.allowed("roles", true) && !result.offline
                modules.forEach { module ->
                    val id = module.value("id")
                    val name = moduleNames[id] ?: roleLabel(id)
                    val selection = perms[id] ?: "Sin acceso"
                    val modes = if (id in listOf("usuarios", "roles")) listOf("Sin acceso", "Consultar") else listOf("Sin acceso", "Consultar", "Modificar")
                    if (writable) Choice(name, selection, modes.map { it to it }) { perms[id] = it }
                    else Text("$name · $selection")
                }
                if (writable) Button({
                    scope.launch {
                        busy = true; message = ""
                        try {
                            val data = JSONObject()
                            perms.filterValues { it != "Sin acceso" }.forEach { (id, mode) -> data.put(id, mode == "Modificar") }
                            model.save("PUT", "api/roles/$selected", data)
                            message = "Cambios guardados."
                            reload++
                        } catch (e: CancellationException) { throw e }
                        catch (e: Exception) { message = mx.upb.smartaccess.message(e) }
                        finally { busy = false }
                    }
                }, enabled = !busy) { Text("Guardar permisos") }
            }
            if (message.isNotBlank()) Text(message)
        }
    }
}
