package com.myeongjak.library

import java.io.File
import java.nio.file.Files
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LegacyNarrationCacheTest {
  @get:Rule val temporary = TemporaryFolder()

  @Test fun removesOldVoiceFilesAndPreservesBooksAndOtherAppData() {
    val cache = temporary.newFolder("cache")
    val legacy = File(cache, "device-narration").apply { mkdir() }
    File(legacy, "old.wav").writeText("device speech")
    File(legacy, "partial.wav").writeText("partial speech")
    val book = File(cache, "saved-book.txt").apply { writeText("saved book") }
    val cloud = File(cache, "selected-narrator.mp3").apply { writeText("cloud audio") }
    val settings = temporary.newFile("settings.json").apply { writeText("reading progress") }

    assertTrue(LegacyNarrationCache.remove(cache))
    assertFalse(legacy.exists())
    assertEquals("saved book", book.readText())
    assertEquals("cloud audio", cloud.readText())
    assertEquals("reading progress", settings.readText())
    assertTrue(LegacyNarrationCache.remove(cache))
  }

  @Test fun missingDirectoryIsNotCreated() {
    val cache = temporary.newFolder("cache")
    assertTrue(LegacyNarrationCache.remove(cache))
    assertTrue(cache.listFiles()!!.isEmpty())
  }

  @Test fun doesNotFollowLinksInsideLegacyDirectory() {
    val cache = temporary.newFolder("cache")
    val legacy = File(cache, "device-narration").apply { mkdir() }
    val books = temporary.newFolder("books")
    val book = File(books, "book.txt").apply { writeText("keep") }
    Files.createSymbolicLink(File(legacy, "linked-books").toPath(), books.toPath())

    assertTrue(LegacyNarrationCache.remove(cache))
    assertFalse(legacy.exists())
    assertEquals("keep", book.readText())
  }

  @Test fun doesNotFollowLegacyDirectoryIfItIsALink() {
    val cache = temporary.newFolder("cache")
    val books = temporary.newFolder("books")
    val book = File(books, "book.txt").apply { writeText("keep") }
    Files.createSymbolicLink(File(cache, "device-narration").toPath(), books.toPath())

    assertTrue(LegacyNarrationCache.remove(cache))
    assertTrue(books.exists())
    assertEquals("keep", book.readText())
  }
}
