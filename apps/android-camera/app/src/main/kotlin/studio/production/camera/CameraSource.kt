package studio.production.camera

import android.os.SystemClock
import android.util.Range
import android.util.Size
import androidx.annotation.OptIn
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.CameraInfo
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.lifecycle.LifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.NotFoundException
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import org.webrtc.JavaI420Buffer
import org.webrtc.VideoFrame
import org.webrtc.YuvHelper
import java.util.concurrent.Executors

data class Lens(val id: String, val label: String, val facing: String)

/** Opens a camera with CameraX, shows it, and hands every picture on as I420, the form both routes need. */
class CameraSource(private val owner: LifecycleOwner, private val view: PreviewView, private val provider: ProcessCameraProvider) {
    private val thread = Executors.newSingleThreadExecutor()
    @Volatile var onFrame: ((VideoFrame) -> Unit)? = null
    @Volatile var onCode: ((String) -> Unit)? = null
    /** What the camera is giving, after turning. */
    @Volatile var width = 0; private set
    @Volatile var height = 0; private set
    @Volatile var measuredRate = 0; private set
    /** From the camera taking a picture to this app having it. */
    @Volatile var delayMs = 0.0; private set
    private var analysis: ImageAnalysis? = null
    private var counted = 0
    private var countedSince = 0L

    val lenses: List<Lens> = provider.availableCameraInfos.let { all ->
        val seen = mutableMapOf<String, Int>()
        all.map { info ->
            val facing = when (info.lensFacing) { CameraSelector.LENS_FACING_FRONT -> "front"; CameraSelector.LENS_FACING_BACK -> "back"; else -> "other" }
            val n = (seen[facing] ?: 0) + 1
            seen[facing] = n
            val name = when (facing) { "front" -> "Front camera"; "back" -> "Back camera"; else -> "Other camera" }
            Lens(idOf(info), if (n == 1) name else "$name $n", facing)
        }
    }

    @OptIn(ExperimentalCamera2Interop::class)
    private fun idOf(info: CameraInfo): String = Camera2CameraInfo.from(info).cameraId

    /** Returns the id of the camera that was opened. */
    fun open(choices: Choices, rotation: Int): String {
        val lens = lenses.firstOrNull { it.id == choices.cameraId } ?: lenses.firstOrNull { it.facing == "back" } ?: lenses.firstOrNull() ?: throw IllegalStateException("This phone has no camera.")
        val selector = CameraSelector.Builder().addCameraFilter { all -> all.filter { idOf(it) == lens.id } }.build()
        val size = ResolutionSelector.Builder()
            .setAspectRatioStrategy(if (choices.width * 9 == choices.height * 16) AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY else AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY)
            .setResolutionStrategy(ResolutionStrategy(Size(choices.width, choices.height), ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER)).build()
        val rates = provider.getCameraInfo(selector).supportedFrameRateRanges
        val rate = rates.filter { it.upper == choices.frameRate }.maxByOrNull { it.lower } ?: rates.filter { it.upper <= choices.frameRate }.maxWithOrNull(compareBy({ it.upper }, { it.lower }))
        val preview = Preview.Builder().setResolutionSelector(size).setTargetRotation(rotation).apply { if (rate != null) setTargetFrameRate(Range(rate.lower, rate.upper)) }.build()
        val frames = ImageAnalysis.Builder().setResolutionSelector(size).setTargetRotation(rotation).setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888).build()
        frames.setAnalyzer(thread) { image -> image.use(::handle) }
        analysis?.clearAnalyzer()
        provider.unbindAll()
        preview.surfaceProvider = view.surfaceProvider
        provider.bindToLifecycle(owner, selector, preview, frames)
        analysis = frames
        return lens.id
    }

    /** Tells CameraX which way up the phone is held, so pictures are turned to match. */
    fun rotate(rotation: Int) { analysis?.targetRotation = rotation }

    private fun handle(image: ImageProxy) {
        count(image)
        measureDelay(image.imageInfo.timestamp)
        onCode?.let { found -> readCode(image)?.let(found) }
        val deliver = onFrame ?: return
        val (y, u, v) = image.planes
        val buffer = JavaI420Buffer.allocate(image.width, image.height)
        // Phones give the two colour planes either apart or interleaved; the helper copes with both.
        copyPlane(y, image.width, image.height, buffer.dataY, buffer.strideY)
        copyPlane(u, image.width / 2, image.height / 2, buffer.dataU, buffer.strideU)
        copyPlane(v, image.width / 2, image.height / 2, buffer.dataV, buffer.strideV)
        val frame = VideoFrame(buffer, image.imageInfo.rotationDegrees, System.nanoTime())
        try { deliver(frame) } finally { frame.release() }
    }

    /** Phones stamp pictures with one of two clocks, which differ by the time the phone has slept. The one that fits is used. */
    private fun measureDelay(taken: Long) {
        val age = listOf(System.nanoTime() - taken, SystemClock.elapsedRealtimeNanos() - taken).filter { it in 0..500_000_000L }.minOrNull() ?: return
        delayMs = if (delayMs == 0.0) age / 1e6 else delayMs * 0.95 + age / 1e6 * 0.05
    }

    private var row = ByteArray(0)
    private fun copyPlane(plane: ImageProxy.PlaneProxy, width: Int, height: Int, target: java.nio.ByteBuffer, targetStride: Int) {
        val source = plane.buffer
        if (plane.pixelStride == 1) { YuvHelper.copyPlane(source, plane.rowStride, target, targetStride, width, height); return }
        val length = (width - 1) * plane.pixelStride + 1
        if (row.size < length) row = ByteArray(length)
        val line = ByteArray(width)
        for (r in 0 until height) {
            source.position(r * plane.rowStride)
            source.get(row, 0, length)
            for (c in 0 until width) line[c] = row[c * plane.pixelStride]
            target.position(r * targetStride)
            target.put(line)
        }
        target.rewind()
    }

    private fun count(image: ImageProxy) {
        val turned = image.imageInfo.rotationDegrees % 180 != 0
        width = if (turned) image.height else image.width
        height = if (turned) image.width else image.height
        counted += 1
        val now = System.currentTimeMillis()
        if (now - countedSince >= 1000) { measuredRate = ((counted * 1000L) / (now - countedSince)).toInt(); counted = 0; countedSince = now }
    }

    private val reader = QRCodeReader()
    private fun readCode(image: ImageProxy): String? {
        val plane = image.planes[0]
        val data = ByteArray(plane.buffer.remaining()).also { plane.buffer.get(it); plane.buffer.rewind() }
        val rows = data.size / plane.rowStride.coerceAtLeast(1)
        val source = PlanarYUVLuminanceSource(data, plane.rowStride, rows, 0, 0, image.width.coerceAtMost(plane.rowStride), rows, false)
        return try { reader.decode(BinaryBitmap(HybridBinarizer(source)), mapOf(DecodeHintType.TRY_HARDER to true, DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE))).text } catch (_: NotFoundException) { null } catch (_: com.google.zxing.ReaderException) { null } finally { reader.reset() }
    }

    fun close() { onFrame = null; onCode = null; analysis?.clearAnalyzer(); provider.unbindAll(); thread.shutdown() }
}
