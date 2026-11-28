package com.myeongjak.library

import java.io.File
import java.io.IOException
import java.io.UncheckedIOException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.util.Comparator

/** The retired device TTS stored WAVs only in this app-owned cache directory. */
object LegacyNarrationCache {
  fun remove(cacheDir: File): Boolean {
    val directory = File(cacheDir, "device-narration").toPath()
    return try {
      if (!Files.exists(directory, LinkOption.NOFOLLOW_LINKS)) return true
      // Do not follow symbolic links or clear other app caches, books or settings.
      Files.walk(directory).use { paths ->
        paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
      }
      true
    } catch (_: IOException) {
      false
    } catch (_: UncheckedIOException) {
      false
    } catch (_: SecurityException) {
      false
    }
  }
}
