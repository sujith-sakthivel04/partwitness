package dev.partwitness.proof

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val label: Bitmap = BitmapFactory.decodeResource(resources, R.drawable.synthetic_part_label)
        setContent {
            MaterialTheme { ProofScreen(label) }
        }
    }
}

@Composable
private fun ProofScreen(label: Bitmap) {
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf("not checked") }
    var busy by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf("") }
    var elapsed by remember { mutableStateOf("") }
    var source by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    var downloadLog by remember { mutableStateOf("") }

    fun run(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                block()
            } catch (c: CancellationException) {
                throw c
            } finally {
                busy = false
            }
        }
    }

    Column(
        Modifier
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("PartWitness - on-device runtime proof", style = MaterialTheme.typography.titleMedium)
        Text("Mode ONLY_ON_DEVICE, ${OnDeviceProof.CONFIG_LABEL}. The app must stay in the foreground.")
        Image(
            bitmap = label.asImageBitmap(),
            contentDescription = "Bundled synthetic part label",
            modifier = Modifier.fillMaxWidth(),
        )

        Text("Model status: $status")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(enabled = !busy, onClick = {
                run {
                    error = ""
                    val r = OnDeviceProof.checkStatus()
                    status = r.statusText
                    error = r.error
                }
            }) { Text("Check") }
            Button(enabled = !busy, onClick = {
                run {
                    error = ""
                    downloadLog = ""
                    OnDeviceProof.download { line -> downloadLog = line }
                        .also { if (it.isNotEmpty()) error = it }
                    val r = OnDeviceProof.checkStatus()
                    status = r.statusText
                }
            }) { Text("Download") }
            Button(enabled = !busy, onClick = {
                run {
                    error = ""; result = ""; elapsed = ""; source = ""
                    elapsed = "running..."
                    val r = OnDeviceProof.infer(label)
                    result = r.text
                    elapsed = r.elapsedText
                    source = r.source
                    error = r.error
                }
            }) { Text("Run") }
        }
        if (downloadLog.isNotEmpty()) Text("Download: $downloadLog")

        Text("Prompt: ${OnDeviceProof.PROMPT}")
        SelectionContainer {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Elapsed: $elapsed")
                Text("Inference source (SDK): $source")
                Text("Result:\n$result")
                Text("SDK error:\n$error")
            }
        }
    }
}
