package studio.production.camera

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer

class PairingTest {
    private val fingerprint = "ab".repeat(32)

    @Test fun readsTheCodeFromTheComputer() {
        val found = Invitation.parse("https://192.168.8.108:47800/#t=abcDEF_123-xyz&f=$fingerprint")!!
        assertEquals(Invitation("192.168.8.108", 47800, "abcDEF_123-xyz", fingerprint), found)
        assertTrue(!found.cable)
    }
    @Test fun readsTheUsbLink() {
        val found = Invitation.parse("productionstudio://localhost:47801/#t=abcDEF_123-xyz")!!
        assertTrue(found.cable)
        assertNull(found.fingerprint)
    }
    @Test fun refusesOtherCodes() {
        for (text in listOf("", "hello", "https://example.com/", "http://192.168.1.2:47800/#t=abcDEF_123-xyz&f=$fingerprint", "https://192.168.1.2:47800/#t=abcDEF_123-xyz", "productionstudio://evil.example:1/#t=abcDEF_123-xyz", "https://192.168.1.2:47800/#t=abcDEF_123-xyz&f=zz")) assertNull(text, Invitation.parse(text))
    }
    @Test fun keepsThePairing() {
        val pairing = Pairing("Desk", 3, "s".repeat(43), "192.168.8.108", 47800, fingerprint)
        assertEquals(pairing, Pairing.fromJson(pairing.toJson()))
        assertEquals("Bearer 3.${"s".repeat(43)}", pairing.credentials)
        assertNull(Pairing.fromJson("{}"))
    }
    @Test fun packsPicturesTheWayTheComputerReadsThem() {
        val data = ByteBuffer.wrap(byteArrayOf(9, 9))
        assertArrayEquals(byteArrayOf(1, 0, 0, 0, 0, 0, 0, 1, 2, 7, 9, 9), packet(true, 258, byteArrayOf(7), data))
        assertArrayEquals(byteArrayOf(0, 0, 0, 0, 0, 0, 0, 0, 5, 9), packet(false, 5, byteArrayOf(7), ByteBuffer.wrap(byteArrayOf(9))))
    }
    @Test fun writesSoundAsTheComputerReadsIt() {
        val packet = ByteBuffer.wrap(soundPacket(200, 48_000, 960, shortArrayOf(1, -2, 32767)))
        assertEquals(22, packet.limit())
        assertEquals(2, packet.get(0).toInt())
        assertEquals(200, packet.get(1).toInt() and 255)
        assertEquals(48_000, packet.getInt(4))
        assertEquals(960.0, packet.getDouble(8), 0.0)
        assertArrayEquals(byteArrayOf(1, 0, -2, -1, -1, 127), packet.array().copyOfRange(16, 22))
    }
}
