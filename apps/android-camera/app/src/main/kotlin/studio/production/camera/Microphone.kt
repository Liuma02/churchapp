package studio.production.camera

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.MediaRecorder
import android.os.Process
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.concurrent.thread
import kotlin.math.abs

const val SOUND_RATE = 48_000
private const val PACKET_SAMPLES = SOUND_RATE / 100
private const val PACKET_MS = 10

/** One byte 2, the stream number, two unused, the rate, the number of the first sample, then 16-bit samples with the low byte first. */
fun soundPacket(stream: Int, rate: Int, first: Long, samples: ShortArray): ByteArray {
    val out = ByteBuffer.allocate(16 + samples.size * 2)
    out.put(2).put(stream.toByte()).putShort(0).putInt(rate).putDouble(first.toDouble()).order(ByteOrder.LITTLE_ENDIAN)
    for (s in samples) out.putShort(s)
    return out.array()
}

/** Hands on the microphone in pieces of 10 ms, with the loudest sample of each, from 0 to 1. */
class Microphone(private val onPacket: (ByteArray, Float) -> Unit, private val onLost: () -> Unit) {
    @Volatile private var open = true
    /** From something being heard to its packet being ready. Measured from the phone's own sound clock. */
    @Volatile var delayMs = 20.0; private set
    private val recorder: AudioRecord

    init {
        // CAMCORDER is the source Android tunes for filming: the microphone beside the camera, without call processing.
        @SuppressLint("MissingPermission")
        recorder = AudioRecord(MediaRecorder.AudioSource.CAMCORDER, SOUND_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(AudioRecord.getMinBufferSize(SOUND_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), PACKET_SAMPLES * 2 * 8))
        if (recorder.state != AudioRecord.STATE_INITIALIZED) { recorder.release(); throw IOException("The microphone could not be opened.") }
        recorder.startRecording()
        if (recorder.recordingState != AudioRecord.RECORDSTATE_RECORDING) { recorder.release(); throw IOException("Another app is using the microphone.") }
        streams = (streams + 1) % 256
        val stream = streams
        thread(name = "microphone") { run(stream) }
    }

    private fun run(stream: Int) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val samples = ShortArray(PACKET_SAMPLES)
        val stamp = AudioTimestamp()
        var read = 0L
        var lost = false
        while (open) {
            var filled = 0
            while (open && filled < samples.size) {
                val n = recorder.read(samples, filled, samples.size - filled)
                if (n <= 0) { lost = open; open = false; break }
                filled += n
            }
            if (filled < samples.size) break
            read += filled
            if (read % SOUND_RATE == 0L && recorder.getTimestamp(stamp, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) {
                val heardAt = stamp.nanoTime + (read - stamp.framePosition) * 1_000_000_000L / SOUND_RATE
                val age = (System.nanoTime() - heardAt) / 1e6
                if (age in 0.0..500.0) delayMs += (age + PACKET_MS - delayMs) * if (read == SOUND_RATE.toLong()) 1.0 else 0.2
            }
            onPacket(soundPacket(stream, SOUND_RATE, read - filled, samples), samples.maxOf { abs(it.toInt()) } / 32768f)
        }
        try { recorder.stop() } catch (_: IllegalStateException) { /* already stopped */ }
        recorder.release()
        if (lost) onLost()
    }
    fun close() { open = false }

    /** Begins anywhere, so that an app opened again is never taken for the one before. */
    private companion object { var streams = (0..255).random() }
}
