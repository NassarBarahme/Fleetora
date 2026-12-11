# Fleetora driver app — security

- **Status:** written 2026-12-10 with `feature/driver-app-security` (OD-162); decisions D1–D4 taken the same day (OD-163, OD-164, `feature/driver-app-a11y-perf`). Release readiness added 2026-12-11 (OD-222..OD-228, `feature/driver-app-release-readiness`). Scope: the Android driver app (`apps/driver_app`) and the shared package it uses for tokens and HTTP (`packages/fleetora_core`). The backend stays authoritative for identity, permissions and company isolation ([DRIVER_API_V1.md](DRIVER_API_V1.md)).
- **Audience:** the driver app owner, release managers and reviewers.

## 1. Threat model

| Threat | What an attacker can try | What protects the driver and the company today | Remaining risk |
| --- | --- | --- | --- |
| Lost or stolen phone | Open the app, read tasks (names, phones, addresses, amounts), act as the driver | Phone screen lock (Android). Access token lives 10 minutes, refresh token 7 days (DRIVER_API_V1 §1). The company can suspend or offboard the driver; the next call ends access (OD-118) and a new sign-in elsewhere replaces the session (OD-119). | No app-level lock: an unlocked phone opens the app signed in (D4, OD-164: deferred to the Phase 7 cash controls). |
| Shared phone (another person signs in) | See the previous driver's data | Sign-out stops sharing, ends the session on the server and deletes the tokens; tasks and parcels live only in memory and are dropped; the next sign-in starts on Tasks (OD-61, OD-161, OD-162). Tested in `test/security/session_wipe_test.dart`. | None known in the app. |
| Backup or device transfer | Copy the app data to another device | `allowBackup="false"` and `dataExtractionRules` exclude every domain from cloud backup and device-to-device transfer. Tested in `test/security/android_manifest_test.dart`. | A rooted phone can still read app storage (next row). |
| Rooted phone or malware with root | Read storage or memory, hook the app | Tokens are encrypted by `flutter_secure_storage` 11.2.0: AES-GCM values whose key is wrapped with RSA-OAEP by a key in the Android Keystore (hardware-backed where the phone has it). Nothing is written to plain files or prefs. | Root can call the Keystore as the app or read memory. No root detection (D3, OD-164: rejected for now). |
| Screenshots and app switcher | Recent-apps thumbnails, screenshots or screen recording show customer data | FLAG_SECURE on the whole app window in release and profile builds (OD-163): the recent-apps thumbnail is blank and screenshots and recordings show nothing. Tested in `test/security/secure_window_test.dart`. | Debug builds are not protected, by design (testing). Accessibility services (TalkBack) still read the screen, as they must. |
| Network attacker (Wi-Fi, proxy) | Read or change traffic, steal tokens | Release builds refuse non-HTTPS API URLs before any request (`appConfigFrom`, OD-162). The release network security config refuses cleartext and trusts only system CAs (no user-installed CAs). Debug alone allows HTTP, and only to 127.0.0.1, 10.0.2.2 and localhost. | A mis-issued or attacker-installed system CA is trusted. No certificate pinning (D2, OD-164: reconsidered before production). |
| Stolen refresh token | Use it from another device | The refresh token is only in secure storage and never logged. Every refresh rotates both tokens; a stolen token stops working after the driver's next refresh, and a new sign-in replaces the session (OD-119). Logout ends both tokens on the server. | Until the driver's next refresh, a stolen token works. Server-side reuse detection is a backend topic, not in this app. |
| Logs (logcat, crash text) | Read tokens or personal data from logs | No `print`, no Dio logger, the server's `message` is never kept. Flutter and uncaught errors go through `reportError`, which redacts tokens, phones, e-mails, coordinates, amounts, query strings and sensitive fields; release writes one redacted line without a stack trace. The error-reporting seam (OD-227) gets a stricter copy that also hides tracking numbers, and sends nothing (no-op reporter, no vendor SDK). A widget that fails to build shows a calm message, never the error text, in profile and release. | Third-party plugins' own native logs are outside the app's control. A future crash vendor needs the owner's choice and a privacy review (OD-227). |
| Exported components | Another app starts a component of the driver app | Only the launcher activity is exported. The androidx profile installer receiver is removed; plugin services and activities are `exported="false"`. | — |
| Configuration mistake | A release built with an HTTP URL or test values | The release guard shows the configuration screen and sends nothing. Release builds require the signing file from outside Git. The mock task source is refused in release. | — |

## 2. What is protected and how

| Item | How | Where |
| --- | --- | --- |
| Tokens at rest | `flutter_secure_storage` (Android Keystore-wrapped AES-GCM), one key per API origin, corrupt entries deleted, never in a dart-define | core `DeviceTokenStore` |
| Tokens and data in transit | HTTPS only in release; system CAs only; cleartext only to the local machine in debug | `res/xml/network_security_config.xml` (main and debug), core `AppConfig`, `appConfigFrom` |
| Logs | Redaction helper and global error handlers; no Dio logging | `lib/core/security/redact.dart`, `lib/main.dart` |
| Backup and transfer | `allowBackup="false"`, `dataExtractionRules` excluding all domains | `AndroidManifest.xml`, `res/xml/data_extraction_rules.xml` |
| Session end | Sign-out, 401 with refresh refused, 403 token mismatch, offboarding: tokens deleted, tasks and parcel data dropped, location sharing and its notification stopped, sign-in shown (offboarded: the OD-118 screen) | core `ApiClient`/`SessionControllerBase`, `SharingController`, autoDispose providers |
| Permissions | Location while in use (fine/coarse), foreground service (location), notifications; no background location. MapLibre adds network state (its connectivity receiver). MapLibre's Wi-Fi state permission is removed (`tools:node="remove"`): no code the app runs uses it (OD-225). Full list with reasons: [DRIVER_APP_RELEASE.md](DRIVER_APP_RELEASE.md) §7. | `AndroidManifest.xml`, tested |
| Foreground service | geolocator's `GeolocatorLocationService`, `foregroundServiceType="location"`, not exported | plugin manifest (merged) |
| Code size and readability | Release builds: R8 code shrinking and resource shrinking (`isMinifyEnabled`, `isShrinkResources`, `proguard-rules.pro`) and Dart `--obfuscate --split-debug-info`; symbols and `mapping.txt` kept outside Git (OD-225) | `android/app/build.gradle.kts`, `android/app/proguard-rules.pro`, tested |
| Error reports | `ErrorReporter` seam, `NoopErrorReporter` by default; reports redacted by `redactForReport` (tokens, phones, tracking numbers…), no stack in release; a failing reporter never breaks error handling (OD-227) | `lib/core/errors/error_reporter.dart`, `lib/core/security/redact.dart`, tested in `test/security/error_reporter_test.dart` |
| Screen content | `FLAG_SECURE` on the app window when `BuildConfig.BUILD_TYPE` is not `debug` (release and profile; Flutter's profile build is debuggable, so `BuildConfig.DEBUG` cannot decide), set before the Flutter view exists (OD-163) | `android/app/src/main/kotlin/com/fleetora/driver/MainActivity.kt`, `android/app/build.gradle.kts` (`buildConfig = true`) |

| Delivery photo (OD-237) | The in-app camera only, never the gallery or the system camera app. The plugin's capture file is deleted right after it is read. The photo is compressed on the phone by `Bitmap.compress` (1280 px, JPEG 80, no EXIF or location) and kept only in memory. It is zero-filled and its decoded preview evicted on retake, back, cancel and after upload, and after more than 60 s in the background. It is never written to shared storage or logged, and FLAG_SECURE covers the camera and preview. It is uploaded once per tap; a manual retry reuses the Idempotency-Key. The server re-encodes and encrypts the photo at rest (OD-236). | `lib/features/proof/`, `MainActivity.kt` (`com.fleetora.driver/photo`), tested in `test/proof/proof_flow_test.dart` |

The checks that keep this true run in CI: `test/security/android_manifest_test.dart`, `redact_test.dart`, `error_reporter_test.dart`, `release_config_test.dart`, `session_wipe_test.dart`, `secure_window_test.dart`, and `test/release/release_readiness_test.dart` (flavors, shrinking, signing example, icon and splash tokens).

## 3. Not protected yet

- A suspended driver keeps the read-only view of tasks (OD-118) and therefore their data in memory; sharing stops. Clearing data on suspension would change OD-118 and was not done.
- No certificate pinning (reconsidered before production), no root detection (rejected for now) and no app lock (deferred to the Phase 7 cash controls): OD-164. Screens are protected from screenshots in release and profile builds only (OD-163).
- No offline cache exists, so nothing needs encryption at rest beyond the tokens; a future cache (backlog 17) must be encrypted and wiped on sign-out.

## 4. Decisions (owner, 2026-12-10)

| ID | Question | Decision |
| --- | --- | --- |
| D1 | Screenshot and app-switcher protection (`FLAG_SECURE`) | **Done (OD-163).** On the whole app window in every non-debug build (release and profile), set in `MainActivity` without a package. Debug builds stay screenshot-friendly for testing. Drivers cannot screenshot a task for support in a release build. |
| D2 | Certificate pinning | **Not now; reconsidered before production (OD-164).** HTTPS with system CAs and no user CAs already blocks the common proxy attacks. Pinning adds an outage risk at every certificate rotation and needs a key-rotation plan with the hosting provider (pin the intermediate or public key, two pins, with a remote kill switch). |
| D3 | Root or jailbreak detection | **Rejected for now (OD-164).** Detection is easily bypassed, needs a new package or native code, and would block drivers on custom ROMs. The backend's authorization and short tokens are the real control. |
| D4 | Biometric or PIN lock when the app returns from the background | **Deferred (OD-164); revisited with the Phase 7 cash controls.** Needs `local_auth` (a new package) and a product rule for drivers without biometrics. |

## 5. Release build notes

- **Signing:** release tasks need `FLEETORA_ANDROID_KEY_PROPERTIES` pointing to a properties file outside Git (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`). The build fails without it. No key or signing file is kept in the repository; `android/key.properties.example` shows the key names with fake values. Creating, backing up and protecting the upload keystore: [DRIVER_APP_RELEASE.md](DRIVER_APP_RELEASE.md) §3.
- **Flavors:** `dev`, `staging` and `prod` (OD-222); the URL comes from `config/<flavor>.json`, which is git-ignored. Every build: [DRIVER_APP_RELEASE.md](DRIVER_APP_RELEASE.md) §4.
- **Obfuscation:** build releases with `flutter build appbundle --release --flavor prod --obfuscate --split-debug-info=<symbols dir> --dart-define-from-file=config/prod.json`. `--split-debug-info` writes one `app.<abi>.symbols` file per ABI.
- **Shrinking:** R8 and resource shrinking run on release only (OD-225). They are not enabled on profile: Flutter copies the profile build type into each plugin library with minify on, and R8 then strips the plugins' classes (the build fails with "Missing class …Plugin").
- **Symbols:** keep the symbols directory and `build/app/outputs/mapping/prodRelease/mapping.txt` (R8) outside the repository, archived per version code with the release record, with access limited to the release managers. They are needed to read obfuscated stack traces: `flutter symbolize -i <trace> -d <symbols file>`. Never upload them with the APK.
- **Release-like check without keys:** `flutter build apk --profile --flavor prod --obfuscate --split-debug-info=<dir> --dart-define=API_BASE_URL=https://api.fleetora.invalid` builds an AOT, obfuscated APK with the release network security config, without R8 (see Shrinking). Verified 2026-12-10 and 2026-12-11.

## 6. Release checklist

1. `API_BASE_URL` is the production `https://` origin; no `DRIVER_TASKS_SOURCE=mock`.
2. `flutter analyze` and `flutter test` pass, including `test/security/`.
3. Built with `--release --obfuscate --split-debug-info`; symbols archived outside Git (§5).
4. Signing file comes from the protected location; nothing new under `android/` holds secrets (`git status` clean).
5. The merged manifest (`build/app/intermediates/merged_manifest/release/.../AndroidManifest.xml`) shows `allowBackup="false"`, `dataExtractionRules`, `networkSecurityConfig`, `usesCleartextTraffic="false"`, one exported activity and no `ACCESS_BACKGROUND_LOCATION`.
6. On a phone: `adb backup` gives no app data, and sign-out leaves nothing behind. In a profile build, logcat shows no tokens or phone numbers. Steps are in [DRIVER_APP_TEST_PLAN.md](DRIVER_APP_TEST_PLAN.md).
7. Direct dependencies are checked for advisories (`https://pub.dev/api/packages/<name>/advisories`) and `flutter pub outdated`; see §7.
8. The decisions in §4 still hold (OD-163, OD-164); D2 (pinning) is reconsidered before the first production release.
9. On a phone with the release APK: the recent-apps thumbnail is blank and a screenshot is refused or black (FLAG_SECURE, OD-163). Steps are in [DRIVER_APP_TEST_PLAN.md](DRIVER_APP_TEST_PLAN.md).

## 7. Dependencies (direct, 2026-12-10)

| Package | Version | License | Publisher | Advisories |
| --- | --- | --- | --- | --- |
| flutter_riverpod | 3.4.3 | MIT | dash-overflow.net | none |
| go_router | 18.1.1 | BSD-3-Clause | flutter.dev | none |
| dio | 5.11.1 | MIT | flutter.cn | GHSA-9324-jv53-9cc8 and its duplicate GHSA-jwpw-q68h-r678 (CRLF injection), fixed in 5.0.0: not affected |
| flutter_secure_storage | 11.2.0 | BSD-3-Clause | steenbakker.dev | none |
| intl | 0.20.3 | BSD-3-Clause | dart.dev | none |
| url_launcher | 6.3.3 | BSD-3-Clause | flutter.dev | none |
| geolocator | 14.2.0 | MIT | baseflow.com | none |
| permission_handler | 13.1.1 | MIT | baseflow.com | none |
| camera (OD-237) | 0.12.2 (pinned) | BSD-3-Clause | flutter.dev | none known; with camera_android_camerax 0.7.6+4, camera_avfoundation 0.11.1 and camera_platform_interface 2.15.1 |
| fleetora_core (path) | 0.9.0 | — (internal) | — | — |
| maplibre (via core) | 0.3.6 | BSD-3-Clause | maplibre.org | none |
| crypto (via core) | 3.0.7 | BSD-3-Clause | dart.dev | none |
| timezone (via core) | 0.11.2 | BSD-2-Clause | tools.dart.dev | none |

`flutter pub outdated`: minor updates are available for flutter_riverpod (3.5.0), go_router (18.2.0) and crypto (3.0.8); no major upgrade was made. `maplibre_android` and `maplibre_ios` 0.3.x are marked discontinued upstream (maplibre 0.4.x restructures them); planned in the backlog.
