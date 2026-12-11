# Fleetora driver app — Android release guide

- **Status:** written 2026-12-11 with `feature/driver-app-release-readiness` (OD-222..OD-228). The app is **not ready for a store release yet**: §11 lists what is missing.
- **Scope:** Android only. **iOS is out of scope**: no flavors, icons, signing or store setup exist for iOS, and the iOS build has not been validated.
- **Audience:** the driver app owner and whoever builds and uploads a release.
- **Related:** [DRIVER_APP_SECURITY.md](DRIVER_APP_SECURITY.md) (threat model, decisions D1–D4), [DRIVER_APP_TEST_PLAN.md](DRIVER_APP_TEST_PLAN.md) (manual tests, release smoke test), [DESIGN_SYSTEM_MOBILE.md](DESIGN_SYSTEM_MOBILE.md) §15 (icon and splash).

## 1. Flavors and config files (OD-222)

| Flavor | Application id | Launcher label (EN / AR) | Config file | Typical use |
| --- | --- | --- | --- | --- |
| `dev` | `com.fleetora.driver.dev` | Fleetora Driver (Dev) / فليتورا سائق (تطوير) | `config/dev.json` | Debug builds against a backend on this computer |
| `staging` | `com.fleetora.driver.staging` | Fleetora Driver (Staging) / فليتورا سائق (تجريبي) | `config/staging.json` | Testers against the staging server |
| `prod` | `com.fleetora.driver` (unchanged store id) | Fleetora Driver / فليتورا سائق | `config/prod.json` | The store release |

- The three install side by side on one phone. The Gradle namespace stays `com.fleetora.driver` for all of them.
- The labels live in `android/app/src/<flavor>/res/values/strings.xml` (English) and `values-ar/strings.xml` (Arabic). `prod` uses the `main` ones.
- Config files hold the dart-defines, passed with `--dart-define-from-file`. Only `config/<flavor>.example.json` is committed; `config/dev.json`, `config/staging.json` and `config/prod.json` are git-ignored. Copy an example and fill it in:

| Key | Meaning | dev example | staging / prod example |
| --- | --- | --- | --- |
| `API_BASE_URL` | API origin. `https://` is required outside debug builds; `http://` works only in debug, and only to 127.0.0.1, 10.0.2.2 and localhost (OD-162). | `http://10.0.2.2:3001` (the emulator's alias for this computer) | empty: **no real URL has been given yet** |
| `DRIVER_TASKS_SOURCE` | `api` (default) or `mock` (sample data; refused in release) | `api` | `api` |

- **Never put a password, token or key in a config file.** These values are compiled into the app and anyone with the APK can read them.
- **Wrong or missing config:** when `API_BASE_URL` is empty, not a URL, or `http://` outside debug, the app does not crash. It shows a calm screen, "التطبيق غير مُعدّ بعد" / "The app is not set up yet", in Arabic or English with a language switch, and sends no request. Debug builds add a hint for developers. Tested in `test/security/release_config_test.dart`.
- Unchanged: cleartext HTTP only in the debug manifest and network config, the release URL guard (https only), and `FLAG_SECURE` in profile and release builds (OD-162, OD-163).

## 2. Versioning (OD-223)

- **Version name:** the semver in `apps/driver_app/pubspec.yaml` (`version: 0.1.0+1` → name `0.1.0`). Raise it by hand for each release (MAJOR.MINOR.PATCH). It must stay plain semver: the update gate compares it with the server's minimum (OD-177), so no flavor suffix is added.
- **Build number (Android `versionCode`):** a whole number that only goes up; Google Play refuses a number it has already seen and anything above 2,100,000,000. Pass it with `--build-number`; the `+1` in pubspec is only the local default.
- **Next number by hand:** `./tools/driver_version.ps1 41` (PowerShell) or `tools/driver_version.sh 41` (POSIX) prints `42`. Both refuse anything that is not a whole number and anything above the Play limit.
- **CI:** the `driver-app` job passes `--build-number=${{ github.run_number }}`; the run number only grows within the workflow. A store build made outside CI must use a number above every number already uploaded.
- **Profile row:** shows `name (build)` from the installed APK's `BuildConfig` through the `app_info` channel (OD-166), so each flavor shows its own values. Verified on the built APKs: dev, staging and prod with `--build-number=7` all report `versionName 0.1.0`, `versionCode 7`.

## 3. Signing (OD-225)

Debug builds use the Android SDK's debug key. **Release builds refuse to start** unless `FLEETORA_ANDROID_KEY_PROPERTIES` names a properties file outside Git. There is no fallback to the debug key.

1. **Create the upload keystore once**, on a trusted computer, outside the repository (JDK `keytool`):

   ```powershell
   keytool -genkeypair -v -keystore D:\secure\fleetora\driver-upload.jks -storetype JKS -alias upload -keyalg RSA -keysize 4096 -validity 10000
   ```

   keytool asks for the passwords and the certificate name. Use long, unique passwords from a password manager.
2. **Write the properties file** next to it (same keys as `android/key.properties.example`, real values):

   ```properties
   storeFile=D:\\secure\\fleetora\\driver-upload.jks
   storePassword=...
   keyAlias=upload
   keyPassword=...
   ```

3. **Point the build at it** in the shell that builds: `$env:FLEETORA_ANDROID_KEY_PROPERTIES = 'D:\secure\fleetora\driver-upload.properties'`.
4. **Enroll in Play App Signing** when creating the app in the Play Console. Google keeps the app signing key; this keystore is only the upload key.
5. **Back it up:** two encrypted copies on separate media (for example an encrypted USB drive in a safe and the company password vault), plus the passwords in the vault. Test a restore once. Write down who has access.

> **WARNING: losing the upload keystore or its passwords cannot be undone from this repository.** With Play App Signing, Google support can reset the upload key after an identity check, which takes days and blocks every update meanwhile. Without Play App Signing, a lost key means the app can **never** be updated again under the same id. Never commit the keystore, the properties file or the passwords; `.gitignore` already blocks `key.properties`, `*.jks` and `*.keystore`.

## 4. Building each flavor (PowerShell)

From `C:\Projects\Fleetora\apps\driver_app`, with Flutter 3.47.7 / Dart 3.13.5.

```powershell
# One-time per flavor: copy the example and fill in the real values.
Copy-Item config\staging.example.json config\staging.json

# dev, debug, emulator against the local backend
flutter run --flavor dev --dart-define-from-file=config/dev.json

# dev debug APK (what CI builds)
flutter build apk --debug --flavor dev --dart-define-from-file=config/dev.example.json --build-number=1

# staging debug APK
flutter build apk --debug --flavor staging --dart-define-from-file=config/staging.json --build-number=1

# Release-like check without keys: profile, AOT and obfuscated (no R8, see §6)
flutter build apk --profile --flavor prod --obfuscate --split-debug-info=D:\fleetora-symbols\check --dart-define-from-file=config/prod.json --build-number=1

# Store release (needs the signing file, §3, and a real https URL in config/prod.json)
$env:FLEETORA_ANDROID_KEY_PROPERTIES = 'D:\secure\fleetora\driver-upload.properties'
$build = ./..\..\tools\driver_version.ps1 41
flutter build appbundle --release --flavor prod --obfuscate --split-debug-info=D:\fleetora-symbols\0.1.0+$build --dart-define-from-file=config/prod.json --build-number=$build
```

The output is `build\app\outputs\bundle\prodRelease\app-prod-release.aab` (or `flutter-apk\app-prod-release.apk` with `build apk`).

## 5. CI job (OD-226)

- **Job id `driver-app`, check name `Driver app (analyze, test, dev debug APK)`**, in `.github/workflows/ci.yml` next to `flutter-core`, on the same pinned Flutter 3.47.7 / Dart 3.13.5.
- Steps: pub get with the lockfile enforced, `flutter analyze` and `flutter test` for `packages/fleetora_core` and `apps/driver_app`, then `flutter build apk --debug --flavor dev --dart-define-from-file=config/dev.example.json --build-number=<run number>`.
- Caches: the Flutter SDK and pub cache through `subosito/flutter-action` (`cache: true`, as in `flutter-core`), and Gradle through `actions/setup-java` (`cache: gradle`).
- No secrets: it builds only the dev debug APK from the public example config.
- The required checks in GitHub are unchanged. To require this job, add the check name above in the branch protection settings. `flutter-core` still runs the driver app's analyze and tests as before.

## 6. Shrinking and obfuscation (OD-225)

- **R8 code shrinking and resource shrinking** are on for `release` (`isMinifyEnabled`, `isShrinkResources`, `proguard-android-optimize.txt` plus `android/app/proguard-rules.pro`). Flutter's plugin already turned them on for release by default; the build file now states it, and a test keeps it.
- **Not on profile:** Flutter copies the profile build type into every plugin library with minify on, and R8 then strips the plugins' own classes. The build fails with "Missing class com.baseflow.geolocator.GeolocatorPlugin" (tried 2026-12-11). The keyless profile check (§4) therefore does not exercise R8.
- **Keep rules:** the app keeps `MainActivity` (manifest entry, the `app_info` channel, `FLAG_SECURE`). The plugins ship their own consumer rules: `maplibre_android` keeps `org.maplibre.**` and `com.google.gson.**` (its Dart code looks these classes up by name through JNI), and `jni` / `jni_flutter` keep their bridge classes. Flutter adds its own rules. Recheck after a plugin upgrade.
- **Dart obfuscation:** always build releases with `--obfuscate --split-debug-info=<dir>`. It writes one `app.<abi>.symbols` file per ABI.
- **Symbols to keep:** archive the `--split-debug-info` folder and `build\app\outputs\mapping\prodRelease\mapping.txt` (the R8 map) per version and build number, outside the repository, readable only by release managers. Upload `mapping.txt` to the Play Console for that version. Read an obfuscated Dart trace with `flutter symbolize -i <trace> -d <symbols file>`. Without the symbols, crash traces from that build cannot be read.
- **Size**, measured 2026-12-11. These are universal APKs with three ABIs, `prod` flavor, `--obfuscate`, from this branch. They are unsigned: the signing guard was bypassed in a local, uncommitted edit only for this measurement, because no key may be created. Signing adds a few kilobytes.

| Release build | APK | DEX | Resources (`res/` + `resources.arsc`) | Flutter assets |
| --- | --- | --- | --- | --- |
| R8 and resource shrinking off | 90,589,513 B (86.4 MiB) | 4,496,208 B | 400,298 B | 724,611 B |
| R8 and resource shrinking on (this branch) | 86,839,184 B (82.8 MiB) | 848,904 B | 309,290 B | 724,611 B |
| Saved | 3,750,329 B (−4.1%) | −81% | −23% | — |

- Native code (Flutter engine, AOT Dart, MapLibre: 84.7 MB across three ABIs) is most of the APK and R8 does not touch it. An app bundle (`appbundle`) lets Play deliver one ABI per phone, about a third of that.
- Dropping the unused Medium and Bold font files (OD-228) took the Flutter assets from 1,416,630 B (main, profile build) to 724,611 B.
- The R8 mapping (`mapping/prodRelease/mapping.txt`) shows every plugin entry class kept under a short name: geolocator, url_launcher, flutter_secure_storage, permission_handler, maplibre. It also shows `GeneratedPluginRegistrant`, `MainActivity`, `GeolocatorLocationService`, `org.maplibre.**`, `com.google.gson.**` and the `jni` bridge kept by name.
- **Camera package (OD-237), checked 2026-12-11:**
  - An unsigned `prod` release with `--obfuscate`, R8 and resource shrinking builds (the signing guard was bypassed in a local, uncommitted edit only for this check, then restored).
  - `mapping.txt` keeps `io.flutter.plugins.camerax.CameraAndroidCameraxPlugin`, renamed and still referenced by the plugin registrant, and 154 camerax classes. CameraX itself (`androidx.camera.*`) is present.
  - The universal APK is 88,960,574 B, about 2.1 MB more than the earlier measurement, which mostly comes from CameraX.
  - **Not verified:** taking a photo on the shrunk release build (the unsigned APK cannot be installed) and the native compression on a phone. Both are in the test plan's proof-of-delivery steps.
- **Not verified at runtime:** sign-in, the task list, details, location sharing and url_launcher on the shrunk release build. The unsigned APK cannot be installed, and no backend was started. Run the release smoke test ([DRIVER_APP_TEST_PLAN.md](DRIVER_APP_TEST_PLAN.md), release readiness C) with the real key before the first upload.

## 7. Android permissions (OD-225 audit)

From the merged manifest of the built APKs (all flavors are the same).

| Permission | From | Why |
| --- | --- | --- |
| `INTERNET` | app | Talk to the Fleetora API over HTTPS |
| `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION` | app | Location sharing while the driver has it on (DRIVER_API_V1 §3.4); asked at runtime, while in use only |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION` | app | Sharing keeps going with the screen off through geolocator's `GeolocatorLocationService` (`foregroundServiceType="location"`, not exported) with a visible notification; required on Android 14+ |
| `POST_NOTIFICATIONS` | app | The visible "sharing location" notification (asked at runtime on Android 13+) |
| `CAMERA` | app (also the camera plugin) | The in-app delivery photo when the company requires photo proof (OD-237). It is asked at runtime after the app's own explanation, only when the driver taps "Take photo". `android.hardware.camera.any` is `required="false"`, so phones without a camera still install the app |
| ~~`RECORD_AUDIO`~~, ~~`WRITE_EXTERNAL_STORAGE`~~, ~~`READ_EXTERNAL_STORAGE`~~ | camera plugin (the read is implied by the merger from its write) | **Removed** (`tools:node="remove"`): no video or audio is recorded and shared storage is never read or written. `android.hardware.camera` and `camera.any` are both `required="false"` (checked in the built APK with `aapt2 dump badging`) |
| `ACCESS_NETWORK_STATE` | MapLibre | The map's connectivity receiver |
| `<id>.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | androidx.core | Signature-level permission that keeps the app's dynamic receivers private |
| ~~`ACCESS_WIFI_STATE`~~ | MapLibre | **Removed** (`tools:node="remove"`): no MapLibre class uses it, and geolocator's Wi-Fi lock, the only other user, is off |

- **Never present:** `ACCESS_BACKGROUND_LOCATION`. Location works only while the driver has sharing on, through the foreground service; the app never reads location in the background without that notification.
- **Components:** only the launcher activity is exported. url_launcher's `WebViewActivity`, Play services' `GoogleApiActivity`, the geolocator service and androidx's startup provider are all `exported="false"`. The androidx profile installer receiver is removed (OD-162).
- **Backup:** `allowBackup="false"`, and `data_extraction_rules.xml` excludes every domain from cloud backup and device transfer, so tokens in secure storage and any app data never leave the phone that way.

## 8. Error reporting seam (OD-227)

`lib/core/errors/error_reporter.dart` defines `ErrorReporter` and a `NoopErrorReporter` default. Flutter and uncaught platform errors go through `reportError`, which writes the redacted log line (OD-162) and hands the reporter an `ErrorReport` redacted by `redactForReport`: no tokens, phones, e-mails, coordinates, amounts, names, addresses or tracking numbers, and no stack trace in release builds. **Nothing is sent anywhere today.** A vendor is added later with one class passed to `installErrorReporting(reporter: …)` in `main.dart`. **Choosing the vendor and its privacy review is an open owner decision.** A widget that fails to build shows a calm two-language message in profile and release builds, never the error text.

## 9. Google Play "Data safety" (draft)

Derived from what the app does today. To be reviewed by the owner and the privacy-policy author before submission.

| Question | Draft answer |
| --- | --- |
| Does the app collect or share user data? | Collects: yes. Shares with third parties: **no**. |
| Encrypted in transit? | Yes (HTTPS only in release builds). |
| Can users request deletion? | Accounts are created and offboarded by the driver's company. **Open:** Play requires a deletion request path (web link or in-app); not built yet. |
| Ads, analytics, third-party SDKs | No ads, no analytics, no crash-reporting SDK, no advertising id. |

| Data type (Play category) | Collected | Purpose | Optional? | Notes |
| --- | --- | --- | --- | --- |
| Phone number (Personal info) | Yes | Account management (sign-in) | Required | The driver's own number; sent at sign-in |
| Name (Personal info) | Yes (received from the server, shown in Profile) | Account management | Required | The driver's name as the company entered it |
| Precise location (Location) | Yes, **only while sharing is on** | App functionality (the company's live map) | Optional (the driver turns it on) | Foreground service with a visible notification; the server keeps only the latest point (OD-121) |
| Other user-generated content | Yes | App functionality | Optional | Failed-delivery reason and note |
| Photos (Photos and videos) | Yes, **only when the company requires photo proof** | App functionality (proof of delivery) | Required for those deliveries | Taken with the in-app camera; no gallery access. Compressed and stripped of metadata on the phone, sent over HTTPS, and **not stored on the device after upload**. The server keeps it encrypted for 180 days, visible to the company's admins and operations only (OD-235..OD-237) |
| Name of the person who received the parcel (Personal info: name) | Yes, when the company requires proof | App functionality (proof of delivery) | Required for those deliveries | Typed by the driver; not stored on the device |
| Financial info: other (cash collected) | Yes, when COD delivery is on | App functionality | Required for COD parcels | The amount the driver confirms collecting (OD-160) |
| App activity: other actions | Yes | App functionality | Required | Start delivery, delivered, failed: with server time |
| Recipients' names, phones, addresses and tracking numbers | Shown, not collected from the device | — | — | Company data the driver needs for delivery; kept in memory only, never stored on the phone (OD-161) |
| Passwords | Sent at sign-in, never stored | Account management | Required | Tokens are stored in Android Keystore-backed storage |

## 10. Pre-release checklist

1. `config/prod.json` has the production `https://` API origin and `DRIVER_TASKS_SOURCE=api`.
2. Version name raised in `pubspec.yaml`; build number above every uploaded one (§2).
3. CI is green on the release commit, including `Driver app (analyze, test, dev debug APK)`.
4. Built with `--release --flavor prod --obfuscate --split-debug-info`; symbols and `mapping.txt` archived (§6).
5. Signed with the upload key from the protected location; `git status` shows no new file under `android/` or `config/` (§3).
6. The release smoke test in [DRIVER_APP_TEST_PLAN.md](DRIVER_APP_TEST_PLAN.md) passed on a real phone with the release build.
7. [DRIVER_APP_SECURITY.md](DRIVER_APP_SECURITY.md) §6 checklist done (merged manifest, backup, FLAG_SECURE, logs, advisories); D2 pinning reconsidered (OD-164).
8. Data safety answers (§9) and the privacy policy match the build.
9. COD in production stays off unless the owner enabled `DRIVER_COD_DELIVERY_ENABLED` (OD-147) after the Phase 7 cash controls.

## 11. Still missing for a store release

- Real production API URL and domain (and staging), with TLS on the server.
- The upload keystore and its backups (§3), and Play App Signing enrollment.
- A privacy policy URL, and a deletion-request path for Play.
- Store listing text in Arabic and English, screenshots (FLAG_SECURE blocks screenshots in release: take them from a debug build with sample data), feature graphic, content rating questionnaire, target audience.
- iOS: everything (out of scope here).
- The crash-reporting vendor decision and its privacy review (§8, OD-227).
- A store URL for the update gate (DRIVER_BACKLOG 30).
- Owner decisions still open for production: certificate pinning (D2, OD-164), COD in production (OD-147, Phase 7 cash controls).
- **Launch gate (OD-235 decision 2.6):** `DRIVER_COD_DELIVERY_ENABLED` stays false in production until all three hold:
  - photo proof of delivery is live, with `DRIVER_POD_ENABLED` true, a production `POD_ENCRYPTION_KEY` in the secret store, persistent storage for the photos, and the daily `npm run pod:purge`;
  - companies using COD have set the policy to `PHOTO`;
  - the Phase 7 cash controls exist: maker-checker (OD-12, OD-157) and the driver cash balance (OD-05).

  This is a release checklist item, not a code gate.
