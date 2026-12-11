package com.fleetora.driver

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.os.Bundle
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import android.view.WindowManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // OD-163: release and profile builds hide the app from screenshots,
        // screen recording and the recent-apps thumbnail. Debug stays
        // screenshot-friendly for testing. The build type decides, because
        // Flutter's profile build is debuggable (BuildConfig.DEBUG is true).
        if (BuildConfig.BUILD_TYPE != "debug") {
            window.setFlags(
                WindowManager.LayoutParams.FLAG_SECURE,
                WindowManager.LayoutParams.FLAG_SECURE,
            )
        }
        super.onCreate(savedInstanceState)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        // OD-166: the Profile shows the installed version and build number.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.fleetora.driver/app_info")
            .setMethodCallHandler { call, result ->
                if (call.method == "version") {
                    result.success(
                        mapOf(
                            "name" to BuildConfig.VERSION_NAME,
                            "build" to BuildConfig.VERSION_CODE,
                        ),
                    )
                } else {
                    result.notImplemented()
                }
            }
        // OD-237: the delivery photo is down-scaled and re-encoded on the phone.
        // Bitmap.compress writes no EXIF, so no location or device data is sent.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.fleetora.driver/photo")
            .setMethodCallHandler { call, result ->
                if (call.method != "compressJpeg") {
                    result.notImplemented()
                    return@setMethodCallHandler
                }
                val bytes = call.argument<ByteArray>("bytes")
                val maxSide = call.argument<Int>("maxSide") ?: 1280
                val quality = call.argument<Int>("quality") ?: 80
                if (bytes == null) {
                    result.error("invalid", "No photo", null)
                    return@setMethodCallHandler
                }
                Thread {
                    try {
                        val out = compressJpeg(bytes, maxSide, quality)
                        runOnUiThread { result.success(out) }
                    } catch (error: Throwable) {
                        // Never the photo or its path in the message.
                        runOnUiThread { result.error("compress", "Photo could not be prepared", null) }
                    }
                }.start()
            }
    }

    private fun compressJpeg(bytes: ByteArray, maxSide: Int, quality: Int): ByteArray {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: throw IllegalArgumentException("Not an image")
        val rotation = when (ExifInterface(ByteArrayInputStream(bytes)).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> 0f
        }
        val scale = minOf(1f, maxSide.toFloat() / maxOf(decoded.width, decoded.height))
        val matrix = Matrix().apply { postScale(scale, scale); postRotate(rotation) }
        val bitmap = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
        val stream = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, stream)
        if (bitmap !== decoded) bitmap.recycle()
        decoded.recycle()
        return stream.toByteArray()
    }
}
