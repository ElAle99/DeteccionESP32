package mx.upb.smartaccess

import android.graphics.Bitmap
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.time.Instant
import java.util.UUID

class LiveMonitorTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun actualizaAforoAlRecibirLectura() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val secrets = InstrumentationRegistry.getArguments()
        val email = secrets.getString("smartEmail")
        val password = secrets.getString("smartPassword")
        val sensorKey = secrets.getString("smartSensor")
        assumeTrue(email != null && password != null && sensorKey != null)
        val url = secrets.getString("smartUrl", defaultServer)
        val count = compose.onNodeWithTag("aforoActual")
        compose.waitUntil(10000) { compose.onAllNodesWithText("Correo electrónico").fetchSemanticsNodes().isNotEmpty() }
        screenshot("01-inicio-sesion.png")
        if (url != defaultServer) {
            compose.onNodeWithText("Configurar servidor").performScrollTo().performClick()
            compose.onNodeWithText("URL del servidor").performScrollTo().performTextReplacement(url)
        }
        compose.onNodeWithText("Correo electrónico").performTextInput(requireNotNull(email))
        compose.onNodeWithText("Contraseña").performTextInput(requireNotNull(password))
        instrumentation.uiAutomation.executeShellCommand("input keyevent 4").close()
        compose.onAllNodesWithText("Iniciar sesión").filter(hasClickAction()).onFirst().performScrollTo().performClick()
        compose.waitUntil(25000) {
            compose.onAllNodesWithText("En tiempo real").fetchSemanticsNodes().isNotEmpty() &&
                compose.onAllNodesWithTag("aforoActual").fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithText("Edificio · Biblioteca").performClick()
        compose.onAllNodes(hasText("Académico", substring = true) and hasClickAction()).onLast().performClick()
        compose.waitUntil(10000) {
            compose.onAllNodes(hasText("Edificio · Edificio A", substring = true)).fetchSemanticsNodes().isNotEmpty() &&
                compose.onAllNodesWithTag("aforoActual").fetchSemanticsNodes().isNotEmpty()
        }
        val initial = count.fetchSemanticsNode().config[SemanticsProperties.Text].single().text.toInt()
        val event = JSONObject().put("sensor_id", "CAM-001").put("device_id", "ESP32-001")
            .put("access_id", "PUERTA-001").put("event_id", UUID.randomUUID().toString())
            .put("variable", "entradas").put("value", 3).put("unit", "personas")
            .put("timestamp", Instant.now().toString()).put("source", "simulador")
        val request = Request.Builder().url(url + "/api/sensores/lecturas")
            .header("Authorization", "Bearer " + sensorKey).post(event.toString().toRequestBody("application/json".toMediaType())).build()
        OkHttpClient().newCall(request).execute().use { response ->
            check(response.isSuccessful) { "HTTP " + response.code }
        }
        compose.waitUntil(8000) {
            count.fetchSemanticsNode().config[SemanticsProperties.Text].single().text == (initial + 3).toString()
        }
        screenshot("02-dashboard.png")
        compose.onNodeWithText("Monitoreo").performClick()
        compose.onNodeWithText("Puertas monitoreadas").performScrollTo().assertIsDisplayed()
        screenshot("03-monitoreo.png")
        compose.onNodeWithText("Historial").performClick()
        compose.onNodeWithText("Aplicar filtros").performScrollTo().performClick()
        compose.waitUntil(10000) { compose.onAllNodesWithText("Entrada · 3").fetchSemanticsNodes().isNotEmpty() }
        compose.onAllNodesWithText("Entrada · 3").onFirst().performScrollTo().assertIsDisplayed()
        screenshot("04-historial.png")
    }

    private fun screenshot(name: String) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val bitmap = instrumentation.uiAutomation.takeScreenshot() ?: return
        File(instrumentation.targetContext.cacheDir, name).outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap.recycle()
    }
}
