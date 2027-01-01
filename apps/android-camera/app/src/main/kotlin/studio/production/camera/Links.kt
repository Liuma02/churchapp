package studio.production.camera

import android.content.Context
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Bundle
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.JavaI420Buffer
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.VideoFrame
import org.webrtc.YuvHelper
import java.io.IOException
import java.nio.ByteBuffer
import java.util.concurrent.Executors

/** A running connection to the computer, whichever way it travels. */
interface Link {
    val kind: String
    val encodeMs: Int?
    fun frame(frame: VideoFrame)
    fun send(message: JSONObject)
    fun sound(packet: ByteArray)
    fun keyFrame()
    fun describe(): Map<String, String>
    fun close()
}
interface LinkEvents { fun onMessage(message: JSONObject); fun onDown(refused: String?) }

fun bitrateFor(width: Int, height: Int): Int = when (width.toLong() * height) { in 0..400_000L -> 1_800_000; in 400_001L..1_000_000L -> 4_500_000; else -> 9_000_000 }

/** Over Wi-Fi: a direct WebRTC connection. No outside server of any kind is used. */
class WirelessLink private constructor(private val events: LinkEvents) : Link {
    override val kind = "Wi-Fi (WebRTC)"
    @Volatile override var encodeMs: Int? = null; private set
    private lateinit var peer: PeerConnection
    private lateinit var channel: DataChannel
    private lateinit var voice: DataChannel
    private val source by lazy { factory.createVideoSource(false) }
    private var track: org.webrtc.VideoTrack? = null
    private val connected = CompletableDeferred<Unit>()
    private val gathered = CompletableDeferred<Unit>()
    @Volatile private var closed = false
    @Volatile private var facts = mapOf<String, String>()
    @Volatile private var encoded = 0L
    private var stalled = 0

    private fun down() { if (!closed) { closed = true; events.onDown(null) } }

    private suspend fun open(api: Api, pairing: Pairing, info: () -> JSONObject) {
        val configuration = PeerConnection.RTCConfiguration(emptyList()).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN; continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_ONCE }
        peer = factory.createPeerConnection(configuration, object : PeerConnection.Observer {
            override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
                when (state) {
                    PeerConnection.PeerConnectionState.CONNECTED -> connected.complete(Unit)
                    PeerConnection.PeerConnectionState.FAILED, PeerConnection.PeerConnectionState.CLOSED -> { connected.completeExceptionally(IOException("Video could not get through to the computer.")); down() }
                    else -> Unit
                }
            }
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) { if (state == PeerConnection.IceGatheringState.COMPLETE) gathered.complete(Unit) }
            override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = Unit
            override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
            override fun onIceCandidate(candidate: IceCandidate) = Unit
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
            override fun onAddStream(stream: MediaStream) = Unit
            override fun onRemoveStream(stream: MediaStream) = Unit
            override fun onDataChannel(channel: DataChannel) = Unit
            override fun onRenegotiationNeeded() = Unit
        }) ?: throw IOException("This phone could not start a connection.")
        channel = peer.createDataChannel("control", DataChannel.Init())
        // Sound that arrives late is of no use, so it is sent again only for a moment.
        voice = peer.createDataChannel("sound", DataChannel.Init().apply { ordered = false; maxRetransmitTimeMs = 150 })
        channel.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(previous: Long) = Unit
            override fun onStateChange() { if (channel.state() == DataChannel.State.CLOSED) down() }
            override fun onMessage(buffer: DataChannel.Buffer) {
                val bytes = ByteArray(buffer.data.remaining()).also(buffer.data::get)
                try { events.onMessage(JSONObject(String(bytes))) } catch (_: org.json.JSONException) { /* not for us */ }
            }
        })
        val video = factory.createVideoTrack("camera", source).also { track = it }
        val transceiver = peer.addTransceiver(video, RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY))
        val codecs = factory.getRtpSenderCapabilities(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO).codecs
        // The computer decodes H.264 in hardware, and phones encode it in hardware.
        transceiver.setCodecPreferences(codecs.filter { it.name == "H264" } + codecs.filter { it.name in listOf("VP8", "rtx") })
        val offer = suspendCreate { peer.createOffer(it, MediaConstraints()) }
        suspendSet { peer.setLocalDescription(it, offer) }
        withTimeoutOrNull(2000) { gathered.await() }
        val reply = api.post("/api/connect", JSONObject().put("sdp", peer.localDescription.description).put("info", info()), pairing.credentials)
        suspendSet { peer.setRemoteDescription(it, SessionDescription(SessionDescription.Type.ANSWER, reply.getString("sdp"))) }
        val about = info()
        transceiver.sender.parameters = transceiver.sender.parameters.apply {
            degradationPreference = RtpParameters.DegradationPreference.BALANCED
            encodings.firstOrNull()?.maxBitrateBps = bitrateFor(about.optInt("width", 1280), about.optInt("height", 720))
        }
        source.capturerObserver.onCapturerStarted(true)
        try { withTimeout(10_000) { connected.await() } } catch (_: TimeoutCancellationException) { throw IOException("The computer was found, but video could not get through. Check that both are on the same Wi-Fi network and that it allows devices to see each other.") }
    }

    override fun frame(frame: VideoFrame) { if (!closed) source.capturerObserver.onFrameCaptured(frame) }
    override fun send(message: JSONObject) { if (!closed && channel.state() == DataChannel.State.OPEN) channel.send(DataChannel.Buffer(ByteBuffer.wrap(message.toString().toByteArray()), false)) }
    /** Called on the microphone's thread, which may outlive the connection for a moment. */
    override fun sound(packet: ByteArray) = synchronized(gate) { if (!closed && voice.state() == DataChannel.State.OPEN && voice.bufferedAmount() < 60_000) voice.send(DataChannel.Buffer(ByteBuffer.wrap(packet), true)); Unit }
    private val gate = Any()
    override fun keyFrame() = Unit // WebRTC asks its own encoder

    /** Called every two seconds. A connection that looks fine but sends nothing is reported as down. */
    override fun describe(): Map<String, String> {
        if (closed) return facts
        peer.getStats { report ->
            val out = report.statsMap.values.firstOrNull { it.type == "outbound-rtp" }?.members ?: return@getStats
            val frames = (out["framesEncoded"] as? Number)?.toLong() ?: 0
            val time = (out["totalEncodeTime"] as? Number)?.toDouble() ?: 0.0
            if (frames > 0) encodeMs = (time / frames * 1000).toInt()
            stalled = if (frames == encoded) stalled + 1 else 0
            encoded = frames
            val pair = report.statsMap.values.firstOrNull { it.type == "candidate-pair" && it.members["nominated"] == true }?.members
            val codec = report.statsMap[out["codecId"] as? String]?.members?.get("mimeType") as? String
            facts = linkedMapOf(
                "Codec" to (codec?.removePrefix("video/") ?: "-"), "Encoder" to (out["encoderImplementation"]?.toString() ?: "-"),
                "Sent" to "${out["frameWidth"] ?: "-"} x ${out["frameHeight"] ?: "-"}, ${(out["framesPerSecond"] as? Number)?.toInt() ?: 0}/s",
                "Round trip" to ((pair?.get("currentRoundTripTime") as? Number)?.let { "${(it.toDouble() * 1000).toInt()} ms" } ?: "-"), "Encoding" to (encodeMs?.let { "$it ms" } ?: "-"),
            )
            if (stalled >= 3) down()
        }
        return facts
    }

    override fun close() {
        synchronized(gate) { closed = true }
        if (::peer.isInitialized) { source.capturerObserver.onCapturerStopped(); peer.dispose() }
        track = null
    }

    companion object {
        private lateinit var factory: PeerConnectionFactory
        fun prepare(context: Context) {
            if (::factory.isInitialized) return
            PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.applicationContext).createInitializationOptions())
            val egl = EglBase.create().eglBaseContext
            factory = PeerConnectionFactory.builder().setVideoEncoderFactory(DefaultVideoEncoderFactory(egl, true, true)).setVideoDecoderFactory(DefaultVideoDecoderFactory(egl)).createPeerConnectionFactory()
        }
        suspend fun connect(api: Api, pairing: Pairing, info: () -> JSONObject, events: LinkEvents): Link {
            val link = WirelessLink(events)
            try { link.open(api, pairing, info) } catch (e: Exception) { link.close(); throw e }
            return link
        }
    }
}

private abstract class Sdp : SdpObserver {
    override fun onCreateSuccess(description: SessionDescription) = Unit
    override fun onSetSuccess() = Unit
    override fun onCreateFailure(error: String) = Unit
    override fun onSetFailure(error: String) = Unit
}
private suspend fun suspendCreate(run: (SdpObserver) -> Unit): SessionDescription {
    val result = CompletableDeferred<SessionDescription>()
    run(object : Sdp() { override fun onCreateSuccess(description: SessionDescription) { result.complete(description) } override fun onCreateFailure(error: String) { result.completeExceptionally(IOException(error)) } })
    return result.await()
}
private suspend fun suspendSet(run: (SdpObserver) -> Unit) {
    val result = CompletableDeferred<Unit>()
    run(object : Sdp() { override fun onSetSuccess() { result.complete(Unit) } override fun onSetFailure(error: String) { result.completeExceptionally(IOException(error)) } })
    result.await()
}

/** One flag byte (1 = key frame), the capture time in microseconds, then H.264 with start codes. */
fun packet(key: Boolean, timestampUs: Long, header: ByteArray?, data: ByteBuffer): ByteArray {
    val extra = if (key && header != null) header else ByteArray(0)
    val out = ByteBuffer.allocate(9 + extra.size + data.remaining())
    out.put(if (key) 1 else 0).putLong(timestampUs).put(extra).put(data)
    return out.array()
}

/** Over a cable: H.264 to this phone's own port, which `adb reverse` carries to the computer. */
class CableLink private constructor(private val events: LinkEvents, private val frameRate: Int) : Link {
    override val kind = "USB cable"
    @Volatile override var encodeMs: Int? = null; private set
    private lateinit var socket: WebSocket
    private val welcomed = CompletableDeferred<Unit>()
    @Volatile private var closed = false
    private val worker = Executors.newSingleThreadExecutor()
    private var codec: MediaCodec? = null
    private var shape = 0 to 0
    private var header: ByteArray? = null
    @Volatile private var wantKey = true
    @Volatile private var busy = false
    private var sent = 0L
    private var delay = 0.0
    private var skipped = 0L

    private suspend fun open(api: Api, pairing: Pairing) {
        socket = api.client.newBuilder().callTimeout(0, java.util.concurrent.TimeUnit.SECONDS).pingInterval(5, java.util.concurrent.TimeUnit.SECONDS).build().newWebSocket(Request.Builder().url(api.socketAddress).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send(JSONObject().put("auth", pairing.credentials).toString()) }
            override fun onMessage(webSocket: WebSocket, text: String) {
                val message = try { JSONObject(text) } catch (_: org.json.JSONException) { return }
                when (message.optString("type")) { "welcome" -> welcomed.complete(Unit); "keyframe" -> wantKey = true; else -> events.onMessage(message) }
            }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); ended(if (code == 4003) "This phone is no longer paired." else null) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = ended(null)
        })
        try { withTimeout(6000) { welcomed.await() } } catch (_: TimeoutCancellationException) { throw IOException("The computer did not answer over the cable.") }
    }
    private fun ended(refused: String?) {
        if (welcomed.completeExceptionally(if (refused != null) Refused(refused) else IOException("The cable connection closed."))) return
        if (!closed) { closed = true; events.onDown(refused) }
    }

    override fun frame(frame: VideoFrame) {
        // When the cable or the encoder cannot keep up, pictures are skipped rather than delayed.
        if (closed || busy || socket.queueSize() > 1_000_000) { skipped += 1; return }
        busy = true
        frame.retain()
        val captured = System.currentTimeMillis() * 1000
        worker.execute { try { if (!closed) encode(frame, captured) } catch (_: IllegalStateException) { release(); wantKey = true } finally { frame.release(); busy = false } }
    }

    private fun encode(frame: VideoFrame, captured: Long) {
        val source = frame.buffer.toI420() ?: return
        val picture = JavaI420Buffer.allocate(frame.rotatedWidth, frame.rotatedHeight)
        YuvHelper.I420Rotate(source.dataY, source.strideY, source.dataU, source.strideU, source.dataV, source.strideV, picture.dataY, picture.strideY, picture.dataU, picture.strideU, picture.dataV, picture.strideV, source.width, source.height, frame.rotation)
        source.release()
        val encoder = encoderFor(picture.width, picture.height)
        if (wantKey) { wantKey = false; encoder.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) }
        val index = encoder.dequeueInputBuffer(20_000)
        if (index >= 0) {
            encoder.getInputImage(index)?.let { image ->
                fill(image.planes[0], picture.dataY, picture.strideY, picture.width, picture.height)
                fill(image.planes[1], picture.dataU, picture.strideU, picture.width / 2, picture.height / 2)
                fill(image.planes[2], picture.dataV, picture.strideV, picture.width / 2, picture.height / 2)
            }
            encoder.queueInputBuffer(index, 0, picture.width * picture.height * 3 / 2, captured, 0)
        }
        picture.release()
        val info = MediaCodec.BufferInfo()
        while (true) {
            val at = encoder.dequeueOutputBuffer(info, 8_000)
            if (at == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) continue
            if (at < 0) break
            val data = encoder.getOutputBuffer(at)!!.apply { position(info.offset); limit(info.offset + info.size) }
            if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) header = ByteArray(info.size).also(data::get)
            else {
                val packet = packet(info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0, info.presentationTimeUs, header, data)
                socket.send(packet.toByteString())
                sent += 1
                val took = System.currentTimeMillis() - info.presentationTimeUs / 1000.0
                delay = if (sent == 1L) took else delay * 0.95 + took * 0.05
                encodeMs = delay.toInt()
            }
            encoder.releaseOutputBuffer(at, false)
        }
    }
    private fun fill(plane: android.media.Image.Plane, source: ByteBuffer, stride: Int, width: Int, height: Int) {
        val target = plane.buffer
        val line = ByteArray(width)
        if (plane.pixelStride == 1) { for (r in 0 until height) { source.position(r * stride); source.get(line); target.position(r * plane.rowStride); target.put(line) } } else {
            for (r in 0 until height) { source.position(r * stride); source.get(line); val start = r * plane.rowStride; for (c in 0 until width) target.put(start + c * plane.pixelStride, line[c]) }
        }
        source.rewind()
    }
    private fun encoderFor(width: Int, height: Int): MediaCodec {
        codec?.let { if (shape == width to height) return it }
        release()
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
            setInteger(MediaFormat.KEY_BIT_RATE, bitrateFor(width, height))
            setInteger(MediaFormat.KEY_FRAME_RATE, frameRate)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 4)
            setInteger(MediaFormat.KEY_PRIORITY, 0)
            setInteger(MediaFormat.KEY_LATENCY, 0)
        }
        val made = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        made.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        made.start()
        codec = made
        shape = width to height
        wantKey = true
        return made
    }
    private fun release() { try { codec?.stop() } catch (_: IllegalStateException) { /* already failed */ }; codec?.release(); codec = null; header = null }

    override fun send(message: JSONObject) { if (!closed) socket.send(message.toString()) }
    override fun sound(packet: ByteArray) { if (!closed && socket.queueSize() < 1_000_000) socket.send(packet.toByteString()) }
    override fun keyFrame() { wantKey = true }
    override fun describe() = linkedMapOf("Codec" to "H264", "Encoder" to (codec?.name ?: "-"), "Sent" to "${shape.first} x ${shape.second}, $sent pictures", "Skipped" to "$skipped", "Encoding" to (encodeMs?.let { "$it ms" } ?: "-"))
    override fun close() { closed = true; if (::socket.isInitialized) socket.close(1000, null); worker.execute(::release); worker.shutdown() }

    companion object {
        suspend fun connect(api: Api, pairing: Pairing, frameRate: Int, events: LinkEvents): Link {
            val link = CableLink(events, frameRate)
            try { link.open(api, pairing) } catch (e: Exception) { link.close(); throw e }
            return link
        }
    }
}
