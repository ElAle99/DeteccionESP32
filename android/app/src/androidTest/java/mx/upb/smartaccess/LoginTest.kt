package mx.upb.smartaccess

import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class LoginTest {
    @get:Rule val compose = createComposeRule()

    @Test fun configuracionYCredencialesSeEnvian() {
        var submitted = emptyList<String>()
        compose.setContent {
            MaterialTheme {
                Login(UiState(initialized = true)) { url, email, password, remember ->
                    submitted = listOf(url, email, password, remember.toString())
                }
            }
        }
        compose.onNodeWithText("Configurar servidor").performScrollTo().performClick()
        compose.onNodeWithText("URL del servidor").performScrollTo().performTextReplacement("http://10.0.2.2:3001")
        compose.onNodeWithText("Correo electrónico").performScrollTo().performTextInput("prueba@smartaccess.invalid")
        compose.onNodeWithText("Contraseña").performScrollTo().performTextInput("pass-temporal")
        compose.onNodeWithContentDescription("Mostrar contraseña").performClick()
        compose.onNodeWithContentDescription("Ocultar contraseña").assertExists()
        compose.onAllNodesWithText("Iniciar sesión").filter(hasClickAction()).onFirst().performScrollTo().performClick()
        compose.runOnIdle { assertEquals(listOf("http://10.0.2.2:3001", "prueba@smartaccess.invalid", "pass-temporal", "true"), submitted) }
    }
}
