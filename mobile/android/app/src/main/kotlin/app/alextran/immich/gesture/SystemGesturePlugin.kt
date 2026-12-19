package app.alextran.immich.gesture

import android.app.Activity
import android.graphics.Rect
import android.os.Build
import android.view.View
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding

class SystemGesturePlugin : FlutterPlugin, ActivityAware, SystemGestureApi {
  private var activity: Activity? = null

  override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    SystemGestureApi.setUp(binding.binaryMessenger, this)
  }

  override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
    SystemGestureApi.setUp(binding.binaryMessenger, null)
  }

  override fun onAttachedToActivity(binding: ActivityPluginBinding) {
    activity = binding.activity
  }

  override fun onDetachedFromActivityForConfigChanges() {
    activity = null
  }

  override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) {
    activity = binding.activity
  }

  override fun onDetachedFromActivity() {
    activity = null
  }

  override fun setBackGestureExclusion(left: Long, top: Long, right: Long, bottom: Long) {
    exclude(listOf(Rect(left.toInt(), top.toInt(), right.toInt(), bottom.toInt())))
  }

  override fun clearBackGestureExclusion() {
    exclude(emptyList())
  }

  private fun exclude(rects: List<Rect>) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return
    }
    // The Flutter view fills the content view, so the two share a coordinate space.
    activity?.findViewById<View>(android.R.id.content)?.systemGestureExclusionRects = rects
  }
}
