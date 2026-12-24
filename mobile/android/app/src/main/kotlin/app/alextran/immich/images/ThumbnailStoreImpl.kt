package app.alextran.immich.images

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class ThumbnailStoreImpl(context: Context) : ThumbnailStoreApi {
  private val context = context.applicationContext

  override fun want(serverEndpoint: String, thumbnails: ByteArray) {
    ThumbnailStore.get(context).want(serverEndpoint, thumbnails) { anyMissing ->
      if (anyMissing) ThumbnailFillWorker.enqueue(context)
    }
  }

  override fun clear(callback: (Result<Unit>) -> Unit) {
    CoroutineScope(Dispatchers.IO).launch {
      ThumbnailFillWorker.cancel(context)
      callback(runCatching { ThumbnailStore.get(context).clear(forgetWanted = true) }.map {})
    }
  }
}
