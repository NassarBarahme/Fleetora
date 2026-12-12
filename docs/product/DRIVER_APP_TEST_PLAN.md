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


## Driver API v1 PR-2 reads (`feature/driver-api-reads`)

Backend only: `GET /driver/tasks` and `GET /driver/parcels/:id` (DRIVER_API_V1 §3.2). Local Docker backend on `http://localhost:3001`, seeded as in Common setup step 2. Run in PowerShell; the password comes from `DEV_SEED_PASSWORD` in your shell and is never echoed.

1. **Prepare data in the web admin** (`admin@demo.fleetora.test`): the seed already gives the activated driver **محمود دويكات** (+970599100201) open parcels (batch B05: one ASSIGNED, one OUT_FOR_DELIVERY; B10: one FAILED_DELIVERY). Optionally assign one more parcel to him from Parcels › إسناد سائق.
2. **Sign in as the seed driver:**

   ```powershell
   $api = 'http://localhost:3001'
   $signin = Invoke-RestMethod -Method Post -Uri "$api/driver/auth/signin" -ContentType 'application/json' `
     -Body (@{ phone = '0599100201'; password = $env:DEV_SEED_PASSWORD } | ConvertTo-Json)
   $headers = @{ Authorization = "Bearer $($signin.data.accessToken)" }
   ```

   Expected: `$signin.success` is `True`; `$signin.data.user.role` is `DRIVER`.
3. **List tasks:**

   ```powershell
   $tasks = Invoke-RestMethod -Uri "$api/driver/tasks" -Headers $headers
   $tasks.data | Select-Object total, page, pageSize
   $tasks.data.items | Select-Object parcelId, status, priority, amountToCollect, currency, trackingNumber
   ```

   Expected: `page` 1, `pageSize` 25, `total` equal to the number of his ASSIGNED / OUT_FOR_DELIVERY / FAILED_DELIVERY parcels (no DELIVERED or other drivers' parcels). Each item has exactly: `parcelId, kind ("DELIVERY"), trackingNumber, status, priority, recipientName, recipientPhone, secondaryPhone, destination, destinationLocality, destinationArea, destinationLandmark, latitude, longitude, amountToCollect, currency, attemptCount, scheduledAt, revision`. `amountToCollect` is a decimal string such as `"85.00"` (`"0.00"` for prepaid). No `deliveryFee`, `serviceFee`, `merchantId` or `companyId`. **Order (OD-136):** all `URGENT` items first, then `HIGH`, then `NORMAL`; inside one priority the oldest parcel first. Seeded parcels are all `NORMAL`, so they come oldest first; give a parcel a higher priority in the web admin to see it move to the top.
4. **Filter and page:**

   ```powershell
   (Invoke-RestMethod -Uri "$api/driver/tasks?status=OUT_FOR_DELIVERY" -Headers $headers).data.items.status
   (Invoke-RestMethod -Uri "$api/driver/tasks?page=1&pageSize=1" -Headers $headers).data | Select-Object total, page, pageSize
   try { Invoke-RestMethod -Uri "$api/driver/tasks?pageSize=101" -Headers $headers } catch { $_.Exception.Response.StatusCode.value__ }
   try { Invoke-RestMethod -Uri "$api/driver/tasks?status=DELIVERED" -Headers $headers } catch { $_.Exception.Response.StatusCode.value__ }
   # Stable pages (OD-136): page by page with pageSize 1 must equal the full list, in order.
   $paged = 1..$tasks.data.total | ForEach-Object { (Invoke-RestMethod -Uri "$api/driver/tasks?page=$_&pageSize=1" -Headers $headers).data.items[0].parcelId }
   Compare-Object $paged $tasks.data.items.parcelId -SyncWindow 0
   ```

   Expected: only `OUT_FOR_DELIVERY`; one item with the full `total`; `400` and `400`; `Compare-Object` prints nothing (same tasks, same order).
5. **Parcel detail:**

   ```powershell
   $id = $tasks.data.items[0].parcelId
   $parcel = (Invoke-RestMethod -Uri "$api/driver/parcels/$id" -Headers $headers).data
   $parcel | Select-Object parcelId, status, merchantName, pieces, weight, description, instructions, customerNotes, amountToCollect
   $parcel.attempts
   ```

   Expected: the Task fields plus `pieces, weight, description, instructions, customerNotes, merchantName, attempts`; each attempt has only `outcome, reason, note, createdAt` (ISO UTC). The FAILED_DELIVERY parcel shows its attempt.
6. **Not mine → 404:** take a parcel id assigned to another driver (web admin, Parcels) and call `Invoke-RestMethod -Uri "$api/driver/parcels/<id>" -Headers $headers`. Expected: 404 with `code` `PARCEL_NOT_FOUND` (read it with `$_.ErrorDetails.Message | ConvertFrom-Json`).
7. **Staff token → 403:** sign in as `admin@demo.fleetora.test` (`POST $api/auth/signin` with `email`/`password`) and call `/driver/tasks` with that token. Expected: 403, `code` `DRIVER_REQUIRED`.
8. **Account states** (web admin, Drivers): suspend the driver → step 3 still returns 200 (OD-118); reactivate. Offboard a throwaway driver (without revoking) and call `/driver/tasks` with its token → 403 `DRIVER_OFFBOARDED`. Revoke access → 401.
9. **Driver app:** run the app with `DRIVER_TASKS_SOURCE=api` (Common setup step 5) and sign in as the seed driver. Expected: the Tasks tab lists the same parcels as step 3 with the right badges and COD amounts, instead of the "Not found." error from the previous section.


## Driver app Tasks tab and Task details (`feature/driver-app-tasks`)

Read-only Tasks tab and Task details on the real API (DESIGN_SYSTEM_MOBILE.md §8, OD-132..OD-136). Common setup applies. Run twice: with `--dart-define=DRIVER_TASKS_SOURCE=api` against the local Docker backend, and with `mock` for paging (the seed driver has too few open parcels to fill two pages).

### A. List (API source, seed driver +970599100201)

1. Sign in. Expected: the Tasks tab shows filter chips "الكل" / "All" (selected), "مسند إلى سائق", "قيد التوصيل", "تعذر التسليم", then "آخر تحديث: …" / "Last updated: …" in Hebron time, then the cards.
2. Compare with the API: run step 3 of the PR-2 section (`$tasks.data.items.parcelId`). Expected: the cards appear in exactly that order (OD-136: URGENT, HIGH, NORMAL, oldest first). Raise one parcel's priority in the web admin, pull down to refresh: it moves to the top and the time updates.
3. Each card: tracking number (LTR), status badge with a dot, a priority badge only for URGENT/HIGH, recipient name, destination, "التحصيل: 85 ₪" / "COD: 85 ₪" only when there is an amount.
4. Tap "قيد التوصيل". Expected: only OUT_FOR_DELIVERY parcels (the backend log shows `status=OUT_FOR_DELIVERY`). Tap "تعذر التسليم" when none exist: "لا توجد مهام بهذه الحالة حاليًا." with "عرض الكل", which returns to All.
5. The app bar Refresh (outlined icon) and pull-to-refresh both reload; pressing both quickly sends one request.
6. Stop the backend container only if you own the stack and can restart it; otherwise switch the emulator to airplane mode. Pull to refresh. Expected: the cards stay and a red toast says "تعذّر الوصول إلى الخادم…" with a close button. Reconnect.

### B. Paging (mock source)

1. Run with `DRIVER_TASKS_SOURCE=mock`. Expected: the "بيانات تجريبية" banner, 25 cards first (URGENT first, then HIGH), and a footer loader at the end that loads 7 more (32 in total) with no duplicates.
2. API footer retry: with the API source and more than 25 open parcels for the driver, switch to airplane mode before reaching the end. Expected: a footer row with the error and "إعادة المحاولة" under the loaded cards, which stay. Reconnect and tap it: the next page appends.

### C. Details

1. Tap a card. Expected: "تفاصيل المهمة" with tracking number, badges, then the sections المستلم, العنوان, التحصيل, الطرد, محاولات التسليم. No start/deliver/fail buttons.
2. Phones show as "059 912 3456", left-to-right also in Arabic. Tap the call icon (tooltip "اتصال على …"). Expected: the emulator dialer opens with the E.164 number.
3. A parcel with a pin shows a small map centered on it (no panning); without a pin: "لم يُحدَّد موقع التسليم على الخريطة.".
4. The FAILED_DELIVERY seed parcel lists its attempt with a red "تعذر التسليم" badge, the reason label and a dd/MM/yyyy h:mm ص/م time.
5. In the web admin, reassign the open parcel to another driver, then pull to refresh the details. Expected: "هذا الطرد غير مُسند إليك." with "إعادة المحاولة", never a server message.

### D. Account states, language and size

1. Suspend the driver in the web admin and reopen the app. Expected: the warning banner, and the list and details still load.
2. Offboard a throwaway driver signed in on the emulator and pull to refresh. Expected: the closed-account screen.
3. Switch to English on Profile: same screens in English, LTR.
4. Android Settings › Display › Font size at maximum (200%), screen width 360dp: the list (header scrolls with the cards), the filter chips and the details have no clipped text; the chips and call buttons stay at least 48dp.


## Driver API v1 PR-3 actions (`feature/driver-api-actions`)

Backend only: `POST /driver/parcels/:id/start-delivery`, `/delivered`, `/failed` (DRIVER_API_V1 §3.3, §4). Rebuild and restart the local Docker backend from this branch first (only if you own the stack). Run in PowerShell; reuse `$api` and `$headers` from step 2 of the PR-2 section (sign in again if the 10-minute access token expired). Errors are read with `$_.ErrorDetails.Message | ConvertFrom-Json`.

1. **Helpers:**

   ```powershell
   function Invoke-DriverAction($id, $action, $body) {
     try {
       (Invoke-RestMethod -Method Post -Uri "$api/driver/parcels/$id/$action" -Headers $headers `
         -ContentType 'application/json' -Body ($body | ConvertTo-Json)).data
     } catch {
       $err = $_.ErrorDetails.Message | ConvertFrom-Json
       [pscustomobject]@{ http = $_.Exception.Response.StatusCode.value__; code = $err.code; message = $err.message }
     }
   }
   function Get-DriverParcel($id) { (Invoke-RestMethod -Uri "$api/driver/parcels/$id" -Headers $headers).data }
   $tasks = (Invoke-RestMethod -Uri "$api/driver/tasks" -Headers $headers).data.items
   $tasks | Select-Object parcelId, status, amountToCollect, revision
   ```

2. **Start delivery (ASSIGNED → OUT_FOR_DELIVERY):**

   ```powershell
   $p = $tasks | Where-Object status -eq 'ASSIGNED' | Select-Object -First 1
   $r = Invoke-DriverAction $p.parcelId 'start-delivery' @{ revision = $p.revision }
   $r | Select-Object parcelId, status, revision
   ```

   Expected: `status` `OUT_FOR_DELIVERY`, `revision` one higher. In the web admin the parcel history shows the status change by the driver (not the admin) and custody "Driver".
3. **Stale revision and repeat:** run the same call again with the old `$p.revision`. Expected: 409 `REVISION_CONFLICT`. Run it with the new `$r.revision`. Expected: 409 `INVALID_TRANSITION` (already out for delivery).
4. **Delivered with an amount to collect (OD-117):**

   ```powershell
   $cod = Get-DriverParcel $p.parcelId
   if ([decimal]$cod.amountToCollect -gt 0) { Invoke-DriverAction $cod.parcelId 'delivered' @{ revision = $cod.revision } }
   ```

   Expected (seed parcels carry COD): 409 `COD_REQUIRED`; `Get-DriverParcel` still shows `OUT_FOR_DELIVERY` with the same revision.
5. **Failed delivery (OD-120):**

   ```powershell
   Invoke-DriverAction $cod.parcelId 'failed' @{ revision = $cod.revision; reason = 'OTHER' }
   Invoke-DriverAction $cod.parcelId 'failed' @{ revision = $cod.revision; reason = 'UNREACHABLE' }
   $f = Invoke-DriverAction $cod.parcelId 'failed' @{ revision = $cod.revision; reason = 'COD_NOT_AVAILABLE'; note = 'Customer will pay next visit' }
   $f | Select-Object status, attemptCount, revision; $f.attempts | Select-Object -Last 1
   ```

   Expected: the first two return 400 (OTHER without a note, unknown reason) and change nothing; the third returns `FAILED_DELIVERY` with one more attempt (`outcome` `FAILED`, `reason` `COD_NOT_AVAILABLE`, the note). The web admin shows no return started and no new merchant-ledger fee.
6. **Restart from FAILED_DELIVERY:** `Invoke-DriverAction $f.parcelId 'start-delivery' @{ revision = $f.revision }`. Expected: `OUT_FOR_DELIVERY` again.
7. **Delivered without an amount:** in the web admin create a prepaid parcel (amount to collect 0, merchant pays the fees), assign it to the seed driver, then:

   ```powershell
   $free = (Invoke-RestMethod -Uri "$api/driver/tasks?status=ASSIGNED" -Headers $headers).data.items |
     Where-Object amountToCollect -eq '0.00' | Select-Object -First 1
   $s = Invoke-DriverAction $free.parcelId 'start-delivery' @{ revision = $free.revision }
   $d = Invoke-DriverAction $free.parcelId 'delivered' @{ revision = $s.revision; note = 'Handed to recipient' }
   $d | Select-Object status, attemptCount; $d.attempts | Select-Object -Last 1
   ```

   Expected: `DELIVERED`, a `DELIVERED` attempt with the note; the parcel leaves `/driver/tasks`; the web admin shows custody "Customer" and the merchant's delivery-fee ledger line (when the merchant pays fees).
8. **Not mine → 404:** `Invoke-DriverAction '<parcel id of another driver>' 'start-delivery' @{ revision = 1 }`. Expected: 404 `PARCEL_NOT_FOUND`.
9. **Staff token → 403:** call any action with an admin token in `$headers`. Expected: 403 `DRIVER_REQUIRED`.
10. **Account states (OD-118):** suspend the driver in the web admin → every action returns 403 `DRIVER_SUSPENDED` while `Get-DriverParcel` still works; reactivate. Offboard a throwaway driver → 403 `DRIVER_OFFBOARDED`. Revoke access → 401.


## Driver API v1 PR-4 location sharing (`feature/driver-api-location`)

Backend only: `POST /driver/location/sharing`, `DELETE /driver/location/sharing/:sessionId`, `POST /driver/location` (DRIVER_API_V1 §3.4, OD-118, OD-121, OD-137). Rebuild and restart the local Docker backend from this branch first (only if you own the stack). Run in PowerShell; reuse `$api` and `$headers` from step 2 of the PR-2 section (sign in again if the 10-minute access token expired). In a browser, sign in to the web app as the driver's Company Admin and open `/app/live-map` (التتبع المباشر) next to the terminal.

1. **Helpers:**

   ```powershell
   function Invoke-DriverLocation($method, $path, $body) {
     try {
       $params = @{ Method = $method; Uri = "$api$path"; Headers = $headers }
       if ($body) { $params.ContentType = 'application/json'; $params.Body = ($body | ConvertTo-Json -Compress) }
       (Invoke-RestMethod @params).data
     } catch {
       $err = $_.ErrorDetails.Message | ConvertFrom-Json
       [pscustomobject]@{ http = $_.Exception.Response.StatusCode.value__; code = $err.code; message = $err.message; retryAfterSeconds = $err.retryAfterSeconds }
     }
   }
   function Send-DriverPoint($sessionId, $sequence, $lat, $lon) {
     Invoke-DriverLocation Post '/driver/location' @{
       sessionId = $sessionId; sequence = $sequence; latitude = $lat; longitude = $lon
       capturedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
       accuracy = 8; speed = 4; heading = 90
     }
   }
   ```

2. **Start sharing:**

   ```powershell
   Invoke-DriverLocation Post '/driver/location/sharing' @{ expectedRevision = 0 }
   $s = Invoke-DriverLocation Post '/driver/location/sharing' @{ consent = $true; expectedRevision = 0 }
   $s
   ```

   Expected: the first call is 400 (no consent). `$s` is `sessionId`, `revision` 1, `sharing` True. If it is 409 `REVISION_CONFLICT` the driver shared before: use the `revision` from your last stop (see BLOCKED item 1 in DECISIONS.md if it is unknown). On `/app/live-map` nothing moves yet: sharing without a point does not make the driver Online.
3. **Send points (Nablus, about 30 m apart, every 5 s):**

   ```powershell
   $lat = 32.2211; $lon = 35.2544
   foreach ($n in 1..6) { Send-DriverPoint $s.sessionId $n ($lat + $n * 0.0003) $lon; Start-Sleep -Seconds 5 }
   ```

   Expected: each call returns `accepted` True. On `/app/live-map`, within a few seconds of the first point and without reloading, the driver's marker appears at the point and moves north with each point; the driver is counted under the **Online** (متصل) filter, and the driver details show "Online now" (متصل الآن), speed 14 km/h, heading 90°, accuracy 8 m. Reloading the page shows the same position (REST snapshot).
4. **Interval and order:**

   ```powershell
   Send-DriverPoint $s.sessionId 7 ($lat + 0.0021) $lon; Send-DriverPoint $s.sessionId 8 ($lat + 0.0022) $lon
   Start-Sleep -Seconds 3; Send-DriverPoint $s.sessionId 7 ($lat + 0.0021) $lon
   Send-DriverPoint $s.sessionId 9 91 $lon
   ```

   Expected: the second point is 429 `RATE_LIMITED` with `retryAfterSeconds` 1 or 2; the replayed sequence 7 is 409 `LOCATION_OUT_OF_ORDER`; latitude 91 is 400. The map keeps the last accepted point.
5. **Goes Offline after 45 s:** send nothing for 50 seconds. Expected: within about 45 s of the last accepted point the driver moves to the **Offline** (غير متصل) filter, the details show "Previous location" (موقع سابق) and the marker stays at the last position, muted. One more point (`Send-DriverPoint $s.sessionId 10 ($lat + 0.0024) $lon`) makes the driver Online again.
6. **Stop sharing:**

   ```powershell
   $stop = Invoke-DriverLocation Delete "/driver/location/sharing/$($s.sessionId)"
   $stop
   Send-DriverPoint $s.sessionId 11 ($lat + 0.0025) $lon
   Invoke-DriverLocation Delete "/driver/location/sharing/$([guid]::NewGuid())"
   ```

   Expected: `$stop` is `revision` (one higher than the last point) and `sharing` False; the map shows the driver Offline at once, last position kept. The point after stop and the random session are 400 `SHARING_NOT_ACTIVE`.
7. **Restart with the revision:** `Invoke-DriverLocation Post '/driver/location/sharing' @{ consent = $true; expectedRevision = 0 }` → 409 `REVISION_CONFLICT`. Then `$s = Invoke-DriverLocation Post '/driver/location/sharing' @{ consent = $true; expectedRevision = $stop.revision }` → a new `sessionId`. Starting again now → 409 `SHARING_ALREADY_ACTIVE`. Stop it with `Invoke-DriverLocation Delete "/driver/location/sharing/$($s.sessionId)"`.
8. **Wrong token kinds:** with an admin token in `$headers`, any of the three calls → 403 `DRIVER_REQUIRED`. With the driver token, `Invoke-RestMethod -Uri "$api/fleet/locations" -Headers $headers` → 403 `DRIVER_ENDPOINT_ONLY`. Signed in to the web app as Operations, Accountant or Warehouse, `/app/live-map` is not available (OD-38).
9. **Account states (OD-118):** suspend the driver in the web admin → start and points return 403 `DRIVER_SUSPENDED`, stop still works (OD-140); reactivate. Offboard a throwaway driver → all three 403 `DRIVER_OFFBOARDED`. Revoke access → 401.
10. **Read the sharing state (OD-138):**

    ```powershell
    Invoke-DriverLocation Get '/driver/location/sharing'
    ```

    Expected: while sharing, `sharing` True with `sessionId`, `revision` and `startedAt`; after a stop, `sharing` False with `revision` only. To simulate a lost app state, clear `$s`, read the state, then stop with the returned `sessionId` (`Invoke-DriverLocation Delete "/driver/location/sharing/$((Invoke-DriverLocation Get '/driver/location/sharing').sessionId)"`) and start again with the returned `revision`. With an admin token → 403 `DRIVER_REQUIRED`; offboarded driver → 403 `DRIVER_OFFBOARDED`.
11. **Suspend / offboard / revoke end sharing (OD-139):** start sharing and send points until the driver is Online on `/app/live-map`, then suspend the driver in the web admin. Expected: without reloading, the driver's marker disappears from the map and the driver no longer counts as Online or Offline (no location); `Invoke-DriverLocation Get '/driver/location/sharing'` shows `sharing` False with a higher `revision`. Reactivate: a point with the old `$s.sessionId` → 400 `SHARING_NOT_ACTIVE`; sharing starts again only with `consent = $true` and the new `revision`. Repeat with Revoke access (sign in again after re-inviting) and with Offboard on a throwaway driver (marker disappears; every location call 403 `DRIVER_OFFBOARDED`).


## Driver app actions and location sharing (`feature/driver-app-actions`)

Android emulator (API 34 recommended, plus one API 33 run for the notification prompt), the app built from this branch against the local backend (`--dart-define=API_BASE_URL=http://10.0.2.2:3001`), and the web admin open on `/app/live-map` as the Company Admin. Set the emulator location in Extended controls › Location (single points, or a route played at 1x). Use a seed driver with tasks in each status.

### Task actions

1. **Start delivery:** open an ASSIGNED task. Expected: one amber "Start delivery" ("بدء التوصيل"), nothing else. Tap it: a dialog with Cancel first. Cancel: nothing changes. Start again and confirm: toast "Delivery started.", the status becomes Out for delivery and the bar shows "Confirm delivery" + "Record failed delivery". Back on Tasks the list shows the new status.
2. **Amount to collect (OD-132):** open an OUT_FOR_DELIVERY task with COD. Expected: "Confirm delivery" disabled with "Collection isn't available in this version — contact operations" under it; tapping does nothing; "Record failed delivery" works.
3. **Record failed delivery:** open the sheet. Expected: the nine §6 reasons, the last "Other (note required)"; with Other the button stays off until a note is typed. Submit: toast "Failed delivery recorded.", status Delivery failed, the attempt with reason and note in Attempts, and "Start delivery" offered again.
4. **Confirm delivery** on a parcel with nothing to collect: confirm in the dialog; status Delivered; no action bar; the task leaves the list.
5. **Revision conflict:** open a task on the phone, change its status in the web admin, then act on the phone. Expected: the dialog closes, a notice "This parcel changed and was reloaded. Check it, then try again. It is now: …", the screen shows the new state; nothing is sent twice (check the backend log: one POST).
6. **No connection:** turn on airplane mode and confirm an action. Expected: "The action was not saved. Check your connection and try again." (or the new status if it did go through), and no automatic retry.
7. **Suspend from admin:** suspend the driver while Task details is open, pull to refresh. Expected: the suspended banner and no action bar. Reactivate.

### Location sharing

8. **Consent and permissions (first time, API 34):** Tasks shows "Location sharing: off". Tap "Share my location". Expected: the consent screen (What is collected, When, Who sees it, How to stop, Permissions). Cancel: no system prompt. Accept: the system location prompt (choose "While using the app"), then on Android 13+ the notification prompt. Expected after allowing: "Location sharing: on" on Tasks and Profile, and a persistent notification "Location sharing is on" that cannot be swiped away.
9. **Refusals:** revoke the location permission in Android settings and start again. Choose "Don't allow": "You didn't allow location access, so sharing didn't start." Refuse twice: "Location access is blocked…" with Open settings, which opens the app's settings page. Turn location off in quick settings: "Location is turned off on this phone…" with Open settings opening the location settings. Refusing notifications still starts sharing, and Profile says the notification will not show.
10. **Cadence and Live Tracking:** with a moving route, Live Tracking shows the driver Online and the marker moving about every 10 s; with a fixed location, about every 30 s, still Online. Backend log: never two points less than 2 s apart.
11. **Background:** press Home. Expected: the notification stays; points keep arriving (Live Tracking stays Online).
12. **Kill and resume:** swipe the app away from Recents (sharing session stays on the server), wait about a minute, reopen. Expected: "Location sharing: on" without a new consent screen, points resume with the same session; no burst of old points (backend log). Live Tracking may show Offline during the gap and Online again within one interval.
13. **Stop:** tap "Stop sharing location" on Tasks (and once from Profile). Expected: "Location sharing: off", the notification disappears, Live Tracking shows the driver Offline at once with the last position kept.
14. **Suspend from admin while sharing:** start sharing, then suspend the driver in the web admin. Expected on `/app/live-map`: the marker disappears immediately. On the phone (on resume or the next point): "Location sharing stopped because your account status changed.", the notification goes, "Share my location" is disabled with the suspended reason. Reactivate: sharing stays off until the driver consents again.
15. **Revoke access while sharing:** start sharing, revoke the driver's access in the web admin. Expected: the marker disappears; on the phone the session ends (sign-in screen) and the notification goes. Re-invite and sign in: sharing is off until consent.
16. **Log out while sharing:** Profile › Log out. Expected: the backend log shows `DELETE /driver/location/sharing/:id` before the logout; the notification goes; Live Tracking shows Offline at once.
17. **Arabic and large text:** switch to العربية and set font size to maximum at 360dp. Expected: the sharing line on Tasks, the Profile card, the consent screen and the action bar fit without clipping, right-to-left.


## Driver quick actions (`feature/driver-task-quick-actions`, OD-151)

Phone or emulator with the app built from this branch against the local backend. Use a seed driver with an OUT_FOR_DELIVERY task that has a pin, one without a pin, and one with no recipient phone.

1. **Call recipient:** open a task with a phone. Expected: "Call recipient" / "الاتصال بالمستلم" under the badges; the phone in the Recipient section reads "059 912 3456" left-to-right in both languages. Tap: the dialer opens with the number filled in and does not call by itself. A task without a phone shows no Call button.
2. **Open in maps, pin:** on the task with a pin tap "Open in maps" / "فتح في الخرائط". Expected: the maps app (or an app chooser) opens at the exact pin. Backend log: no request from the tap.
3. **Open in maps, no pin:** on the task without a pin. Expected: maps searches the text address shown under Address.
4. **No maps app:** on an emulator image without a maps app (or with Maps disabled in Settings › Apps). Expected: "No maps app is available on this phone." / "لا يوجد تطبيق خرائط على هذا الهاتف.", nothing else happens.
5. **Final status:** confirm delivery of a parcel with nothing to collect and stay on its details. Expected: no Call, no Open in maps, no call icon next to the phone.
6. **Suspended:** suspend the driver in the web admin and pull to refresh on details. Expected: no action bar, Call and Open in maps still work (they only open phone apps).
7. **Pull-to-refresh:** on Tasks pull down. Expected: "Last updated" changes; loaded pages and the footer retry behave as before; backend log shows only `GET /driver/tasks?page=1`, never a POST.
8. **Foreground refresh:** press Home, return within a minute. Expected: no reload ("Last updated" unchanged). Change a task in the web admin, wait more than 60 s, return. Expected: one `GET /driver/tasks?page=1` and the change shows; no POST.
9. **Arabic, English and large text:** at font size 130% and at maximum on a 360dp phone, both buttons fit side by side or wrap their labels without clipping; in Arabic Call is on the right.


## Driver task search and open-task summary (`feature/driver-task-search-and-summary`, OD-154)

Phone with the app built from this branch against the local backend; a seed driver with more than 25 open tasks across the three statuses, one with an Arabic recipient name.

1. **Summary:** Tasks shows a card with "Assigned to driver", "Out for delivery" and "Delivery failed" badges and a number each. Expected: the numbers equal the web admin's counts for this driver (not 25 when there are more). Change one task in the web admin and tap Refresh: the number changes.
2. **Search by number:** type the last four digits of a tracking number, then the grouped form ("100 000 0001"), then Arabic-Indic digits. Expected: the same card each time, digits left-to-right.
3. **Search by phone:** type "059 912", then "+97059912…". Expected: that recipient's card.
4. **Search by name:** type an Arabic name without hamza or with taa marbuta written as haa ("احمد", "فاطمه"). Expected: the card with "أحمد" / "فاطمة". Partial words and any word order also match.
5. **Loaded tasks only:** with more than 25 tasks, search for a task that is on page 2 without scrolling first. Expected: "Search covers loaded tasks only." and no request for page 2 (backend log). Clear the search, scroll to load page 2, search again: it is found.
6. **No match:** type "zzz". Expected: "No tasks match your search." with "Clear search"; tapping it brings all cards back and the keyboard does not jump.
7. **Offline:** turn on airplane mode and pull to refresh. Expected: the loaded tasks stay with the error toast; search still works on them; nothing is queued.
8. **Arabic, English and large text:** at 130% and maximum font size on a 360dp phone, the summary wraps without clipping, the search field and its clear button are full size, right-to-left in Arabic.


## Driver delivery with COD (`feature/driver-cod-delivery`, OD-144..OD-147)

Backend only, no app change. Local Docker stack rebuilt from this branch (only if you own it); `docker-compose.yml` sets `DRIVER_COD_DELIVERY_ENABLED=true`. Reuse `$api`, `$headers`, `Invoke-DriverAction` and `Get-DriverParcel` from the PR-3 section (signed in as the seed driver محمود دويكات, +970599100201). Use a seed parcel with COD that is `OUT_FOR_DELIVERY` (start delivery first if needed).

1. **Collect with the flag on:**

   ```powershell
   $cod = Get-DriverParcel '<parcelId>'
   $key = 'qa_' + [guid]::NewGuid().ToString('N')
   $body = @{ revision = $cod.revision; amount = $cod.amountToCollect; currency = $cod.currency; idempotencyKey = $key }
   $r = Invoke-DriverAction $cod.parcelId 'delivered' $body
   $r | Select-Object parcelId, status, amountToCollect, revision
   ```

   Expected: `status` `DELIVERED`. In the web admin: one COD collection for the parcel with method Cash and the driver's name, a goods ledger entry, and the history shows "COD collected" by the driver.
2. **Retry the same request:** run `Invoke-DriverAction $cod.parcelId 'delivered' $body` again. Expected: 200, the same parcel, still one collection (web admin). Change only `note` and send with the same `$key`: 409 `IDEMPOTENCY_KEY_REUSED`. Send with a new key: 409 `REVISION_CONFLICT`.
3. **Wrong amount:** on another COD parcel send `amount = '1.00'` with a new key. Expected: 409 `AMOUNT_MISMATCH` with `details.amountToCollect`; the parcel is still `OUT_FOR_DELIVERY` and has no collection.
4. **Old app body:** send only `@{ revision = $cod2.revision }`. Expected: 409 `COD_REQUIRED`.
5. **Flag off:** set `DRIVER_COD_DELIVERY_ENABLED: "false"` in `docker-compose.yml` locally (do not commit), restart the backend (only if you own the stack), and repeat step 1 on another COD parcel. Expected: 409 `COD_REQUIRED`; nothing changes. Restore the file afterwards.


## Staff COD delivery, backend (`feature/staff-cod-delivery-backend`, OD-155..OD-159)

Local stack rebuilt from this branch (only if you own it); `docker-compose.yml` sets `STAFF_COD_DELIVERY_ENFORCED=true`. Sign in on the web to read nothing; these steps call the API with staff tokens. In PowerShell, sign in as `admin@demo.fleetora.test` and as the demo operations user and keep `$adminHeaders` / `$opsHeaders` (`Invoke-RestMethod -Method Post -Uri "$api/auth/signin" -Body (@{ email = …; password = … } | ConvertTo-Json) -ContentType 'application/json'`, then `@{ Authorization = "Bearer $($r.data.accessToken)" }`). Pick an OUT_FOR_DELIVERY parcel with COD (`$p`) from the web admin or `GET $api/parcels`.

1. **Read model:** `(Invoke-RestMethod -Uri "$api/parcels/$($p.id)" -Headers $opsHeaders).data | Select-Object deliveryRequiresCollection, allowedTransitions`. Expected: `True` and no `DELIVERED`. With `$adminHeaders`: `True` and `DELIVERED` offered.
2. **Operations is refused:** `Invoke-RestMethod -Method Post -Uri "$api/parcels/$($p.id)/attempts" -Headers $opsHeaders -ContentType 'application/json' -Body (@{ revision = $p.revision; outcome = 'DELIVERED' } | ConvertTo-Json)`. Expected: 409 `COD_REQUIRED`; the parcel is unchanged.
3. **Admin delivers with the collection:** same call with `$adminHeaders` and the body `@{ revision = $p.revision; outcome = 'DELIVERED'; amount = '<amount to collect>'; currency = 'ILS'; method = 'BANK_TRANSFER'; idempotencyKey = ('qa_' + [guid]::NewGuid().ToString('N')) }`. Expected: 200, status Delivered; the parcel shows the collection with method Bank transfer recorded by the admin, a goods ledger entry and "COD collected" in history. Repeat the same body: 200 and still one collection. A wrong amount on another parcel: 409 `AMOUNT_MISMATCH` with `details.amountToCollect`.
4. **Nothing to collect:** an OUT_FOR_DELIVERY parcel without COD delivers for the operations user without a collection, as before.
5. **Flag off:** set `STAFF_COD_DELIVERY_ENFORCED: "false"` locally (do not commit), restart the backend (only if you own the stack), repeat step 2. Expected: 200 as today, no collection; collect afterwards with "Record COD collection" (OD-148). Restore the file.

## Driver app COD delivery (`feature/driver-app-cod`, OD-160)

Android phone or emulator, the app built from this branch against the local backend (`--dart-define=API_BASE_URL=http://10.0.2.2:3001`, or `http://127.0.0.1:3001` on a phone with `adb reverse tcp:3001 tcp:3001`; debug HTTP is limited to the local machine since OD-162), signed in as the seed driver, and the web admin open on the parcel. Use OUT_FOR_DELIVERY parcels with an amount to collect (start delivery first if needed).

### Flag on (`DRIVER_COD_DELIVERY_ENABLED: "true"`, the local Docker default)

1. **Dialog:** open a COD parcel. Expected: "Confirm delivery" ("تأكيد التسليم") is enabled, no "Collection isn't available" line. Tap it: Cancel first, and the text starts "Collect 12.50 ₪ in cash" (Arabic "حصّل 12.50 ₪ نقدًا"), the amount exactly as on the card. Cancel: nothing changes.
2. **Deliver:** tap again and confirm. Expected: toast "Delivery confirmed.", status Delivered, the task leaves the list. Web admin: one COD collection, method Cash, the driver's name, the same amount; history "COD collected".
3. **No connection:** on another COD parcel turn on airplane mode and confirm. Expected: the dialog stays open with "We couldn't confirm the delivery was saved. Tap Confirm delivery to try again; it will not be recorded twice." Turn airplane mode off and tap Confirm delivery again. Expected: delivered, and in the web admin exactly one collection (the retry reused the same request key).
4. **Closed after no connection:** repeat step 3 but tap Cancel instead of retrying. Expected: the parcel reloads and the notice says it was not saved (or shows the new status); nothing is sent later, also after closing and reopening the app.
5. **Amount changed:** open a COD parcel on the phone, change its amount to collect from the web admin (or use a parcel whose amount you edited before it was out for delivery), then confirm on the phone. Expected: the dialog closes; the notice "The amount to collect changed, so the parcel was reloaded. … Amount to collect: <new amount>."; the next dialog shows the new amount.
6. **Customer can't pay:** "Record failed delivery", choose "Customer cannot pay the amount" ("المبلغ غير متوفر لدى العميل"). Expected: status Delivery failed with that reason in Attempts; no collection.
7. **Double tap:** tap Confirm delivery twice quickly in the dialog. Expected: one delivery and one collection.
8. **Suspended:** suspend the driver in the web admin, pull to refresh. Expected: no action bar on the COD parcel.
9. **Size and language:** Android font size largest (about 130%), Arabic then English. Expected: the dialog text and buttons fit without overflow, the amount reads left-to-right inside the Arabic sentence.

### Flag off (`DRIVER_COD_DELIVERY_ENABLED: "false"` locally, not committed; restart the backend only if you own the stack)

10. **Not enabled:** confirm delivery on a COD parcel. Expected: the dialog closes; the notice "Cash delivery isn't enabled for your company yet. Contact your company." ("التسليم مع تحصيل المبلغ غير مفعّل لشركتك بعد. تواصل مع شركتك."); "Confirm delivery" is now disabled with that line under it; "Record failed delivery" still works. Web admin: no collection, the parcel stays Out for delivery.
11. **Nothing to collect:** a parcel with nothing to collect still delivers as before (plain confirm dialog). Set the flag back to `"true"` afterwards.

## Driver app on a bad network (`feature/driver-app-resilience`, OD-161)

Android phone with the app built from this branch against the local backend (`API_BASE_URL=http://127.0.0.1:3001` with `adb reverse tcp:3001 tcp:3001`; since OD-162 the debug build allows HTTP only to 127.0.0.1, 10.0.2.2 and localhost), the seed driver signed in, and the web admin open on the same parcels. Airplane mode is toggled from the quick settings. After each step turn airplane mode off again.

1. **Banner:** on Tasks turn airplane mode on and pull to refresh. Expected: after about 2 s a warning strip at the very top, "No connection. Showing what was loaded last; actions need the connection." ("لا يوجد اتصال. تُعرض آخر بيانات تم تحميلها؛ الإجراءات تحتاج إلى اتصال."), with "Try again". It does not blink on and off. Turn airplane mode off and tap "Try again": the strip disappears and the list reloads. TalkBack reads the strip once when it appears.
2. **Start delivery offline:** open an ASSIGNED task, turn airplane mode on, Start delivery and confirm. Expected: after at most about 10 s the dialog closes with "The action was not saved…" (or the new status if it went through); nothing is sent again on its own. Airplane mode off, check in the web admin: one attempt at most.
3. **Confirm delivery offline (no COD):** same as step 2 on an OUT_FOR_DELIVERY parcel without COD.
4. **COD offline:** on a COD parcel confirm with airplane mode on. Expected: the dialog stays open with "We couldn't confirm the delivery was saved…". Airplane mode off, tap Confirm delivery again: delivered once, one collection in the web admin.
5. **Record failed delivery offline:** choose a reason and submit with airplane mode on. Expected: the sheet closes, the notice says it was not saved; the parcel is unchanged in the web admin.
6. **Background during an action:** confirm Start delivery and immediately press Home; wait 30 s; reopen. Expected: the parcel shows the server's status (reloaded), no duplicate in the web admin. Repeat by swiping the app away instead of Home: on reopen nothing is sent again.
7. **Session ended during an action:** in the web admin (or by signing in on a second phone) end the driver's session, then Start delivery on the first phone. Expected: "Your session ended, please sign in again" on the sign-in screen; after signing in as the same driver, the same Task details opens; the action was not sent again. After Profile → Log out and a new sign-in, the app starts on Tasks.
8. **Location sharing offline:** start sharing (Profile or Tasks card), drive or walk, then airplane mode on for 2 minutes. Expected: sharing stays on, the card says "Connection lost. Sharing stays on; your location is sent again when the connection is back." in a calm (blue) box, the notification stays. In the web admin Live Tracking the driver goes stale/offline after about 45 s. Airplane mode off: within about 2 minutes the card message disappears and the admin sees the driver move again; no burst of old points (the route has no history).
9. **Location start/stop offline:** with airplane mode on tap "Share my location" (after consent) and, separately, "Stop sharing location". Expected: one try each with a clear message, no repeated attempts; airplane mode off and try again works.
10. **Size and language:** Android font size about 130%, Arabic then English, with airplane mode on. Expected: the strip, its text and "Try again" fit without overflow, right-to-left in Arabic.

## Driver app security (`feature/driver-app-security`, OD-162)

A phone connected with USB debugging and `adb` on the computer. Debug builds reach the local backend only through `adb reverse tcp:3001 tcp:3001` and `API_BASE_URL=http://127.0.0.1:3001` (a LAN address is refused by design). For the log checks build a release-like APK without signing keys: `flutter build apk --profile --obfuscate --split-debug-info=<folder outside the repo> --dart-define=API_BASE_URL=https://<test https backend>`.

1. **Backup refused:** sign in, open a few tasks, then `adb backup -f driver.ab com.fleetora.driver` (accept on the phone). Expected: the file has no app data (a few dozen bytes); on Android 12+ `adb shell bmgr backupnow com.fleetora.driver` reports the package is not eligible / no data. A device-to-device transfer to a new phone does not bring the sign-in back.
2. **HTTP refused in release-like builds:** build the profile APK with `API_BASE_URL=http://…`. Expected: the app shows "The app is not configured correctly…" and the backend log shows no request from the phone.
3. **Sign-out wipes data:** with location sharing on and a task open, Profile → Log out. Expected: the sharing notification disappears, the sign-in screen shows, the back button does not return to a task, and after signing in as another driver none of the first driver's tasks appear. `adb shell run-as com.fleetora.driver ls shared_prefs` (debug build) shows no readable token value.
4. **Session ended by the server:** sign in on a second phone with the same driver (OD-119). Expected on the first phone at its next action: "Your session ended, please sign in again", sharing stopped, no task data left.
5. **Offboarded:** offboard the driver in the web admin and pull to refresh. Expected: the "account is no longer active" screen with only Log out, sharing stopped.
6. **Logcat:** run `adb logcat -c`, then use the profile APK: sign in, open tasks, call nothing, start and stop sharing, confirm a delivery, turn airplane mode on and off, sign out. Then `adb logcat -d | findstr /I "eyJ Bearer +970 +972 059 056 052 ₪ JOD"` (PowerShell: `adb logcat -d | Select-String -Pattern 'eyJ','Bearer','\+97[02]','05[0-9]{8}','₪','JOD'`). Expected: no token, phone number or amount from the app (plugin lines about permissions are fine).
7. **Exported components:** `adb shell dumpsys package com.fleetora.driver | findstr /I exported` (or inspect the merged manifest). Expected: only `.MainActivity` can be started from outside: `adb shell am start -n com.fleetora.driver/com.baseflow.geolocator.GeolocatorLocationService` fails with a permission/security error.
8. **Permissions:** Settings → Apps → Fleetora Driver → Permissions. Expected: Location offers "Allow only while using the app" (no "Allow all the time"), Notifications, nothing else.

## Driver app accessibility, performance and FLAG_SECURE (`feature/driver-app-a11y-perf`, OD-163..OD-165)

An Android phone with USB debugging, the local backend through `adb reverse tcp:3001 tcp:3001`, and the seed driver with an ASSIGNED parcel, an OUT_FOR_DELIVERY parcel without COD and one with COD. Debug build: `flutter run -d <phone> --dart-define=API_BASE_URL=http://127.0.0.1:3001`. Profile build (release-like, no signing keys): `flutter build apk --profile --obfuscate --split-debug-info=<folder outside the repo> --dart-define=API_BASE_URL=https://<test https backend>`, then `adb install -r build/app/outputs/flutter-apk/app-profile.apk`.

### A. TalkBack in Arabic (debug build)

Settings › System › Languages: العربية; Settings › Accessibility › TalkBack: on. Move with a swipe right (next) and left (previous); double-tap to activate.

1. **Sign-in:** expected order: "Fleetora للسائقين، عنوان" (header), "English" read in English, the title, "رقم الهاتف، مربع تعديل", "كلمة المرور", "إظهار كلمة المرور، زر", "تسجيل الدخول، زر", the activation link. Double-tap Sign in with empty fields: each error is read once.
2. **Tasks:** "مهامي، عنوان", "تحديث، زر", the sharing state, "مشاركة موقعي، زر", the summary as one stop ("المهام المفتوحة، مسند إلى سائق: 1 …"), "تصفية المهام حسب الحالة", each filter chip with its selected state, "البحث في المهام". Each card is one stop read as a button: recipient, address, "الحالة: قيد التوصيل", "الأولوية: عاجلة" when set, "التحصيل: 117 شيكل" (never "₪" or "JOD" letters), then "رقم التتبع 1 0 0 0 0 0 0 0 0 7" digit by digit. Nothing is read twice in a row.
3. **Offline banner:** airplane mode on, pull to refresh. Expected: the strip is read once by itself, without moving focus ("لا يوجد اتصال…"), then "إعادة المحاولة، زر". Airplane mode off.
4. **Task details:** "رجوع" (Android reads the back button's name twice by design), "تفاصيل المهمة، عنوان", the tracking number digit by digit, "نسخ رقم التتبع، زر", "الحالة: …", Call recipient and Open in maps; then "المستلم، عنوان" before "اسم المستلم، …", "هاتف المستلم، 059 912 3456", "اتصال على …، زر"; the address, COD ("117 شيكل"), parcel and attempts sections the same way, each header first.
5. **Start delivery (ASSIGNED):** double-tap Start delivery. Expected: the dialog is announced ("تنبيه" and the title), focus on "إلغاء". Confirm. Expected: the dialog closes and the toast "بدأ التوصيل." is read once; its "إغلاق" button is reachable.
6. **Confirm delivery without COD:** the same as step 5 with "تأكيد التسليم"; the result toast is read once.
7. **COD dialog:** on the COD parcel double-tap "تأكيد التسليم". Expected: the text "حصّل … نقدًا…" is readable. The amount is read with the currency's name ("117 شيكل", "5.250 دينار أردني"), not "₪" or "JOD" (OD-228, DRIVER_BACKLOG 21 closed). Turn on airplane mode and confirm: the error "We couldn't confirm the delivery was saved…" is read once without moving focus. Airplane mode off, Cancel.
8. **Record failed delivery:** the sheet's title is a header, each reason is a radio button with its state, the note field has its label, Cancel and Record are buttons. Submit a reason: the toast is read once.
9. **Profile:** name, phone, status, then "مشاركة الموقع: متوقفة" before "لا يُرسَل موقعك.", the share button, "English" in an English voice, Log out.
10. Repeat steps 2 and 4 in English: the same order, "Status: Out for delivery", "117 shekels", "Tracking number 1 0 0 …".

### B. Text size 200%

Settings › Display › Font size and display size: font size to the maximum (200% on Android 14+), display size default, a phone about 360dp wide. In Arabic, then English:

1. Tasks (summary, chips, search, cards), Task details scrolled to the end (every section and the action bar), the Start/Confirm dialog, the COD dialog, the failed-delivery sheet (scrolled to its buttons) and the Profile location card. Expected: no cut or overlapping text, no yellow-black overflow stripes, every button reachable by scrolling.

### C. Reduced motion

Settings › Accessibility › Remove animations: on. Pull to refresh on Tasks with a slow network (or airplane mode until the first page loads). Expected: a static icon with the loading text, no spinner. Turn it off afterwards.

### D. FLAG_SECURE (OD-163)

1. **Profile build:** open Tasks with cards, press the recent-apps button. Expected: the app's thumbnail is black or blank. Press power + volume down on Task details. Expected: "Couldn't save screenshot" or a black image. `adb exec-out screencap -p > shot.png` gives a black image; a screen recording shows black for the app.
2. **Debug build:** the same steps. Expected: the thumbnail shows the screen and screenshots work.

### E. Requests on resume (OD-165)

With `docker compose logs -f backend` open: on Tasks, pull down the notification shade and close it; open and close a system dialog (for example the location permission prompt). Expected: no request. Press Home and come back: one `GET /driver/auth/me` and one `GET /driver/location/sharing` (plus the parcel when Task details is open), and the task list only when it is older than 60 s (OD-151).

## Driver app redesign (`feature/driver-app-ui-redesign`, OD-166)

Phone with the app built from this branch (`flutter run -d <phone> --dart-define=API_BASE_URL=http://127.0.0.1:3001` with `adb reverse tcp:3001 tcp:3001`), the seed driver with ASSIGNED, OUT_FOR_DELIVERY (one with COD) and FAILED_DELIVERY parcels, one with a landmark and one without a recipient phone. Check each screen in Arabic, then English, at font size 100%, about 130% and the largest (200% on Android 14+).

### A. Tasks

1. Expected from the top: navy app bar "مهامي" with Search and Refresh at the end; a thin strip "مشاركة الموقع متوقفة" with "تشغيل" (or a green strip "مشاركة الموقع مفعّلة" with a filled dot and "إيقاف"); one row of tabs "الكل 3", "مسند 1", "قيد التوصيل 1", "تعذّر 1"; "آخر تحديث: …"; then the cards. No summary card, no chips, no search field.
2. The tab numbers equal the web admin's counts for this driver (also above 25). Tap "قيد التوصيل": only those cards, the tab is a navy pill, "النتائج: N" at the end of the meta line. Tap "الكل" again.
3. Search: tap the search icon. Expected: a one-line field with the keyboard open. Type part of a name: the cards filter. Close search: a chip "بحث: …" stays; its × clears it.
4. Each card: status badge with icon, priority badge only for urgent/high, the tracking number at the end (a long FL- number shortened in the middle), the name on one line, the address with the landmark (at most two lines), the schedule when set, then under a line "التحصيل 480 ₪" or "بدون تحصيل" with the call and route icons. A parcel without a phone has no call icon. Tap the call icon: the dialer opens; tap the route icon: maps open; tap anywhere else on the card: the details open.
5. Pull to refresh: three grey placeholder cards appear briefly (no spinner), then the list. With airplane mode on: the offline banner and the toast as before; the strip turns blue "Connection lost…" while sharing.
6. At 200%: nothing is cut; the tracking number moves to its own line; the call and route icons move under the COD pill; the bottom bar labels sit under their icons.

### B. Task details

1. Open an OUT_FOR_DELIVERY parcel with COD. Expected: "تفاصيل الطرد" with the tracking number and a copy icon under it; the status and priority badges and "آخر تحديث: …"; cards المستلم (name, phone with a call icon), العنوان (address lines, the landmark on a light blue band with a flag, the map, "فتح في الخرائط"), التحصيل (the amount and "طريقة التحصيل: نقداً"), ملاحظات (only when the parcel has instructions or notes), الطرد, محاولات التسليم.
2. The bottom bar stays while scrolling: a full-width amber "تأكيد التسليم" and a text action "تسجيل تعذر التسليم". The COD dialog, failed sheet and errors behave exactly as before (sections OD-160, OD-161).
3. TalkBack: the tracking number is read digit by digit; each section label is a header; the copy icon is "نسخ رقم التتبع".

### C. Profile

1. Expected: a card with a navy circle "م د", the name, "059 910 0201" and a green "فعّال" badge; "الموقع" with a card "مشاركة الموقع" + badge, one line, and a full-width button (navy "تشغيل المشاركة" or outlined "إيقاف المشاركة"); "التطبيق" with "اللغة — العربية ›" and "إصدار التطبيق 0.1.0 (1)"; then a red-outlined "تسجيل الخروج" at the end, no large empty area in the middle.
2. Start and stop sharing here: the Tasks strip shows the same state at once.
3. Tap "اللغة": the app switches to English (the row reads "Language — English").
4. Long-press the version: it can be selected and copied.
5. Tap "تسجيل الخروج": a dialog with Cancel first. Cancel: nothing happens. Confirm: sharing stops, then the sign-in screen.
6. Suspend the driver in the web admin and reopen Profile: the badge reads "موقوف" with a pause icon; "تشغيل المشاركة" is disabled with the reason under it.

## Live map stream (`fix/live-map-stream`, OD-167)

Local stack recreated with this branch so the web container gets `FLEETORA_REALTIME_URL` (`.\start-fleetora.bat rebuild`, by the owner), the web app at `http://127.0.0.1:3000` (the backend accepts the socket only from `FRONTEND_URL`, `http://127.0.0.1:3000` by default; `localhost:3000` is a different origin), signed in as the Company Admin on `/app/live-map`, and a driver sharing from the phone.

1. Expected within a few seconds: the chip is green "مباشر" with "آخر تحديث: hh:mm:ss"; the sharing driver is under "متصل" with a normal marker that moves as points arrive, without reloading.
2. In the browser developer tools (Network › WS) the `socket.io` connection to `127.0.0.1:3001` is open.
3. Block the stream only (developer tools › Network › block request URL `*socket.io*`, or stop nothing on the server): the chip turns amber "جارٍ إعادة الاتصال…", then neutral "تحديث كل 15 ثانية"; "آخر تحديث" keeps changing every 15 s and the marker still moves. It never turns red while the time keeps updating. Unblock: green again within 30 s.
4. Switch to another tab for a minute and back: one snapshot request right away (Network), no burst; while the tab was hidden there were no requests.
5. Turn the network off in developer tools for a minute: after about 35 s the chip turns red "الاتصال منقطع" with "إعادة الاتصال"; back online: it recovers by itself.
6. Stop sharing on the phone for more than 45 s: the driver moves to "غير متصل" with "آخر موقع قبل …" and a grey marker; hovering it shows the same text. A driver who never shared shows "لا يوجد موقع" and no marker.
7. A driver sharing from headquarters (or a few hundred metres away): the driver's marker is visible under the headquarters badge at the default zoom.
8. Pan and zoom the map and select a driver, then wait for two updates: the map stays where it was and the selection stays.

## Driver app v1.1: History, search, update gate and COD flag (`feature/driver-app-v1-1`, OD-174..OD-177; backend `feature/driver-api-v1-1`, OD-169..OD-173)

Prerequisites: the backend of `feature/driver-api-v1-1` (merged first) with its migration applied, a debug build on the phone (`adb reverse tcp:3001 tcp:3001`), a driver with a few parcels. Only the owner starts or restarts the backend.

### A. API checks (Swagger or curl with the driver's access token)

1. `GET /driver/tasks/history` → `from`/`to` are the last 30 Asia/Hebron days, items have no phone, street, landmark or coordinates; deliver one parcel and fail another in the app, then call again: both appear, newest first.
2. `?from=2026-09-01&to=2026-12-11` → 400 `HISTORY_RANGE_TOO_LARGE`; `?from=2026-12-11&to=2026-12-10` → 400 `INVALID_DATE_RANGE`.
3. `GET /driver/tasks?q=` with the last 4 digits of a recipient's phone, part of a tracking number with spaces, and a name typed with أ/ا or ة/ه variants → the parcel; `q=a` → 400.
4. `GET /driver/summary/day` → today's counts and money strings; compare with the History tab.
5. `GET /driver/app-config` → `Cache-Control: private, max-age=300`, versions null and `flags.codDeliveryEnabled` true on the local stack (compose sets the COD flag true).

### B. History tab

1. The bottom bar has المهام, السجل, الملف الشخصي; the Arabic labels are whole (Profile's label sits under its icon). Open السجل: the summary card shows today's delivered, failed, collected and still to collect.
2. Switch اليوم / 7 أيام / 30 يوم and الكل / تم التسليم / تعذّر: the counts inside the pills change with the server totals; day headers read "اليوم · dd/MM", "أمس · dd/MM", then dates.
3. Open an entry: "تفاصيل الطرد" with the tracking number, the outcome and finish time, locality and area only, no phone or call button, no street, no map and no action buttons; Back returns to the same scroll position.
4. Scroll Tasks, switch to History and back: each tab keeps its filter and scroll position.
5. Turn on airplane mode and pull to refresh on History: the connection banner and the error with Try again; nothing old is shown after an app restart offline.

### C. Search on Tasks

1. Open Search: the placeholder mentions the last phone digits. Type one letter: "اكتب حرفين على الأقل للبحث."; type a name: skeleton cards, then results; the tab counts change with the search.
2. Type quickly and then pause: only one search runs; clear with × or the chip: the full list returns.

### D. Update gate (the env var needs a backend restart by the owner)

1. Set `DRIVER_APP_MIN_VERSION_ANDROID=9.0.0` in the backend environment (e.g. in `.env`, read by `docker-compose.yml` as `${DRIVER_APP_MIN_VERSION_ANDROID:-}`) and restart the backend. Open the app (or bring it back after 5 minutes in the background): "يلزم تحديث التطبيق" with installed 0.1.0 and required 9.0.0; Back does nothing.
2. Set an invalid value (`9.0`) and restart: the backend refuses to start and names the variable (expected). Set it back to empty and restart: after the next resume the gate is gone.
3. Stop the backend while the app is open and bring the app back from the background: the gate never appears because of a failed read.

### E. COD flag off

1. Set `DRIVER_COD_DELIVERY_ENABLED=false` for the local backend (not committed) and restart; sign in again (or wait 5 minutes and resume).
2. Open an OUT_FOR_DELIVERY parcel with an amount to collect: the COD section shows "تحصيل المبلغ غير مفعّل حالياً. تواصل مع الشركة.", Confirm delivery is disabled with the same reason, Record failed delivery works. Set the flag back to true and restart: unchanged behavior after the next config read.

## Driver app release readiness (`feature/driver-app-release-readiness`, OD-222..OD-228)

Builds and commands: [DRIVER_APP_RELEASE.md](DRIVER_APP_RELEASE.md). Run A and B on every flavor build you hand out; run C on the store candidate before upload.

### A. Flavors and icon (any debug build)

1. Install the dev, staging and prod debug APKs on one phone: three apps side by side, labeled "فليتورا سائق (تطوير)", "فليتورا سائق (تجريبي)" and "فليتورا سائق" with the phone in Arabic, and "Fleetora Driver (Dev)", "(Staging)", "Fleetora Driver" in English.
2. Each shows the navy icon with the amber pin, whole under the phone's icon shape. On Android 13+ with themed icons on, the pin follows the wallpaper colors.
3. Cold start: Android 12+ shows the navy splash with the pin; older phones show the navy launch screen with the pin; then the app appears without a white or black flash.
4. Profile: the version row shows the version and the build number given to the build (for example "0.1.0 (7)").

### B. Configuration screen

1. Build staging (profile or release) without `config/staging.json` filled in (empty `API_BASE_URL`): the app opens on "التطبيق غير مُعدّ بعد" with the explanation, no crash, no network request; the language button switches to "The app is not set up yet". No developer hint in a release build.

### C. Release smoke test (prod release build, real phone, real backend)

1. Sign in with a driver of a test company; Tasks loads.
2. Open a task: details, the map preview and the tracking number show. Tap the phone number: the dialer opens with it. Tap "Open in maps": the maps app opens on the address.
3. Start delivery on an ASSIGNED parcel; record a failed delivery with a note on another; confirm delivery on one without COD.
4. Turn on location sharing: allow location while in use and notifications; the "sharing location" notification shows; turn the screen off for 2 minutes: the company's live map keeps updating; turn sharing off: the notification goes away.
5. History and the day summary show today's outcomes; search finds a task by its last phone digits.
6. Recent apps: the thumbnail is blank; a screenshot is refused or black (FLAG_SECURE).
7. Sign out: the sign-in screen shows; reopening the app does not show the previous driver's data.
8. `adb logcat` while doing 1–7 shows no token, phone number or tracking number from the app.

## Custody confirmation (`feature/custody-backend`, OD-229..OD-232; `feature/driver-app-custody`, OD-233)

API: [DRIVER_API_V1.md](DRIVER_API_V1.md) §10. The company switch is off by default. While it is off, start-delivery works exactly as before.

### A0. Turn the company switch on from the admin web (OD-234)

1. Sign in to the web as the company admin and open Settings → "العهدة" / "Custody".
2. Tick "اشتراط تأكيد السائق للاستلام قبل بدء التوصيل". The dialog says "لن يتمكن السائقون من بدء التوصيل قبل تأكيد استلام الطرد"; choose "تفعيل". A success message shows and the state reads "مفعّل".
3. Untick it to turn it off; this needs no confirmation.
4. Changing it from another session first gives a calm "changed in another session" message and the latest value.

### A. Turn the company switch on through the API (alternative)

1. Sign in as the company admin: `POST http://127.0.0.1:3001/auth/signin` with the admin's e-mail and password. Keep the `accessToken` in a shell variable; never paste it into files, chats or tickets.
2. `GET /company/profile` with `Authorization: Bearer <token>`. Note `company.id`, `company.revision` and `company.requireCustodyBeforeStart` (false).
3. `PATCH /company/settings/custody` with the same header, `x-fleetora-company-context: <company.id>` and the body `{ "revision": <revision>, "requireCustodyBeforeStart": true }`. The answer shows `requireCustodyBeforeStart: true`. An OPERATIONS or WAREHOUSE token gets 403.
4. To turn it off, send the same request with `false` and the new revision.
5. The phone reads the flag through `GET /driver/app-config`, which can be cached for up to 5 minutes. To see it at once, sign out and sign in again.

### B. API checks (driver token)

1. `GET /driver/custody/pending` lists the driver's ASSIGNED and FAILED_DELIVERY parcels not yet in the driver's custody. Items have no phone, street, coordinates or money.
2. `POST /driver/custody/confirm` `{ "trackingNumber": "544 860 4107" }`, using a number from the list:
   - 200 `CONFIRMED`; the same call again gives 200 `ALREADY_CONFIRMED`.
   - Another driver's number gives 404 `NOT_FOUND_OR_NOT_YOURS`, the same body as an unknown number.
   - A wrong last digit gives 400 `INVALID_NUMBER`.
3. `POST /driver/custody/confirm-batch` with 26 items gives 400. With a mix of numbers it gives one result per item, in order.
4. In the admin web, the parcel's history shows "Physical receipt confirmed by <driver>".
5. Admin override: `POST /parcels/<id>/custody-override` `{ "revision", "reason": "Driver phone broken" }` with the admin token and the company header. The history shows "Custody recorded as Driver custody" with the note. An OPERATIONS token gets 403.

### C. Phone: Receive parcels

1. Assign three parcels to the driver in the web. Pull to refresh on Tasks: under the location strip, "3 طرود بانتظار استلامك" appears with a chevron. With none waiting, or with the network off, it is not there and no error shows.
2. Tap the strip to open "استلام الطرود".
   - Type 544860: the line under the field shows "6 من 10 أرقام".
   - Change the last digit of a real number: "رقم التتبع غير صحيح، تحقّق من الأرقام." shows, and "إضافة" is disabled.
   - Paste "544-860-4107": the field shows 544 860 4107.
   - Use the keyboard button to switch to letters and type a legacy FL- number: it is accepted.
3. Add a listed number: its card is ticked. Add it again: "هذا الرقم في القائمة بالفعل." shows. Select all: "المحدد: 3 من 3" and "تأكيد استلام (3)".
4. Confirm, then confirm again in the dialog. Each card shows its result with an icon and text, and the summary line gives the counts. Back on Tasks, the strip and the counts follow.
5. With airplane mode on, Confirm shows "لم يُحفظ شيء…" and the parcels stay selected. Turn the network back on and confirm again.
6. Repeat 1–4 in English, at 200% text and with TalkBack. Each card is one stop that is read with its checked state, and results are read as "النتيجة: …".

### E. Admin web: staff moves, badge and override (OD-234)

1. Switch on. In the web, as OPERATIONS, assign a parcel to the driver, or record its custody as Driver ("Record custody / location"). The note "الطرد بانتظار تأكيد السائق" shows, and the header badge reads "بانتظار تأكيد السائق" with a clock icon. On the phone, the parcel is in the receive list, and Start delivery is refused until it is confirmed.
2. As COMPANY_ADMIN, the same parcel shows "تأكيد العهدة (تجاوز)". The dialog keeps "تأكيد العهدة" disabled until a reason is typed, and the counter shows "N من 500". Submit: "تم تأكيد العهدة بتجاوز." shows, the badge becomes "تجاوز من المدير", the "Where it is now" panel shows the reason and your name, and the timeline shows "تأكيد العهدة بتجاوز من …" with "السبب: …".
3. As OPERATIONS or WAREHOUSE, the override action is not shown; calling the endpoint directly gives 403.
4. Driver confirmation: on another held parcel, confirm on the phone. The badge reads "أكّد السائق الاستلام", and the timeline shows "أكّد السائق استلام الطرد من التطبيق: …".
5. Switch off: a staff move to the driver shows no note and no badge, the driver can start delivery as before, and no override action appears.

### D. Phone: start-delivery with the switch

1. Switch off (A.4): Start delivery on an unconfirmed ASSIGNED parcel works as before.
2. Switch on (A.3), then sign out and in: an unconfirmed parcel's details show the notice "يجب تأكيد استلام الطرد أولاً" with "استلام الطرد", and Start delivery is disabled with the same sentence. "استلام الطرد" opens Receive parcels with the number in the field. After confirming, Start delivery works.
3. Switch on, with the phone still holding the old flag (before the 5-minute cache ends): Start delivery is answered by the server with the dialog "يجب تأكيد استلام الطرد أولاً". "استلام الطرد" opens the screen with the number prefilled.
4. A suspended driver has no strip and no actions; the server refuses a confirmation with 403.

## Proof of delivery (`feature/pod-backend`, OD-235/OD-236; `feature/driver-app-pod`, OD-237)

### A. Turn it on locally (owner)

1. In the repository root `.env`, set `POD_ENCRYPTION_KEY` to 32 random bytes, for example the output of `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Never commit it. The local compose already sets `DRIVER_POD_ENABLED=true`, and photos go to the `pod-proofs` volume. Restart the stack yourself. Without the key the backend logs one warning, and proof stays off.
2. As the company admin, `GET /company/profile` to read `company.id` and `company.revision`. Then send `PATCH /company/settings/proof` `{ "revision": <revision>, "proofOfDeliveryPolicy": "PHOTO" }` (or `"RECIPIENT_NAME"`) with the header `x-fleetora-company-context: <company.id>`.
3. On the phone, sign out and in again (app-config is cached for up to 5 minutes).

### B. API checks

1. `GET /driver/tasks` shows `proofRequirement: "PHOTO"` on the driver's tasks. With the policy `NONE` the field is absent.
2. Upload a JPEG: `POST /driver/parcels/<id>/proof` with the multipart field `photo` and the header `Idempotency-Key: <32 random characters>` returns 201 `{ proofId }`. Sending it again gives the same id. A PNG gives 415 `PROOF_TYPE`, and a 2 MB file gives 413 `PROOF_TOO_LARGE`.
3. `POST /driver/parcels/<id>/delivered` without a name gives 409 `PROOF_REQUIRED`; with another parcel's proofId it gives 409 `PROOF_INVALID`. With both it gives 200.
4. As COMPANY_ADMIN or OPERATIONS, `GET /parcels/<id>` shows `proof`, and `GET /parcels/<id>/proof/photo` shows the photo. ACCOUNTANT and WAREHOUSE get 403.
5. Retention: `npm run pod:purge` in `backend` (or inside the backend container) prints the counts. Running it twice purges nothing the second time.

### C. Phone: the proof flow

1. RECIPIENT_NAME, no COD: tap "تأكيد التسليم". "إثبات التسليم" asks for "اسم المستلم"; one letter shows "الاسم قصير جداً…". Type a name and confirm: the parcel is delivered, and the details show "تم توثيق التسليم" with the name and the time.
2. PHOTO, no COD: "التقاط صورة" opens the explanation the first time, then the system prompt; allow it. Take a photo, then "إعادة التقاط", take another, and "استخدام الصورة". "تأكيد التسليم" shows "جارٍ رفع الصورة…", then the delivery is saved.
3. PHOTO with COD: the proof screen says "متابعة"; then the COD dialog "حصّل … نقدًا" appears; confirm. The admin web parcel shows the collection, and the API shows the proof.
4. Airplane mode at confirm: "تعذّر رفع الصورة…" appears, the photo stays, and nothing is delivered. Network back: "إعادة المحاولة" uploads once and delivers.
5. Deny the camera: "لم يُسمح باستخدام الكاميرا" with "فتح الإعدادات". Deny with "don't ask again": the blocked state.
6. Take a photo, leave the app for more than a minute and come back: the photo is removed with a notice. Check the gallery and the Files app: no delivery photo is there.
7. Repeat in English, at 200% text and with TalkBack. On a release or profile build, screenshots of the camera are blocked (FLAG_SECURE).

## Calm redesign and search (`feature/driver-app-redesign-v2`, OD-244)

Install the dev debug APK on the phone (Arabic first, then English in حسابي → اللغة). Use a driver with at least one task out for delivery, a few assigned tasks, one COD parcel and parcels waiting for receipt.

### A. Home (الرئيسية)

1. The app opens on Home. One navy header: initials, "صباح الخير، <الاسم الأول>" before 12:00 (Hebron) and "مساء الخير" after, the location pill at the end ("مباشر" with a green dot when sharing, "متوقف" with a grey dot when off, a small cloud icon when points cannot reach the server).
2. Row 2: "اليوم" with "N من M تم", the amber bar, and "محصّل … · متبقٍ …" only when there is COD.
3. The white current-task card overlaps the header: the task out for delivery (else the first assigned one, labeled "الطرد التالي"), name, address, the COD amount, Call, WhatsApp and Open in maps, then "تأكيد التسليم" (or "بدء التوصيل") and "تسجيل تعذر التسليم". Each runs the same dialogs as Task details (COD dialog, proof screen, custody dialog).
4. Tap the pill: the sheet explains sharing and who sees it; start asks for consent first; stop works.
5. "التالية" shows up to 4 rows; "عرض الكل" opens المهام. The "استلام الطرود" tile shows the waiting count and opens Receive parcels; it is absent when nothing waits.
6. A driver with no task sees one icon, "ما في طرود مسندة إلك حالياً", a hint and Refresh.

### B. Bottom bar and back

1. Four items: الرئيسية, المهام, السجل, حسابي. The selected one has a filled icon, a navy label and a thin amber bar on its top edge.
2. Scroll a tab, switch away and back: the position and filter are kept.
3. On another tab, Android back goes to Home; on Home, back leaves the app.

### C. Search with the keyboard open (the reported bug)

1. المهام → the search icon opens a full screen with one field, focused, keyboard up.
2. Type two letters of a recipient's name: rows appear above the keyboard while it stays open (one letter shows the "two characters" hint).
3. The keyboard's search key hides the keyboard and keeps the results; dragging the list also hides it.
4. Open a result, press back: the same text and results are still there.
5. A text with no match shows "لا نتائج لـ «…»".

### D. Details

1. Header block: status as a dot and text, the priority chip only for عاجلة/عالية, the full tracking number (long press selects it, the copy button copies it), the name in large type.
2. المستلم: Call and WhatsApp per phone (WhatsApp only for 059/056 and other 05x mobiles). العنوان: "فتح في الخرائط" and "فتح في Waze". التحصيل, ملاحظات, التوثيق when present, and the action bar as before.

### E. History, Receive, Account, offline

1. السجل: the period chip at the end of the title row opens a sheet (اليوم, 7 أيام, 30 يوم); one status control (الكل, تم التسليم, تعذّر) with the server totals; three figures at the top; rows grouped under اليوم, أمس and dates; the search icon opens the full-screen search.
2. Receive parcels: the same flow, rows in one white surface.
3. حسابي: initials, name, phone, status in words, the location control, language, version and log out.
4. Turn on airplane mode: a slim message appears under the header after about 2 s; pull to refresh retries; it disappears when the connection is back.
5. System font size at maximum: nothing is cut on Home, المهام, the search, details, السجل and حسابي.
