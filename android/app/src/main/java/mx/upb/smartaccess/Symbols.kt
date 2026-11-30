package mx.upb.smartaccess

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

internal object Symbols {
    private fun icon(name: String, data: String) = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f)
        .addPath(PathParser().parsePathString(data).toNodes(), stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.75f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round)
        .build()

    val home = icon("Inicio", "M3 11 L12 3 L21 11 M5 10 V21 H10 V15 H14 V21 H19 V10")
    val monitor = icon("Monitoreo", "M12 12 V21 M9 21 H15 M9 8 Q6 12 9 16 M15 8 Q18 12 15 16 M6 5 Q0 12 6 19 M18 5 Q24 12 18 19")
    val history = icon("Historial", "M3 4 V10 H9 M4 9 A9 9 0 1 1 4 16 M12 7 V12 L15 14")
    val stats = icon("Estadísticas", "M4 20 H21 M6 17 V12 M11 17 V4 M16 17 V8 M21 17 V6")
    val more = icon("Más", "M4 12 h1 M11.5 12 h1 M19 12 h1")
    val back = icon("Volver", "M20 12 H4 M10 6 L4 12 L10 18")
    val forward = icon("Avanzar", "M4 12 H20 M14 6 L20 12 L14 18")
    val exit = icon("Salir", "M10 4 H4 V20 H10 M8 12 H21 M17 8 L21 12 L17 16")
    val visible = icon("Visible", "M2 12 Q6 6 12 6 Q18 6 22 12 Q18 18 12 18 Q6 18 2 12 Z M15 12 A3 3 0 1 0 9 12 A3 3 0 1 0 15 12")
    val hidden = icon("Oculto", "M3 3 L21 21 M6 8 Q9 6 12 6 Q18 6 22 12 L19 15 M3 11 L2 12 Q6 18 12 18 L15 17")
    val bell = icon("Alertas", "M5 18 Q7 15 7 12 V8 A5 5 0 0 1 17 8 V12 Q17 15 19 18 Z M10 21 H14")
    val next = icon("Siguiente", "M9 6 L15 12 L9 18")
    val down = icon("Expandir", "M6 9 L12 15 L18 9")
    val status = icon("Estado", "M19 12 A7 7 0 1 0 5 12 A7 7 0 1 0 19 12")
    val door = icon("Puerta", "M3 21 H21 M6 21 V3 H18 V21 M9 21 V5 L15 7 V21 M12 13 H12.1")
    val person = icon("Persona", "M15 4 A2 2 0 1 0 11 4 A2 2 0 1 0 15 4 M12 8 L9 12 H6 M12 8 L16 12 H19 M12 8 L11 15 L7 21 M11 15 L15 17 L17 21")
}
