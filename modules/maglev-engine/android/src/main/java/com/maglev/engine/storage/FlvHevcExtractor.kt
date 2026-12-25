package com.maglev.engine.storage

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.extractor.AacUtil
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.HevcConfig
import androidx.media3.container.NalUnitUtil
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import java.io.ByteArrayOutputStream
import java.io.IOException

/**
 * Reads TikTok's legacy FLV/HEVC (codec ID 12) stream format. Media3 1.11's built-in FLV reader
 * only accepts AVC, so this extractor handles HEVC video and AAC audio and leaves every other
 * container/codec to the normal extractors.
 */
internal data class FlvHevcConfig(
    val initializationData: List<ByteArray>,
    val nalUnitLengthFieldLength: Int,
    val width: Int,
    val height: Int,
    val pixelWidthHeightRatio: Float,
    val codecs: String?,
)

internal class FlvHevcExtractor : Extractor {
    private var output: ExtractorOutput? = null
    private var video: TrackOutput? = null
    private var audio: TrackOutput? = null
    private var videoConfig: FlvHevcConfig? = null
    private var audioReady = false
    private var headerRead = false
    private var firstSampleTimeUs: Long? = null

    override fun sniff(input: ExtractorInput): Boolean {
        val header = ByteArray(9)
        val tagHeader = ByteArray(11)
        val firstPayloadByte = ByteArray(1)
        return try {
            if (!input.peekFully(header, 0, header.size, true)) return false
            if (header[0] != 'F'.code.toByte() || header[1] != 'L'.code.toByte() || header[2] != 'V'.code.toByte()) return false
            val dataOffset = uint32(header, 5)
            if (dataOffset < 9 || dataOffset > Int.MAX_VALUE.toLong() - 4L) return false
            input.resetPeekPosition()
            input.advancePeekPosition(dataOffset.toInt() + 4)
            for (index in 0 until 4096) {
                if (!input.peekFully(tagHeader, 0, tagHeader.size, true)) break
                val type = tagHeader[0].toInt() and 0xff
                val size = uint24(tagHeader, 1)
                if (type == TAG_VIDEO) {
                    if (size < 1) return false
                    if (!input.peekFully(firstPayloadByte, 0, 1, true)) return false
                    return (firstPayloadByte[0].toInt() and 0x0f) == VIDEO_CODEC_HEVC
                }
                input.advancePeekPosition(size + 4)
            }
            false
        } catch (_: Exception) {
            false
        } finally {
            input.resetPeekPosition()
        }
    }

    override fun init(output: ExtractorOutput) {
        this.output = output
    }

    override fun read(input: ExtractorInput, seekPosition: PositionHolder): Int {
        if (!headerRead) {
            val header = ByteArray(9)
            if (!input.readFully(header, 0, header.size, true)) return Extractor.RESULT_END_OF_INPUT
            if (header[0] != 'F'.code.toByte() || header[1] != 'L'.code.toByte() || header[2] != 'V'.code.toByte()) {
                throw IOException("Invalid FLV header")
            }
            val flags = header[4].toInt() and 0xff
            val dataOffset = uint32(header, 5)
            if (dataOffset < 9 || dataOffset > Int.MAX_VALUE - 4) throw IOException("Invalid FLV header size")
            input.skipFully(dataOffset.toInt() - 9 + 4)
            val out = output ?: throw IllegalStateException("Extractor not initialized")
            if (flags and 0x01 != 0) video = out.track(TAG_VIDEO, C.TRACK_TYPE_VIDEO)
            if (flags and 0x04 != 0) audio = out.track(TAG_AUDIO, C.TRACK_TYPE_AUDIO)
            out.endTracks()
            out.seekMap(SeekMap.Unseekable(C.TIME_UNSET))
            headerRead = true
            return Extractor.RESULT_CONTINUE
        }

        val tagHeader = ByteArray(11)
        if (!input.readFully(tagHeader, 0, tagHeader.size, true)) return Extractor.RESULT_END_OF_INPUT
        val type = tagHeader[0].toInt() and 0xff
        val size = uint24(tagHeader, 1)
        val timestampMs = (tagHeader[7].toLong() and 0xffL) shl 24 or uint24(tagHeader, 4).toLong()
        val payload = ByteArray(size)
        input.readFully(payload, 0, payload.size)
        val previousTagSize = ByteArray(4)
        input.readFully(previousTagSize, 0, previousTagSize.size)

        when (type) {
            TAG_VIDEO -> consumeVideo(payload, timestampMs * 1_000L)
            TAG_AUDIO -> consumeAudio(payload, timestampMs * 1_000L)
        }
        return Extractor.RESULT_CONTINUE
    }

    private fun consumeVideo(payload: ByteArray, timestampUs: Long) {
        if (payload.size < 5) throw IOException("Truncated FLV video tag")
        val frameType = (payload[0].toInt() ushr 4) and 0x0f
        val codec = payload[0].toInt() and 0x0f
        if (codec != VIDEO_CODEC_HEVC) throw IOException("Unexpected FLV video codec")
        val packetType = payload[1].toInt() and 0xff
        val compositionTimeUs = signedInt24(payload, 2) * 1_000L
        val presentationTimeUs = timestampUs + compositionTimeUs

        when (packetType) {
            0 -> {
                val configBytes = payload.copyOfRange(5, payload.size)
                val config = parseHevcConfig(configBytes)
                if (config.initializationData.isEmpty() || config.width <= 0 || config.height <= 0) {
                    throw IOException("Invalid FLV HEVC configuration")
                }
                videoConfig = config
                val format = Format.Builder()
                    .setContainerMimeType(MimeTypes.VIDEO_FLV)
                    .setSampleMimeType(MimeTypes.VIDEO_H265)
                    .setCodecs(config.codecs)
                    .setWidth(config.width)
                    .setHeight(config.height)
                    .setPixelWidthHeightRatio(config.pixelWidthHeightRatio)
                    .setInitializationData(config.initializationData)
                    .build()
                video?.format(format)
            }
            1 -> {
                val config = videoConfig ?: return
                val sample = lengthPrefixedToAnnexB(
                    payload,
                    5,
                    payload.size - 5,
                    config.nalUnitLengthFieldLength,
                )
                if (sample.isEmpty()) return
                val flags = if (frameType == 1) C.BUFFER_FLAG_KEY_FRAME else 0
                val timeUs = normalizedTime(presentationTimeUs)
                val data = video ?: throw IOException("Missing FLV video track")
                data.sampleData(ParsableByteArray(sample), sample.size)
                data.sampleMetadata(timeUs, flags, sample.size, 0, null)
            }
            2 -> Unit // End of sequence.
            else -> Unit
        }
    }

    private fun consumeAudio(payload: ByteArray, timestampUs: Long) {
        if (payload.size < 2) throw IOException("Truncated FLV audio tag")
        val soundFormat = (payload[0].toInt() ushr 4) and 0x0f
        if (soundFormat != AUDIO_FORMAT_AAC) throw IOException("Unsupported FLV audio codec")
        when (payload[1].toInt() and 0xff) {
            0 -> {
                val configBytes = payload.copyOfRange(2, payload.size)
                val config = AacUtil.parseAudioSpecificConfig(configBytes)
                val format = Format.Builder()
                    .setContainerMimeType(MimeTypes.VIDEO_FLV)
                    .setSampleMimeType(MimeTypes.AUDIO_AAC)
                    .setCodecs(config.codecs)
                    .setChannelCount(config.channelCount)
                    .setSampleRate(config.sampleRateHz)
                    .setInitializationData(listOf(configBytes))
                    .build()
                audio?.format(format)
                audioReady = true
            }
            1 -> {
                if (!audioReady) return
                val size = payload.size - 2
                if (size <= 0) return
                val sample = payload.copyOfRange(2, payload.size)
                val timeUs = normalizedTime(timestampUs)
                val data = audio ?: throw IOException("Missing FLV audio track")
                data.sampleData(ParsableByteArray(sample), sample.size)
                data.sampleMetadata(timeUs, C.BUFFER_FLAG_KEY_FRAME, sample.size, 0, null)
            }
        }
    }

    private fun normalizedTime(timeUs: Long): Long {
        val base = firstSampleTimeUs ?: timeUs.also { firstSampleTimeUs = it }
        return timeUs - base
    }

    override fun seek(position: Long, timeUs: Long) {
        if (position == 0L) {
            videoConfig = null
            audioReady = false
            headerRead = false
            firstSampleTimeUs = null
        }
    }

    override fun release() = Unit

    companion object {
        /**
         * Media3 1.11 dereferences VPS layerInfos for single-layer VPS records, where that field
         * is intentionally null. Parse SPS/PPS without VPS to obtain dimensions, then rebuild
         * decoder initialization data from every original NAL in its original order.
         */
        internal fun parseHevcConfig(record: ByteArray): FlvHevcConfig {
            require(record.size >= 23) { "Truncated HEVC configuration record" }
            val arrayCount = record[22].toInt() and 0xff
            val filtered = ByteArrayOutputStream(record.size)
            filtered.write(record, 0, 23)
            val allNals = ByteArrayOutputStream(record.size)
            var position = 23
            var keptArrays = 0

            repeat(arrayCount) {
                require(record.size - position >= 3) { "Truncated HEVC configuration array" }
                val header = record[position++].toInt() and 0xff
                val nalType = header and 0x3f
                val count = ((record[position++].toInt() and 0xff) shl 8) or
                    (record[position++].toInt() and 0xff)
                val arrayOut = ByteArrayOutputStream()
                arrayOut.write(header)
                arrayOut.write((count ushr 8) and 0xff)
                arrayOut.write(count and 0xff)

                repeat(count) {
                    require(record.size - position >= 2) { "Truncated HEVC NAL length" }
                    val length = ((record[position++].toInt() and 0xff) shl 8) or
                        (record[position++].toInt() and 0xff)
                    require(length > 0 && length <= record.size - position) { "Invalid HEVC NAL length" }
                    allNals.write(START_CODE)
                    allNals.write(record, position, length)
                    if (nalType != NalUnitUtil.H265_NAL_UNIT_TYPE_VPS) {
                        arrayOut.write((length ushr 8) and 0xff)
                        arrayOut.write(length and 0xff)
                        arrayOut.write(record, position, length)
                    }
                    position += length
                }

                if (nalType != NalUnitUtil.H265_NAL_UNIT_TYPE_VPS) {
                    filtered.write(arrayOut.toByteArray())
                    keptArrays++
                }
            }
            if (position < record.size) filtered.write(record, position, record.size - position)
            val filteredRecord = filtered.toByteArray()
            filteredRecord[22] = keptArrays.toByte()
            val parsed = HevcConfig.parse(ParsableByteArray(filteredRecord))
            val initialization = allNals.toByteArray()
            require(initialization.isNotEmpty() && parsed.width > 0 && parsed.height > 0) {
                "Invalid FLV HEVC configuration"
            }
            return FlvHevcConfig(
                initializationData = listOf(initialization),
                nalUnitLengthFieldLength = parsed.nalUnitLengthFieldLength,
                width = parsed.width,
                height = parsed.height,
                pixelWidthHeightRatio = parsed.pixelWidthHeightRatio,
                codecs = parsed.codecs,
            )
        }

        private const val TAG_AUDIO = 8
        private const val TAG_VIDEO = 9
        private const val VIDEO_CODEC_HEVC = 12
        private const val AUDIO_FORMAT_AAC = 10
        private val START_CODE = byteArrayOf(0, 0, 0, 1)

        internal fun signedInt24(data: ByteArray, offset: Int): Int {
            val value = uint24(data, offset)
            return if (value and 0x800000 != 0) value or -0x1000000 else value
        }

        internal fun lengthPrefixedToAnnexB(
            data: ByteArray,
            offset: Int,
            length: Int,
            lengthFieldSize: Int,
        ): ByteArray {
            require(lengthFieldSize in 1..4)
            require(offset >= 0 && length >= 0 && offset + length <= data.size)
            val out = ByteArrayOutputStream(length + 32)
            var position = offset
            val end = offset + length
            while (position < end) {
                if (end - position < lengthFieldSize) throw IllegalArgumentException("Truncated NAL length")
                var nalLength = 0
                repeat(lengthFieldSize) { nalLength = (nalLength shl 8) or (data[position++].toInt() and 0xff) }
                if (nalLength <= 0 || nalLength > end - position) throw IllegalArgumentException("Invalid NAL length")
                out.write(START_CODE)
                out.write(data, position, nalLength)
                position += nalLength
            }
            return out.toByteArray()
        }

        private fun uint24(data: ByteArray, offset: Int): Int =
            ((data[offset].toInt() and 0xff) shl 16) or
                ((data[offset + 1].toInt() and 0xff) shl 8) or
                (data[offset + 2].toInt() and 0xff)

        private fun uint32(data: ByteArray, offset: Int): Long =
            ((data[offset].toLong() and 0xffL) shl 24) or
                ((data[offset + 1].toLong() and 0xffL) shl 16) or
                ((data[offset + 2].toLong() and 0xffL) shl 8) or
                (data[offset + 3].toLong() and 0xffL)
    }
}
