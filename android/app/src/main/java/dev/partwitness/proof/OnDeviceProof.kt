package dev.partwitness.proof

import android.graphics.Bitmap
import android.os.SystemClock
import com.google.firebase.Firebase
import com.google.firebase.FirebaseApp
import com.google.firebase.ai.DownloadStatus
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.OnDeviceModelOption
import com.google.firebase.ai.ai
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.ai.type.PublicPreviewAPI
import com.google.firebase.ai.type.content
import kotlinx.coroutines.CancellationException

internal data class InferenceOutcome(
    val text: String = "",
    val elapsedText: String = "",
    val source: String = "",
    val error: String = "",
)

internal data class StatusOutcome(val statusText: String, val error: String = "")

internal fun Throwable.describe(): String = buildString {
    var t: Throwable? = this@describe
    var depth = 0
    while (t != null && depth < 5) {
        if (depth > 0) append("\ncaused by: ")
        append(t.javaClass.name).append(": ").append(t.message)
        t = t.cause
        depth++
    }
}

/**
 * Runtime proof for docs/SPEC.pdf p.11 `localOnly`: ONLY_ON_DEVICE, PREVIEW_FAST (Nano 4 Fast),
 * one Bitmap + short text, no tools. Nothing here is product logic.
 */
@OptIn(PublicPreviewAPI::class)
internal object OnDeviceProof {
    const val CONFIG_LABEL = "model option PREVIEW_FAST (Nano 4 Fast preview)"
    const val PROMPT =
        "Read this part label. Reply with exactly three lines: PN: <part number>, REV: <revision>, SN: <serial number>."

    // ONLY_ON_DEVICE never calls the cloud model, but the SDK signature requires a name.
    private const val UNUSED_CLOUD_MODEL = "gemini-2.5-flash-lite"

    private var model: GenerativeModel? = null

    private fun model(): GenerativeModel {
        model?.let { return it }
        // Throws IllegalStateException when google-services.json was absent at build time.
        FirebaseApp.getInstance()
        val m = Firebase.ai(backend = GenerativeBackend.googleAI()).generativeModel(
            modelName = UNUSED_CLOUD_MODEL,
            onDeviceConfig = OnDeviceConfig(
                mode = InferenceMode.ONLY_ON_DEVICE,
                modelOption = OnDeviceModelOption.PREVIEW_FAST,
                maxOutputTokens = 200,
            ),
        )
        model = m
        return m
    }

    private fun ext() = checkNotNull(model().onDeviceExtension) {
        "GenerativeModel.onDeviceExtension is null (on-device extension not available for this model)"
    }

    suspend fun checkStatus(): StatusOutcome = try {
        StatusOutcome(ext().checkStatus().toString())
    } catch (c: CancellationException) {
        throw c
    } catch (t: Throwable) {
        StatusOutcome("check failed", t.describe())
    }

    /** Collects the download flow; returns an error string, or "" on success. */
    suspend fun download(progress: (String) -> Unit): String = try {
        var err = ""
        ext().download().collect { s ->
            when (s) {
                is DownloadStatus.DownloadStarted -> progress("started, ${s.bytesToDownload} bytes")
                is DownloadStatus.DownloadInProgress -> progress("${s.totalBytesDownloaded} bytes")
                is DownloadStatus.DownloadCompleted -> progress("completed")
                is DownloadStatus.DownloadFailed -> {
                    progress("failed")
                    err = s.exception.describe()
                }
                else -> progress(s.toString())
            }
        }
        err
    } catch (c: CancellationException) {
        throw c
    } catch (t: Throwable) {
        t.describe()
    }

    suspend fun infer(image: Bitmap): InferenceOutcome {
        val start = SystemClock.elapsedRealtime()
        return try {
            val response = model().generateContent(
                content {
                    image(image)
                    text(PROMPT)
                },
            )
            val ms = SystemClock.elapsedRealtime() - start
            InferenceOutcome(
                text = response.text ?: "(no text in response)",
                elapsedText = "$ms ms" + if (ms > 6000) " (over the 6 s local budget, SPEC p.13)" else "",
                // Docs only describe inferenceSource for PREFER_* modes; we show whatever ONLY_ON_DEVICE returns.
                source = response.inferenceSource.toString(),
            )
        } catch (c: CancellationException) {
            throw c
        } catch (t: Throwable) {
            val ms = SystemClock.elapsedRealtime() - start
            InferenceOutcome(elapsedText = "$ms ms (failed)", source = "n/a (no response)", error = t.describe())
        }
    }
}
