package app.alextran.immich.speech

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.speech.RecognizerIntent
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import io.flutter.plugin.common.PluginRegistry

private const val REQUEST_CODE = 0x5EA

/** Asks the phone's own speech app to listen, so this app needs no microphone permission. */
class SpeechPlugin : FlutterPlugin, ActivityAware, PluginRegistry.ActivityResultListener, SpeechApi {
  private var binding: ActivityPluginBinding? = null
  private var pending: ((Result<String?>) -> Unit)? = null

  private val intent
    get() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_WEB_SEARCH)
      .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)

  override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    SpeechApi.setUp(binding.binaryMessenger, this)
  }

  override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    SpeechApi.setUp(binding.binaryMessenger, null)
  }

  override fun onAttachedToActivity(binding: ActivityPluginBinding) {
    this.binding = binding
    binding.addActivityResultListener(this)
  }

  override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) = onAttachedToActivity(binding)

  override fun onDetachedFromActivityForConfigChanges() {
    binding?.removeActivityResultListener(this)
    binding = null
  }

  override fun onDetachedFromActivity() {
    onDetachedFromActivityForConfigChanges()
    finish(null)
  }

  override fun isAvailable() =
    binding?.activity?.let { intent.resolveActivity(it.packageManager) != null } ?: false

  override fun listen(callback: (Result<String?>) -> Unit) {
    finish(null)
    val activity = binding?.activity ?: return callback(Result.success(null))
    pending = callback
    try {
      activity.startActivityForResult(intent, REQUEST_CODE)
    } catch (_: ActivityNotFoundException) {
      finish(null)
    }
  }

  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
    if (requestCode != REQUEST_CODE) {
      return false
    }
    val heard = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
    finish(if (resultCode == Activity.RESULT_OK) heard else null)
    return true
  }

  private fun finish(heard: String?) {
    pending?.invoke(Result.success(heard))
    pending = null
  }
}
