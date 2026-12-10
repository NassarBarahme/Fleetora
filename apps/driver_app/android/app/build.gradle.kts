import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

val signingPropertiesPath = providers.environmentVariable("FLEETORA_ANDROID_KEY_PROPERTIES").orNull
val signingProperties = Properties()
if (signingPropertiesPath != null) {
    val signingPropertiesFile = file(signingPropertiesPath)
    if (!signingPropertiesFile.isFile) {
        throw GradleException("The private release signing configuration is unavailable.")
    }
    signingPropertiesFile.inputStream().use { signingProperties.load(it) }
    for (key in listOf("storeFile", "storePassword", "keyAlias", "keyPassword")) {
        if (signingProperties.getProperty(key).isNullOrBlank()) {
            throw GradleException("The private release signing configuration is incomplete.")
        }
    }
}
if (gradle.startParameter.taskNames.any { it.contains("release", ignoreCase = true) } && signingPropertiesPath == null) {
    throw GradleException("Set FLEETORA_ANDROID_KEY_PROPERTIES to a protected release signing file outside Git.")
}

android {
    namespace = "com.fleetora.driver"
    // permission_handler_android 14.x compiles against SDK 37 (its 14.0.0 changelog).
    // compileSdk only changes which APIs the build sees; targetSdk and minSdk stay
    // Flutter's defaults, so runtime behavior is unchanged.
    compileSdk = 37
    ndkVersion = flutter.ndkVersion

    buildFeatures {
        // MainActivity reads BuildConfig.BUILD_TYPE for FLAG_SECURE (OD-163).
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "com.fleetora.driver"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // Uses the version code from pubspec.yaml. When using split APKs, 1000 * ABI_VERSION
        // is added automatically by Flutter. (https://developer.android.com/studio/build/configure-apk-splits#configure-APK-versions)
        // You can force using the value of versionCode by specifying the `-P force-version-code-ignoring-abi=true`
        // flag during build.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (signingPropertiesPath != null) {
            create("release") {
                storeFile = file(signingProperties.getProperty("storeFile"))
                storePassword = signingProperties.getProperty("storePassword")
                keyAlias = signingProperties.getProperty("keyAlias")
                keyPassword = signingProperties.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}
