package mx.upb.smartaccess

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Rule
import org.junit.Test

class UserMonitorFlowTest {
    @get:Rule val compose = createAndroidComposeRule<UserMonitorActivity>()

    private val http = OkHttpClient()
    private fun fixture(state: String) {
        val request = Request.Builder().url("http://10.0.2.2:3002/fixture?state=$state").post("".toRequestBody()).build()
        http.newCall(request).execute().use { check(it.isSuccessful) }
    }

    private fun awaitText(text: String) = compose.waitUntil(25000) {
        compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()
    }

    private fun awaitOccupancy(text: String) = compose.waitUntil(25000) {
        compose.onAllNodes(hasAnyAncestor(hasTestTag("ocupacionUsuario")) and hasText(text),
            useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    }

    @Test fun monitorDeUsuarioConservaDatosYSeparaOrigenes() {
        awaitText("Correo electrónico")
        compose.onNodeWithText("Configurar servidor").assertDoesNotExist()
        compose.onNodeWithText("Correo electrónico").performTextInput("alumno@smartaccess.invalid")
        compose.onNodeWithText("Contraseña").performTextInput("Monitor-fixture-2026")
        compose.onAllNodesWithText("Iniciar sesión").filter(hasClickAction()).onFirst().performScrollTo().performClick()
        awaitText("En tiempo real")
        awaitText("Entrada principal")
        awaitText("10")
        awaitOccupancy("5")

        fixture("up-count")
        awaitText("11")
        awaitOccupancy("6")
        fixture("down-count")
        awaitOccupancy("5")

        fixture("offline")
        awaitText("Datos no actualizados")
        compose.onNodeWithText("11").assertExists()
        fixture("reconnect")
        awaitText("En tiempo real")
        awaitText("12")

        compose.onNodeWithText("Simulación").performScrollTo().performClick()
        awaitText("Modo de prueba · Datos simulados")
        awaitText("21")
        awaitText("Acceso simulado")
        compose.onNodeWithText("12").assertDoesNotExist()
        compose.onNodeWithText("Datos reales").performScrollTo().performClick()
        awaitText("12")
        compose.onNodeWithText("21").assertDoesNotExist()
        compose.onNodeWithText("Administración").assertDoesNotExist()
    }
}
