package com.myeongjak.library

import android.net.Uri
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.ResolvingDataSource
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/** Called by ExoPlayer's loader thread, including while the Activity is stopped. */
@androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])
class CloudNarrationResolver(private val queue: NarrationQueue) : ResolvingDataSource.Resolver {
  private val urls = ConcurrentHashMap<Int, Pair<Long, Uri>>()

  fun invalidate() { urls.clear() }

  override fun resolveDataSpec(dataSpec: DataSpec): DataSpec {
    val index = dataSpec.uri.lastPathSegment?.toIntOrNull() ?: throw IOException("Invalid audio index")
    val row = queue.rows.getOrNull(index) ?: throw IOException("Invalid audio row")
    val cached = urls[index]
    if (cached != null && System.currentTimeMillis() - cached.first < 45 * 60 * 1000) return dataSpec.withUri(cached.second)
    val input = JSONObject().put("bookId", queue.bookId).put("pageNumber", row.pageNumber)
      .put("sentenceNumber", row.sentenceNumber).put("text", row.text)
    var result: JSONObject? = null
    for (attempt in 0..2) {
      result = request(input)
      if (!result.optBoolean("fallback") || result.optString("reason") != "busy") break
      if (attempt < 2) Thread.sleep(1000)
    }
    val response = result ?: throw IOException("Empty audio response")
    // Legacy servers can still return fallback:true. Never synthesize a local
    // replacement: temporary failures retry the same narrator, policy limits stop.
    if (response.optBoolean("fallback")) throw NarrationRequestException(
      if (response.optString("reason") in setOf("busy", "unavailable")) 503 else 403
    )
    val uri = Uri.parse(response.getString("audioUrl"))
    if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) throw IOException("Invalid audio URL")
    if (urls.size >= 8) urls.keys.minOrNull()?.let { urls.remove(it) }
    urls[index] = System.currentTimeMillis() to uri
    return dataSpec.withUri(uri)
  }

  private fun request(input: JSONObject): JSONObject {
    val connection = URL("https://korealib.com/api/trpc/readerAudio.getOrCreate").openConnection() as HttpURLConnection
    try {
      connection.requestMethod = "POST"
      connection.connectTimeout = 15000
      connection.readTimeout = 45000
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "application/json")
      connection.outputStream.use { it.write(JSONObject().put("json", input).toString().toByteArray(Charsets.UTF_8)) }
      if (connection.responseCode !in 200..299) throw NarrationRequestException(connection.responseCode)
      val body = connection.inputStream.bufferedReader().use { it.readText() }
      return JSONObject(body).getJSONObject("result").getJSONObject("data").getJSONObject("json")
    } finally { connection.disconnect() }
  }
}

/** Test substitution is never accepted from the WebView or an Intent. */
@androidx.annotation.OptIn(markerClass = [androidx.media3.common.util.UnstableApi::class])
object AudioResolverFactory {
  internal var testResolver: ResolvingDataSource.Resolver? = null
  fun create(queue: NarrationQueue): ResolvingDataSource.Resolver =
    (if (BuildConfig.DEBUG) testResolver else null) ?: CloudNarrationResolver(queue)
}
