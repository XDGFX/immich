package app.alextran.immich.privacy

import android.app.Activity
import android.view.WindowManager
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding

class ScreenPrivacyPlugin : FlutterPlugin, ActivityAware, ScreenPrivacyApi {
  private var activity: Activity? = null
  private var isPrivate = false

  override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    ScreenPrivacyApi.setUp(binding.binaryMessenger, this)
  }

  override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    ScreenPrivacyApi.setUp(binding.binaryMessenger, null)
  }

  override fun onAttachedToActivity(binding: ActivityPluginBinding) {
    activity = binding.activity
    apply()
  }

  override fun onDetachedFromActivityForConfigChanges() {
    activity = null
  }

  override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) {
    onAttachedToActivity(binding)
  }

  override fun onDetachedFromActivity() {
    activity = null
  }

  override fun setPrivate(isPrivate: Boolean) {
    this.isPrivate = isPrivate
    apply()
  }

  private fun apply() {
    val window = activity?.window ?: return
    if (isPrivate) {
      window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    } else {
      window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }
}
