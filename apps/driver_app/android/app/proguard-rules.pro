# Fleetora driver app keep rules (OD-225), added to Flutter's own
# flutter_proguard_rules.pro and the plugins' consumer rules.

# MainActivity is named in the manifest and owns the app_info channel
# (OD-166) and FLAG_SECURE (OD-163).
-keep class com.fleetora.driver.MainActivity { *; }

# Not repeated here because the plugins ship them as consumer rules:
# maplibre_android keeps org.maplibre.** and com.google.gson.** (the
# classes its Dart code looks up by name through JNI), jni and jni_flutter
# keep their bridge classes. Recheck after a plugin upgrade.
