package com.myeongjak.library

import android.app.Application
import android.util.Log

class MyeongjakApplication : Application() {
  override fun onCreate() {
    super.onCreate()
    // Runs before either the reader Activity or background playback service starts.
    // Retry on every process launch if an old file could not yet be removed.
    if (!LegacyNarrationCache.remove(cacheDir)) {
      Log.w("Narration", "Legacy device narration cache cleanup will retry on next launch")
    }
  }
}
