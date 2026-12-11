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
        // The store id: prod keeps it unchanged (OD-222).
        applicationId = "com.fleetora.driver"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        // OD-223: versionName is the semver in pubspec.yaml; versionCode is the
        // build number, passed by CI with `--build-number` (pubspec's `+N` is
        // only the local default). Split APKs add 1000 * ABI index.
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    // OD-222: one environment per flavor. dev and staging get an id suffix so
    // the three install side by side; each has its own launcher label
    // (src/<flavor>/res/values*/strings.xml; prod uses main's). The API URL
    // and other dart-defines come from config/<flavor>.json
    // (`--dart-define-from-file`). No versionNameSuffix: the update gate
    // compares the version name as semver (OD-177).
    flavorDimensions += "environment"
    productFlavors {
        create("dev") {
            dimension = "environment"
            applicationIdSuffix = ".dev"
        }
        create("staging") {
            dimension = "environment"
            applicationIdSuffix = ".staging"
        }
        create("prod") {
            dimension = "environment"
        }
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
        // OD-225: R8 code shrinking and resource shrinking, stated here rather
        // than left to the Flutter plugin's default. proguard-rules.pro holds
        // the app's keep rules; plugins ship their own consumer rules.
        release {
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        // Not on profile: Flutter copies the profile build type into every
        // plugin library with minify on, and R8 then strips the plugins'
        // own classes (verified: "Missing class ...GeolocatorPlugin").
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
