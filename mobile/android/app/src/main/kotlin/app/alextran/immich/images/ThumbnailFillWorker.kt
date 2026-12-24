package app.alextran.immich.images

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.alextran.immich.core.HttpClientManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.CacheControl
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

private const val TAG = "ThumbnailFillWorker"
private const val WORK_NAME = "thumbnail-fill"

// Over a VPN from abroad each fetch is mostly waiting, so the rate comes from how many wait at once.
private const val PARALLEL_FETCHES = 16

// The photos on screen go first, but a preview or video that never finishes must not stop the fill.
private const val MAX_YIELD_MS = 3000L
private const val MAX_FAILURES_IN_A_ROW = 20

// Android stops a worker after ten minutes.
private const val MAX_RUN_MS = 9 * 60 * 1000L

/** Fetches the thumbnails [ThumbnailStore] is missing, while charging on Wi-Fi. */
class ThumbnailFillWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
  companion object {
    fun enqueue(context: Context) {
      val request = OneTimeWorkRequestBuilder<ThumbnailFillWorker>()
        .setConstraints(
          Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED).setRequiresCharging(true).build()
        )
        .setBackoffCriteria(BackoffPolicy.LINEAR, 30, TimeUnit.SECONDS)
        .build()
      WorkManager.getInstance(context).enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.KEEP, request)
    }

    fun cancel(context: Context) {
      WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME)
    }
  }

  override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
    HttpClientManager.initialize(applicationContext)
    val store = ThumbnailStore.get(applicationContext)
    val endpoint = store.serverEndpoint ?: return@withContext Result.success()
    val missing = store.missing()
    val next = AtomicInteger()
    val saved = AtomicInteger()
    val failuresInARow = AtomicInteger()
    val noRoom = AtomicBoolean()
    val deadline = SystemClock.elapsedRealtime() + MAX_RUN_MS

    fun outOfTime() = SystemClock.elapsedRealtime() > deadline
    fun failing() = failuresInARow.get() >= MAX_FAILURES_IN_A_ROW

    coroutineScope {
      repeat(PARALLEL_FETCHES) {
        launch {
          while (!noRoom.get() && !failing() && !outOfTime()) {
            ensureActive()
            withTimeoutOrNull(MAX_YIELD_MS) { while (ImageFetcherManager.isFetching) delay(50) }
            val key = missing.getOrNull(next.getAndIncrement()) ?: break
            try {
              val (bytes, type) = fetch(endpoint, key)
              failuresInARow.set(0)
              when (store.save(key, bytes, type)) {
                SaveResult.SAVED -> saved.incrementAndGet()
                SaveResult.NO_ROOM -> noRoom.set(true)
                SaveResult.NOT_WANTED -> {}
              }
            } catch (e: CancellationException) {
              throw e
            } catch (e: Exception) {
              failuresInARow.incrementAndGet()
              Log.w(TAG, "Could not fetch a thumbnail: ${e.message}")
            }
          }
        }
      }
    }

    Log.i(TAG, "Saved ${saved.get()} of ${missing.size} missing thumbnails")
    if (failing() || (outOfTime() && !noRoom.get())) Result.retry() else Result.success()
  }

  private fun fetch(endpoint: String, key: ThumbnailKey): Pair<ByteArray, String?> {
    val url = "$endpoint/assets/${key.id}/thumbnail?size=thumbnail&edited=true&c=${Uri.encode(key.hash)}"
    val request = Request.Builder().url(url).cacheControl(CacheControl.Builder().noStore().build()).build()
    return HttpClientManager.getClient().newCall(request).execute().use { response ->
      if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
      val body = response.body ?: throw IOException("Empty response body")
      body.bytes() to response.header("Content-Type")
    }
  }
}
