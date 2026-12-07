# Driver app — manual test plan

Manual checks of `apps/driver_app` on an Android emulator against the local Docker backend. Automated widget and unit tests (`flutter test` in `packages/fleetora_core` and `apps/driver_app`) remain the primary evidence. These steps cover what only a real device run can show. Add one section per PR, newest last.

## Common setup (every section)

1. **Backend.** From the repository root, start the local stack with `start-fleetora.bat` (docs/README.md, Local dev). Wait until `http://localhost:3000` opens. Do not point the app at Neon.
2. **Seed (first time, or to reset demo data).** Run `docker compose exec -e DEV_SEED_PASSWORD backend npm run dev:seed -- --as <platform super-admin email>`, with `DEV_SEED_PASSWORD` set in the calling shell (6+ characters with an uppercase letter). The seed is local-only and safe to rerun. It activates one demo driver: **محمود دويكات, +970599100201**, whose password is the seed password. Staff sign in at `http://localhost:3000` as `admin@demo.fleetora.test` with the same password.
3. **Android SDK.** Use `%LOCALAPPDATA%\Fleetora\toolchains\android-sdk`, which contains NDK 28.2.13676358.
   - Set `ANDROID_HOME` and `ANDROID_SDK_ROOT` to it, plus `ANDROID_USER_HOME` and `ANDROID_AVD_HOME` as in `apps/merchant_app/README.md`.
   - If `flutter config --list` shows `android-sdk` pointing elsewhere (for example `%LOCALAPPDATA%\Android\Sdk`), the build fails with "did not install NDK 28.2.13676358". Point Flutter at the toolchain SDK first: `flutter config --android-sdk "$env:LOCALAPPDATA\Fleetora\toolchains\android-sdk"`.
4. **Emulator.** Start the API-35 QA emulator and confirm it with `adb devices` (for example `emulator-5554`).
5. **Run the app** (PowerShell, from `apps/driver_app`):

   ```powershell
   $flutter = Join-Path $env:LOCALAPPDATA 'Fleetora\toolchains\flutter-sdk\bin\flutter.bat'
   & $flutter pub get
   & $flutter run -d emulator-5554 --dart-define=API_BASE_URL=http://10.0.2.2:3001 --dart-define=DRIVER_TASKS_SOURCE=mock
   ```

   `10.0.2.2` is the emulator's alias for the host. `GET /driver/tasks` is not built yet (Driver API PR-2), so use `mock` to see task cards. Run once with `DRIVER_TASKS_SOURCE=api` to see the error state.
6. **Record results.** For each step write pass/fail and attach the screenshot (`adb exec-out screencap -p > <file>.png`), stored outside Git or under `.task-work/`.

## Mobile design addendum, OD-125..OD-135 (`feature/mobile-design-addendum`)

Rules: [DESIGN_SYSTEM_MOBILE.md](DESIGN_SYSTEM_MOBILE.md). `fleetora_core` 0.4.0.

### A. Sign-in screen (Arabic default)

1. Launch the app. Expected: the sign-in screen is in Arabic and right-to-left, with a navy app bar showing "Fleetora للسائقين" and a language button reading "English".
2. Labels read "رقم الهاتف" and "كلمة المرور" (not "رقم الجوال"). The phone field types left-to-right. Below the form, "تسجيل الدخول" is the only amber button, with navy text. "أول مرة؟ كيف تفعّل حسابك" is a plain text link.
3. **Font (OD-126).** Open Flutter DevTools from the `flutter run` output, then Widget Inspector, and select the title text.
   - Expected: `fontFamily` is `packages/fleetora_core/NotoSansArabic`.
   - Tap "English", select the title again. Expected: `packages/fleetora_core/Inter`, and the language button now reads "العربية".
4. Tap "Sign in" with empty fields. Expected: "Enter your phone number." and "Enter your password." appear under the fields, and no request reaches the backend (check `docker compose logs backend`).
5. Enter `059 910 0201` and a wrong password, then tap Sign in. Expected: "The phone number or password is incorrect." The server's message never appears.

### B. Shell, tasks and badges (mock source)

1. Sign in as +970599100201 with the seed password. Expected: the Tasks tab opens. The bottom bar is navy with two items, "Tasks" and "Profile". The active item has an amber indicator with a navy outlined icon.
2. Expected: a "Sample data — not real tasks." warning strip, then three cards. Each card shows:
   - the tracking number (3–3–4, left-to-right);
   - a status badge with a small dot: "Assigned to driver" (blue), "Out for delivery" (blue), "Delivery failed" (red);
   - priority badges "Urgent" (red) and "High" (amber-brown) where set;
   - the phone as "059 912 3456" left-to-right;
   - "COD: 12.50 ₪" or "COD: 5.250 JOD";
   - "Scheduled: 07/12/2026, 12:00 PM" on the first card.
3. Switch to Arabic on Profile and return to Tasks. Expected: the same cards read "مسند إلى سائق", "قيد التوصيل", "تعذر التسليم", "عاجلة", "عالية", and "التحصيل: 12.50 ₪". Phones, amounts and dates stay left-to-right.
4. Cards have rounded corners of about 10dp, a thin border and no shadow.
5. **Loading state.** Tap Refresh (outlined refresh icon, tooltip "تحديث" / "Refresh"). Expected: a spinner with the text "جارٍ تحميل مهامك…" / "Loading your tasks…".
   - With TalkBack on, the text is announced.
   - With Settings › Accessibility › Remove animations on, a static hourglass icon replaces the spinner.
6. **Error state.** Rerun with `DRIVER_TASKS_SOURCE=api`. Expected: a red-tinted message "Not found." / "غير موجود." with a secondary "Try again" / "إعادة المحاولة" button, never the empty message.

### C. Text size, focus and touch

1. In Android Settings › Display › Font size, choose the largest size (200% on Android 14+). Return to the app. Expected: sign-in, task cards, badges, Profile and the offboarded screen show no clipped or overflowing text and no yellow-black overflow stripes.
2. **Focus ring (OD-127).** Use the emulator's hardware keyboard and press Tab through the sign-in screen. Expected: every focused button shows a visible 2px blue (#3273B5) border; inputs show the same 2px blue border.
3. Every button and icon button is at least 48dp. In Settings › Developer options, turn on Show layout bounds to compare.

### D. Account states and log out

1. On Profile, expected: name, phone "059 910 0201" left-to-right, status "فعّال" / "Active", the language button, and a flat light-grey (#F5F7FA) "Log out" / "تسجيل الخروج" button with no border and an outlined logout icon.
2. **Suspended.** In the web admin (`/app/drivers`, open the driver), choose إيقاف السائق (Suspend driver) and confirm. Background the app and reopen it. Expected: a warning strip "حسابك موقوف…" / "Your account is suspended…" above the tabs, and Profile shows "موقوف" / "Suspended". Reactivate afterwards.
3. **Offboarded (OD-135 exception).** On a throwaway driver (create and activate one as in the driver activation steps), choose إنهاء عمل السائق (Offboard driver). Reopen the app. Expected: only the closed-account screen, with an outlined block icon, the title "حسابك لم يعد فعّالًا", and a secondary "تسجيل الخروج" button; no bottom bar. Tap it. Expected: back to sign-in with no session-ended notice.
4. **Log out.** From Profile, tap Log out. Expected: back to sign-in with no "Your session ended" notice. Signing in again works.

### E. Not visible in the app yet

- The action bar (OD-132 disabled Confirm delivery with "التحصيل غير متاح في هذه النسخة، تواصل مع العمليات" / "Collection isn't available in this version — contact operations", and OD-133 confirmation dialogs), infinite scroll paging (OD-134), Toast and ConnectionBanner have no screen until Driver API PR-2/PR-3. They are covered by widget tests in `packages/fleetora_core/test/widgets/` only.
- The pin picker icon change (OD-130) is not used by the driver app.
