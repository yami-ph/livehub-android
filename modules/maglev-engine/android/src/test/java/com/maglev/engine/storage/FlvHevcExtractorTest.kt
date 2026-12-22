package com.maglev.engine.storage

import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.HevcConfig
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FlvHevcExtractorTest {
    @Test fun parsesTheTikTokLegacyFlvHevcConfigurationRecord() {
        val record = hex(
            "01 01 60 00 00 00 00 00 00 00 00 00 5d f0 00 fc fd f8 f8 00 00 07 03 " +
                "20 00 01 00 18 40 01 0c 01 ff ff 01 60 00 00 03 00 00 03 00 00 03 " +
                "00 00 03 00 5d 3c 09 21 00 01 00 22 42 01 01 01 60 00 00 03 00 00 " +
                "03 00 00 03 00 00 03 00 5d a0 05 02 00 50 17 3d 25 ca 24 20 20 " +
                "20 20 10 22 00 01 00 09 44 01 c0 e2 80 b1 70 66 48"
        )

        val config = HevcConfig.parse(ParsableByteArray(record))

        assertEquals(4, config.nalUnitLengthFieldLength)
        assertEquals(640, config.width)
        assertEquals(1280, config.height)
        assertEquals(1, config.initializationData.size)
        val csd = config.initializationData.single()
        assertTrue(csd.size > 67)
        assertArrayEquals(byteArrayOf(0, 0, 0, 1, 0x40, 1), csd.copyOfRange(0, 6))
    }

    @Test fun convertsLengthPrefixedHevcNalusToAnnexB() {
        val sample = byteArrayOf(0, 0, 0, 3, 0x26, 1, 2, 0, 0, 0, 2, 0x02, 3)
        val actual = FlvHevcExtractor.lengthPrefixedToAnnexB(sample, 0, sample.size, 4)
        assertArrayEquals(
            byteArrayOf(0, 0, 0, 1, 0x26, 1, 2, 0, 0, 0, 1, 0x02, 3),
            actual
        )
    }

    @Test fun compositionTimeIsSignedAsRequiredByFlv() {
        assertEquals(-1, FlvHevcExtractor.signedInt24(byteArrayOf(0xff.toByte(), 0xff.toByte(), 0xff.toByte()), 0))
        assertEquals(-8, FlvHevcExtractor.signedInt24(byteArrayOf(0xff.toByte(), 0xff.toByte(), 0xf8.toByte()), 0))
        assertEquals(32, FlvHevcExtractor.signedInt24(byteArrayOf(0, 0, 32), 0))
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsTruncatedNalUnits() {
        FlvHevcExtractor.lengthPrefixedToAnnexB(byteArrayOf(0, 0, 0, 5, 1), 0, 5, 4)
    }

    private fun hex(value: String): ByteArray =
        value.trim().split(Regex("\\s+")).map { it.toInt(16).toByte() }.toByteArray()
}
