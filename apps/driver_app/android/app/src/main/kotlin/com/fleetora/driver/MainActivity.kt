package com.fleetora.driver

import android.os.Bundle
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
    }
}
