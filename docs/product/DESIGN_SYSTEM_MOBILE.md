# Fleetora mobile design addendum — UI-00 for Flutter

- **Status:** owner-approved 2026-12-07 (OD-125..OD-135). The driver app layout was rewritten on 2026-12-12 by OD-244 (§13): it supersedes the OD-166 layout rules; tokens, type roles and the two weights are unchanged.
- **Scope:** every Flutter app that uses `packages/fleetora_core`: the driver app today, and the merchant app when it adopts the package. Web UI is governed by [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) alone.
- **Single source of values (OD-125):** every color, size, radius, weight and spacing value comes from [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). This file adds only mobile patterns and cites that file for values. If the two disagree on a value, DESIGN_SYSTEM.md wins. If they disagree on a mobile pattern, this file wins.
- **Implementation:** `packages/fleetora_core` (theme, typography, widgets). Apps compose these pieces and never redefine them.

## 1. Tokens (OD-125)

Apps use `FleetoraColors` only. A `Color(0x…)`, `Colors.*` or `Color.from…` literal in app code is a defect. `apps/driver_app/test/design_rules_test.dart` checks for them.

| DESIGN_SYSTEM.md variable | Dart token |
| --- | --- |
| `--background` | `FleetoraColors.background` |
| `--surface` | `FleetoraColors.surface` |
| `--brand-navy`, `--foreground` | `FleetoraColors.navy` |
| `--brand-navy-hover` | `FleetoraColors.navyHover` |
| `--sidebar-muted` | `FleetoraColors.navyMuted` |
| `--sidebar-border` | `FleetoraColors.navyBorder` |
| `--primary` | `FleetoraColors.amber` |
| `--primary-hover`, `--primary-active` | `FleetoraColors.amberPressed` |
| `--primary-subtle` / `--primary-soft` | `FleetoraColors.primarySubtle` / `primarySoft` |
| `--muted-foreground` | `FleetoraColors.mutedForeground` |
| `--border` / `--border-strong` | `FleetoraColors.border` / `borderStrong` |
| `--ring` | `FleetoraColors.focusRing` |
| `--destructive` / `--danger-hover` | `FleetoraColors.danger` / `dangerHover` |
| success, warning, danger, in-progress, neutral triples | `FleetoraColors.success`, `warning`, `dangerTone`, `info`, `neutral` (`ToneColors`) |
| `--overlay` | `FleetoraColors.overlay` |

The contrast rules (WCAG AA: text 4.5:1, focus indicators 3:1) are computed from these tokens in `packages/fleetora_core/test/theme/contrast_test.dart`.

## 2. Typography (OD-126)

- **Fonts:** Inter (English) and Noto Sans Arabic (Arabic). Both are bundled in `fleetora_core` as static TTFs under SIL OFL 1.1; the license files ship with them. Apps bundle no fonts of their own.
- **Selection:** `FleetoraTheme.light(languageCode:)` makes Noto Sans Arabic primary for `ar` and Inter for anything else. The other family is always the fallback, so mixed Arabic/Latin text renders correctly.
- **Scale:** DESIGN_SYSTEM.md sizes 12/14/16/18/20/24. The apps never use 30. Role mapping:

| Material role | Size | Weight | Use |
| --- | --- | --- | --- |
| `headline*`, `display*` | 24 | 600 | Rare screen hero (e.g. sign-in title) |
| `titleLarge` | 20 | 600 | App bar and page title |
| `titleMedium` | 18 | 600 | Dialog title |
| `titleSmall` | 16 | 600 | Section title, card title |
| `bodyLarge` | 16 | 400 | Text inputs, long text |
| `bodyMedium` | 14 | 400 | Body and operational data |
| `bodySmall` | 12 | 400 | Metadata |
| `labelLarge` | 14 | 600 | Buttons |
| `labelMedium`, `labelSmall` | 12 | 600 | Badges, navigation labels, section labels |

- **Weights:** two only since core 0.7.0 (OD-166): regular 400 and semibold 600. The bundled 500 and 700 files are no longer used by the type roles.
- **Line height:** Latin 1.4. Arabic 1.5 for headings and labels, 1.75 for paragraphs (`body*`).
- **Letter spacing:** never forced (0).
- **Digits:** Latin in both languages for dates, money, phones and tracking numbers.
- **Text scaling:** every screen and component works at 200% system text without clipping or overflow, and is tested there.

## 3. Geometry, touch, focus, motion, icons (OD-127, OD-130)

| Item | Mobile rule |
| --- | --- |
| Radii | Cards 12 (`rounded-xl`, `FleetoraRadius.card`, one value everywhere, OD-166); dialogs 10 (`rounded-lg`); controls and inputs 8 (`--radius`, `FleetoraRadius.control`); badges, pills and dots fully round only |
| Spacing | The DESIGN_SYSTEM.md quarter-rem scale only. Screen padding 16; card inset 16 (accepted mobile exception to the web 20–24, OD-135); control gap 8–12; section gap 24 |
| Touch targets | At least **48dp** in both dimensions for every interactive element. This is stricter than the web's 44px. |
| Focus | A visible **2px `FleetoraColors.focusRing` (#3273B5)** border on every focused control, for keyboards and switch access. Inputs use the same 2px focused border. |
| Motion | `FleetoraMotion.standard` (180ms). `FleetoraMotion.of(context)` returns zero when the platform asks for reduced motion. Spinners are replaced by a static icon under reduced motion. |
| Icons | One family: built-in Material, **outlined**, at 24 (actions, navigation) or 20 (inline). The only filled icons are the selected bottom-bar item's (OD-244). No sharp or custom sets. |
| Elevation | None on cards, surfaces and buttons; a 1px token border separates them. The single exception is the Home current-task card (elevation 2, OD-244). No gradients or decorative shadows. |
| Dark mode | **Out of scope.** Apps ship the light theme only and ignore the system dark setting until an owner decision adds a dark palette to DESIGN_SYSTEM.md. |

## 4. Buttons and actions (OD-127, OD-131)

`FleetoraButton` mirrors the web Button. Material buttons are themed to the same variants.

| Variant | Look | Material equivalent | Use |
| --- | --- | --- | --- |
| `primary` | Amber, navy text | `FilledButton` | The **single** primary action on the screen |
| `secondary` (**default**) | Filled `#F5F7FA`, navy text, no border | `ElevatedButton` (flat, accepted by OD-135) | Every other action |
| `outline` | Surface, `--border-strong` border | `OutlinedButton` | Secondary emphasis |
| `ghost` | Transparent, navy text | `TextButton` | Tertiary links such as "How to activate" |
| `danger` | `--destructive`, white text | — | Destructive confirmation only |

- **Amber** marks only the screen's one primary action, the 3dp indicator of the selected bottom-bar item and the Home progress bar (OD-244). Text and icons on amber are always navy. Amber never signals errors, warnings, success or links.
- **Labels** are verb + object (DESIGN_SYSTEM.md, Copy and RTL).
- **Pending state:** while a write is in flight its button is disabled and shows progress (`pending: true`), so duplicates are impossible.
- **Allowed actions only:** a button appears only for actions the server allows. Tone and visibility never stand in for authorization (the backend decides).

## 5. StatusBadge (OD-128)

- `StatusBadge(status:, label:, icon:)` shows the localized label, semibold (600) at 12, one line, on the tone's soft background and border, after a 6dp dot in the tone color or, with `icon` (core 0.7.0), a 14dp outlined icon in that color. The driver app always passes an icon (OD-166): assigned `assignment`, out for delivery `local_shipping`, failed `report`, delivered `check_circle`, priority `flag`.
- Tones come only from `statusTone`, which mirrors `frontend/components/ui/status-map.ts`. Unknown statuses are neutral.
- The dot is decorative; the label is the accessible text. Never color alone. In the driver app a badge is announced with what it is about: "الحالة: قيد التوصيل" / "Status: Out for delivery", "الأولوية: …" / "Priority: …", "النتيجة: …" / "Outcome: …" (app `NamedBadge`, OD-165).
- Never derive a permission or a transition from a tone. Never build a feature-local badge or color map.

## 6. States (OD-129)

| Component | When to use | Never |
| --- | --- | --- |
| `LoadingState(label:)` | While reading. Polite live-region announcement plus a visible label. Static icon under reduced motion. | After a failure; as a blocking spinner that outlives the request |
| `EmptyState(title:, hint:, action:)` | A successful read with no records. At most **one** authorized action. When the app bar already has the screen's Refresh, Empty adds no action. | For a failed fetch (that is `ErrorState`); offering an action the role may not take |
| `ErrorState(message:, action:)` | A failed read: what happened and what to do, from the app's localized copy (machine code → message). Optional safe retry for reads. | Raw server or infrastructure messages; a blind retry of a write whose outcome is unknown. After a timeout, reload the record and compare `status`/`revision` (DRIVER_API_V1 §1). |
| `showConfirmDialog` | Consequential or destructive confirmation. Verb + object title and confirm label, the consequence stated, **cancel first** and focused, danger variant for destructive actions. While the write is pending, both buttons are disabled and the dialog cannot be dismissed. On failure it stays open with the caller's message and never retries by itself. Only the first confirm tap runs the write, also for two taps in the same frame (core 0.6.0, OD-161). | Routine harmless actions; closing or re-enabling an unresolved write |
| `showToast` | Mutation feedback. Success and info dismiss after 4s; warnings and failures stay until dismissed. Always has a labelled dismiss control. | The only place for a required form error (errors stay next to their field); stealing focus |
| `ConnectionBanner(status:, labels:, onRetry:)` | PRD NFR Availability: "visible synchronization status in driver app". A full-width strip at the top of the app shell, above every tab and screen. Offline uses the warning tone with `cloud_off_outlined`; syncing uses the info tone with `sync_outlined`. Polite live region, not dismissible, nothing while online. With `onRetry` and `labels.retry` it shows a 48dp Retry text button under the message, at the end (OD-161). | A modal or toast; hiding content; claiming data is current when it is not; flickering (show only after 2 s of failed requests) |

Banners for account state (suspended) use the same strip pattern with the warning tone.

**Connection banner pattern (OD-161).** "Offline" comes from real requests only: a connection error or timeout makes the app unreachable, and any answer from the server (also a 4xx or 5xx) makes it reachable at once. The banner shows only after 2 s without an answer, so a single lost request never flickers it, and it hides on the next answer. Text: "لا يوجد اتصال. تُعرض آخر بيانات تم تحميلها؛ الإجراءات تحتاج إلى اتصال." / "No connection. Showing what was loaded last; actions need the connection." Retry only re-reads what is on screen and the account; it never repeats a write. Screens keep their own error state with its own Retry (§6): a network read says "Cannot reach the server…", a 5xx says "Something went wrong on the server. Try again." and is not "offline". Location sharing that loses points says so calmly on its card, in the info tone, and keeps sharing.

## 7. Shell and navigation (OD-130)

The driver app's shell is §13.2 (OD-244): four destinations on a white bar, light headers except Home, the slim offline message under each header. The rules below remain for other apps.

- **App bar:** navy with white title (`titleLarge`). At most one Refresh action per screen.
- **Bottom navigation:** `NavigationBar` on navy with three destinations, **Tasks** (المهام), **History** (السجل) and **Profile** (الملف الشخصي) (OD-174; two before v1.1). The active indicator is amber with a navy icon; inactive icons and labels use `navyMuted`. Adding a destination needs an owner decision.
- **Language switch:** on the sign-in screen and on Profile; it shows the other language's name.
- **Log out:** on Profile. The offboarded screen replaces the whole app and carries the same action, because Profile is not reachable there (accepted exception to OD-24, OD-135).
- **Account-state banners** sit under the app bar, above content: suspended (warning) and connection (§6).
- **Direction:** the locale sets direction. Use `EdgeInsetsDirectional` and `AlignmentDirectional`. Phones, tracking numbers, money and dates render LTR.

## 8. Layouts

### 8.1 Task list (Tasks tab)

The driver app's current layout is §13 (OD-244), which replaced the OD-166 layout: the summary card and the chips below are one tab row, search opens from the app bar, and loading shows skeleton cards. The rules below still apply where §13 does not change them.

1. **App bar:** "مهامي" / "My tasks" and one Refresh icon button with a tooltip.
2. **Banners**, when they apply: connection, suspended, sample data (mock source only).
3. **States:** `LoadingState` → `ErrorState` with "Try again" → `EmptyState` (no action; the app bar holds Refresh).
   - **Summary and search (OD-154):** under the sharing line, a compact card with one `StatusBadge` and the server total per open status; under the filter chips, a search field (label, hint, clear button) over the loaded tasks, with "Search covers loaded tasks only." when more pages exist. No match: `EmptyState` "No tasks match your search." with one action, Clear search.
4. **Task card** (Card, radius 10, inset 16), one per task, in this order:
   - Tracking number (3–3–4, LTR), titleSmall, announced as "رقم التتبع …" / "Tracking number …". "—" when there is none.
   - `StatusBadge` for the status, then for the priority unless it is NORMAL.
   - Recipient name, then phone (OD-40, LTR).
   - Destination (muted).
   - "التحصيل" / "COD": the amount from `formatMoney`, LTR, only when the amount is not zero.
   - "الموعد" / "Scheduled": `formatIsoDateTime` (Asia/Hebron), only when set.
5. The whole card opens Task details (with the PR-2 details screen). Pull to refresh is allowed.
6. **Pagination (OD-134):** infinite scroll with page size 25 (DRIVER_API_V1 §1). While the next page loads, a footer loader sits under the last card. If it fails, a footer retry row ("إعادة المحاولة" / "Try again", with the mapped error) replaces the loader; items already loaded always stay. A failure of the first page uses `ErrorState`.

### 8.2 Task details (with DRIVER_API_V1 §3.2–3.3)

The driver app's current layout is §13.6 (OD-244), which replaced §13.4 of OD-166: sections are grouped surfaces, the quick actions live in the Recipient and Address cards, and the failed action is a text action. Actions, confirmations and errors below are unchanged.

1. **App bar:** back button and the tracking number.
2. **Header:** status and priority badges.
   - **Quick actions (OD-151):** under the badges, two outline buttons side by side, Call recipient (only with a phone) and Open in maps, while the parcel is ASSIGNED, OUT_FOR_DELIVERY or FAILED_DELIVERY. They only hand an intent to the phone and are never the screen's primary action.
3. **Sections**, each with a titleSmall heading:
   - Recipient: name; phone and secondary phone (OD-40; `tel:` and `wa.me` links keep E.164).
   - Address: destination; locality, area and landmark (OD-36); a map preview when a pin exists (OD-23 framing).
   - Parcel: pieces, weight, description, instructions, customer notes, merchant name.
   - COD: the amount and currency (OD-123).
   - Attempts: outcome badge, reason label (OD-120), note and date (OD-124).
4. **Action bar** (`ActionBar` in `fleetora_core`), docked at the bottom above the safe area, with at most one primary and one secondary action, all 48dp:

| Status (DRIVER_API_V1 §4) | Primary | Secondary |
| --- | --- | --- |
| ASSIGNED | بدء التوصيل / Start delivery | — |
| OUT_FOR_DELIVERY, `amountToCollect` = 0 | تأكيد التسليم / Confirm delivery | تسجيل تعذر التسليم / Record failed delivery |
| OUT_FOR_DELIVERY, `amountToCollect` > 0 | تأكيد التسليم / Confirm delivery, enabled: its dialog says "حصّل 5.250 JOD نقدًا" / "Collect 5.250 JOD in cash" with the server amount (OD-160, replacing OD-132). Disabled, with "التسليم مع تحصيل المبلغ غير مفعّل لشركتك بعد. تواصل مع شركتك." under it, only after the server answered `COD_REQUIRED` on this screen (OD-147) | تسجيل تعذر التسليم / Record failed delivery |
| FAILED_DELIVERY | بدء التوصيل / Start delivery | — |
| Driver suspended (OD-118), any status | none: the suspended banner explains it | none |

5. **Confirmation (OD-133):** Start delivery and Confirm delivery open `showConfirmDialog` (verb + object title and button, the consequence, cancel first). Record failed delivery opens its reason sheet, which is its confirmation. A disabled action never opens a dialog. The disabled reason is announced with the button (`ActionSpec.disabledReason`).
6. **Record failed delivery** collects the OD-120 reason (required) and a note (required for OTHER, at most 1000 characters). Labels come from DRIVER_API_V1 §6.
7. **Errors:** a REVISION_CONFLICT reloads the parcel and shows the conflict message. A write with an unknown outcome reloads and compares before offering a retry (DRIVER_API_V1 §1). A COD delivery with an unknown outcome keeps its dialog open and retries with the same key on the driver's tap (OD-160). No write is ever retried automatically (OD-161).

## 9. Glossary (OD-125: the web words win)

Arabic and English copy in the apps uses these terms exactly. The web source is `frontend/lib/i18n.tsx`, `features/operations/*-copy.ts` and `features/drivers/*`.

| Concept | العربية | English |
| --- | --- | --- |
| CREATED | جديد | Created |
| RECEIVED_FROM_MERCHANT | مستلم من التاجر | Received from merchant |
| AT_WAREHOUSE | في المستودع | At warehouse |
| ASSIGNED | مسند إلى سائق | Assigned to driver |
| OUT_FOR_DELIVERY | قيد التوصيل | Out for delivery |
| DELIVERED | تم التسليم | Delivered |
| FAILED_DELIVERY | تعذر التسليم | Delivery failed |
| RETURN_IN_PROGRESS | قيد الإرجاع | Return in progress |
| RETURNED_TO_WAREHOUSE | أُعيد إلى المستودع | Returned to warehouse |
| RETURNED_TO_MERCHANT | سُلّم إلى التاجر | Returned to merchant |
| CANCELLED | ملغى | Cancelled |
| Priority NORMAL / HIGH / URGENT | عادية / عالية / عاجلة | Normal / High / Urgent |
| Driver / Drivers | سائق / السائقون | Driver / Drivers |
| Merchant | تاجر | Merchant |
| Recipient name | اسم المستلم | Recipient name |
| Address | العنوان | Address |
| COD | التحصيل | COD |
| Cash on delivery | الدفع عند الاستلام | Cash on delivery |
| Tracking number | رقم التتبع | Tracking number |
| Phone number | رقم الهاتف | Phone number |
| Password | كلمة المرور | Password |
| Sign in | تسجيل الدخول | Sign in |
| Log out | تسجيل الخروج | Log out |
| Refresh | تحديث | Refresh |
| Try again / Retry | إعادة المحاولة | Try again |
| Cancel / Confirm / Close | إلغاء / تأكيد / إغلاق | Cancel / Confirm / Close |
| Name / Account / Language | الاسم / الحساب / اللغة | Name / Account / Language |
| Suspended | موقوف | Suspended |
| Offboarded | أُنهِي عمله — دون مهام جديدة | Offboarded — no new tasks |
| Online / Offline | متصل / غير متصل | Online / Offline |
| Live Tracking | التتبع المباشر | Live Tracking |
| Assign driver (staff) | إسناد سائق | Assign driver |
| Record attempt (staff) | تسجيل محاولة | Record attempt |
| Session ended (OD-61) | انتهت الجلسة، سجّل الدخول مرة ثانية | Your session ended, please sign in again |
| **Driver action:** start-delivery | بدء التوصيل | Start delivery |
| **Driver action:** delivered | تأكيد التسليم | Confirm delivery |
| **Driver action:** failed | تسجيل تعذر التسليم | Record failed delivery |
| Failure reasons (OD-120) | DRIVER_API_V1 §6, verbatim | DRIVER_API_V1 §6, verbatim |

Dates follow OD-21/OD-124 and money follows OD-123; both use the `fleetora_core` formatters only.

## 10. Checklist for any new screen

1. Values come from `FleetoraColors`, the theme and the type roles in §2. No literals, no local palettes, no local date or money formatting.
2. Only the screen's one primary action is amber. Every other button is secondary, outline, ghost or danger.
3. Loading, Empty, Error and pending states are handled with the §6 components. A failed read is never shown as Empty.
4. Every label is verb + object and every term matches the §9 glossary. AR/EN keys have parity (`design_rules_test.dart`).
5. It works in Arabic RTL and English LTR. Phones, money, dates and tracking numbers stay LTR.
6. It has no overflow at 200% text on a 360dp-wide screen.
7. Every interactive element is at least 48dp, shows the 2px focus ring and has an accessible name (tooltip for icon buttons). It passes the §12 TalkBack rules.
8. Status is never shown by color alone. Badges use `StatusBadge`.
9. Icons are Material outlined only.
10. Writes never auto-replay. An unknown outcome reloads and compares `revision` before offering a retry.
11. Widget tests cover the states, RTL and 200% text. Rule IDs are recorded in TRACEABILITY.md.

## 11. Decided items and scope

- The COD case of OUT_FOR_DELIVERY is decided by OD-160 (§8.2, it replaced OD-132), the connection banner by OD-161 (§6), confirmation by OD-133 (§8.2), list paging by OD-134 (§8.1), and the mobile exceptions by OD-135 (§3, §4, §7). No design decision is open in this file.
- Outside v1 and not designed here: tablet layouts, and the offline queue UI (FR-DR-06).
- Dark mode is out of scope (§3).
- OD-132 was replaced by the OD-04 delivery + COD flow (OD-160).

## 12. Accessibility with TalkBack (OD-165, applied in the driver app)

Arabic is checked first, then English. These rules are what the driver app does today; `apps/driver_app/test/a11y/accessibility_test.dart` walks sign-in, Tasks (also offline), Task details, the COD confirm dialog, the failed-delivery sheet, a toast and Profile in both languages and fails when one breaks.

| Rule | How |
| --- | --- |
| Every control has a name | Text buttons use their label, icon buttons their tooltip, fields their label. The walk fails on any node with a tap action or a button/text-field role and no label or tooltip, and on the Flutter `labeledTapTargetGuideline`. |
| One header per screen, read first | The app bar title is the screen header. A dialog names its route (Android reads "تنبيه" / "Alert" and the title). Section titles in Task details are their own header nodes, read before the section's fields; each field is one stop (label, then value). |
| Reading order follows the layout | A text that sits under a state line is its own node, so it is read after it (location card). Cards are one stop, announced as a button. |
| Tracking numbers | Read one character at a time, in left-to-right order: "رقم التتبع 1 0 0 0 0 0 0 0 0 7" / "Tracking number 1 0 0 …". Display stays 3-3-4 (OD-27) and LTR. |
| Amounts | Read with the currency's name: "117 شيكل" / "117 shekels", "5.250 دينار أردني" / "5.250 Jordanian dinars", USD "دولار أمريكي" / "US dollars", EUR "يورو" / "euros"; another currency keeps its code. The visible text stays `formatMoney` (OD-123). The COD confirm dialog reads the amount the same way through core 0.9.0 `consequenceSemanticsLabel` (OD-228, DRIVER_BACKLOG 21 closed). |
| Live regions | Polite, read once: the connection banner (§6), the location sharing state, notices, loading states, toasts (SnackBar) and a confirm dialog's error. A success closes the dialog and the toast announces the result. |
| No duplicate announcements | Two neighbouring nodes never carry the same text. Android's back button repeats "رجوع" as label and tooltip by Flutter design (TalkBack does not read tooltips), and is left as is. |
| The other language's name | The language button's label carries its own locale, so TalkBack reads "English" / "العربية" in that language. |
| Touch targets | 48dp in both dimensions (`androidTapTargetGuideline`). |
| Contrast | Text meets 4.5:1 (`textContrastGuideline` on every walked screen; token pairs in core `contrast_test.dart`). |
| Text size | 200% on a 360dp screen: Tasks, Task details (every section), the COD dialog, the failed-delivery sheet and the location card show no overflow, in Arabic and English. |
| Reduced motion | With "Remove animations", loading shows the static icon, never a spinner (`FleetoraMotion`, §3). |

## 13. Driver app layout (OD-244, supersedes the OD-166 layout)

Owner redesign after real-device feedback: the app looked generic, with stacked colored bands, a box full of pills around every task, mixed filters in one row and no search results while the keyboard was open. The aim is a calm, clearly structured product. Values stay DESIGN_SYSTEM.md tokens; the OD-166 type roles and two weights are unchanged. Rendered at 360x800 and 411x891 dp in Arabic and English at 1.0, 1.3 and 2.0 text and reviewed against the principles below (OD-244).

### 13.1 Principles (check every screen against them)

1. **One header per screen.** No stacked colored bands. Only Home has a navy header; every other screen has a light header (page background, navy 20 semibold title, navy icons, a 1px divider; `LightAppBar`).
2. **No card inside a card, no box per item.** A list is rows separated by 1px dividers inside ONE white grouped surface per section (`GroupedSurface`, radius 12, 1px border, dividers starting at the 16dp start line; `GroupedRowFrame` for paged lists).
3. **No tinted pill on everything.** On rows, status is an 8dp dot in the tone color plus its text (`StatusDot`, `StatusLine`). A filled badge only on the single focused task (the Home card) and for the URGENT/HIGH priority.
4. **Strong hierarchy.** Name 16 semibold navy, address 14 regular secondary, meta 12 muted; the tracking number is a muted 12 caption that never competes with the name.
5. **Color with a job.** Navy for the Home header, primary buttons and selected states; amber only for the bottom-bar indicator, the Home progress and the single most important action; green and red only for meaning.
6. **Generous spacing** on the 8dp grid, 16dp margins, one common start line.
7. **One primary action per screen**, large and obvious (amber, full width).
8. **Purposeful empty states:** one monoline icon, a title, at most one action (`EmptyState`); no illustration.
9. **Subtle motion:** static skeletons, about 200 ms transitions (`FleetoraMotion`, none under reduced motion), haptic feedback on a confirmed write (light) and on a failed one (heavy).
10. **Numbers:** tabular figures and the existing number, money (OD-123), date (OD-124) and phone (OD-40) formats.

Touch targets are at least 48dp; text scales to 200% without clipping; status is never color alone; every control has a name. Direction is logical (start/end): Arabic first, English mirrored; numbers, phones, money and tracking numbers LTR.

### 13.2 Shell and bottom bar

- **Four destinations:** الرئيسية / Home, المهام / Tasks, السجل / History, حسابي / Account. A white surface; the 1px divider is its own line above the tabs (outside every tab). Each item is a 24 icon over a 12 semibold label. The selected item has the filled navy icon, a navy label and a 3dp amber bar on its top edge; the others have outlined muted icons and `navyHover` labels (over 12:1 on white, so the thin glyphs stay solid when rasterized). Tabs have whole-pixel widths. Labels grow up to 150%, wrap to a second line when needed and the bar grows with them: never shrunk or cut. TalkBack: "History, tab 3 of 4". `test/a11y/nav_contrast_test.dart` measures every label with the real fonts (ar/en, 1.0/1.3/2.0, 360/411dp, each tab selected): above 7:1 and inside its tab.
- Each tab keeps its state and scroll position. Android back on another tab goes to Home; on Home it leaves the app; a pushed page pops first.
- **Offline:** a slim message under the screen's header ("لا يوجد اتصال. تُعرض آخر بيانات تم تحميلها." / "No connection. Showing what was loaded last."), at least 32dp, warning tone, cloud-off icon, polite live region, shown only after 2 s without an answer (OD-161 rules). It has no button of its own: pull to refresh and the screen's Try again do the same reads (DRIVER_BACKLOG 59).
- The suspended notice stays above the screens (OD-118).

### 13.3 Tracking numbers

10-digit numbers in groups (`544 860 4107`). On rows and cards a legacy `FL-` number shows its first 7 characters, an ellipsis and its last 4 (`FL-D614…DA4B`); details show the full number, selectable, with a Copy button. Never wrapped; always read digit by digit.

### 13.4 Home (الرئيسية)

1. **Header** (navy, under the status bar, bottom corners 24): a 40dp initials avatar and the greeting "صباح الخير، <الاسم الأول>" until 12:00 Asia/Hebron, then "مساء الخير" (24 semibold, the screen header); the **location pill** at the end (32dp on a 48dp target): a soft green dot and "مباشر" while sharing, a grey dot and "متوقف" when off, a small cloud-off icon when points cannot reach the server. Tapping it opens a bottom sheet with the full sentence, who sees the location and the existing consent, start and stop (`SharingCard`). No bell.
2. **Today:** "اليوم" with "3 من 7 تم" from `GET /driver/summary/day` (done = delivered + failed today; the total adds the open assigned and out-for-delivery tasks; all server counts), "لا توجد مهام اليوم" when the total is zero; a 6dp amber bar on the `navyBorder` track; one muted line "محصّل 480 ₪ · متبقٍ 90 ₪" from the server strings, hidden without COD.
3. **Current task card** (white, radius 12, elevation 2, overlapping the header by 24dp): the first OUT_FOR_DELIVERY task in server order, else the first ASSIGNED one labeled "الطرد التالي". The status badge (and the priority for URGENT/HIGH), the shortened tracking number at the end, the name 20 semibold, the address in at most two lines, "التحصيل 480 ₪" semibold when relevant; Call, WhatsApp and Open in maps (each only with its data and never for a final status); then the ActionBar: one full-width primary ("تأكيد التسليم" or "بدء التوصيل") and "تسجيل تعذر التسليم" as a text action where allowed. They run exactly the Task details flows (custody, proof, COD dialog; `TaskActionsHost`). The body opens the details inside Home. A suspended driver sees no actions.
4. **Up next:** "التالية" with "عرض الكل" (opens المهام), then up to 4 rows in one grouped surface (§13.5 row).
5. **Receive tile:** one 72dp white tile with a 1px border, "استلام الطرود" and the waiting count in a navy badge; read as "استلام الطرود. N طرود بانتظار استلامك". Absent while loading, at zero, on failure, for a suspended driver and with sample data; never an error strip.
6. **Empty day:** "ما في طرود مسندة إلك حالياً", a hint and Refresh.
7. Pull to refresh reloads the lists, today's figures and the waiting parcels (reads only); back in the foreground an old list reloads (OD-151).

### 13.5 Task row (Home, Tasks, search)

At least 64dp, inset 16: a leading 8dp status dot; the name 16 semibold; the place 14 secondary ("locality · area" on Home; the address line, up to two lines, on Tasks and search); a 12 meta line with the status in words, URGENT/HIGH in words, the scheduled time when set and, on Tasks and search, the shortened tracking number; the amount to collect and a chevron at the end. Above 130% text the amount takes its own line ("التحصيل 1,250.75 ₪"). The row is one TalkBack stop with its tap action.

### 13.6 Tasks (المهام)

A light header with the title and Search at the end; under it the horizontally scrollable segmented control "الكل", "مسند", "قيد التوصيل", "تعذّر" with the server counts inside (selected = navy filled pill, others plain text; OD-154, OD-166); "آخر تحديث: …" only when the list is older than 2 minutes or the phone is offline; the rows in one grouped surface; pages of 25 with footer loader and retry (OD-134); skeleton rows, the empty and error states as before. No location strip, no custody strip, no summary card.

### 13.7 Search

The Search icon opens a full-screen route over the bottom bar: back, one autofocused field with a clear button (48dp) and the hint "الاسم أو رقم التتبع أو آخر أرقام الهاتف". Results follow the typing: 250 ms after the last keystroke, from 2 characters (a one-line hint under 2), the older request cancelled (OD-176 `q`); skeleton rows while loading; the results fill the space ABOVE the keyboard (the scaffold resizes for it; dragging hides it). The keyboard's search key only hides the keyboard. A result opens the details above the search; back returns to the same text and results. No match: "لا نتائج لـ «…»". History has the same search for its own `q`, over the chosen range.

### 13.8 Task details

A light header "تفاصيل الطرد"; the header block: the status (dot and text), the priority chip for URGENT/HIGH, the full tracking number (selectable, one line that scrolls sideways) with Copy, the name 24 semibold and "آخر تحديث". Then grouped sections, each a title and one surface: **التوثيق** when recorded (OD-237), **المستلم** (a row per phone with WhatsApp and Call), **العنوان** (street, locality and area, the landmark row with its flag, the map or the no-pin note, "فتح في الخرائط" and the secondary "فتح في Waze"), **التحصيل**, **ملاحظات** (when present), **الطرد** and **المحاولات** (outcome as dot and text, time, reason, note). The docked ActionBar is unchanged.

- **WhatsApp:** `https://wa.me/<digits>`; 059 and 056 mobiles map to +970, the other 05x mobiles (050, 052, 053, 054, 055, 058) to +972; anything else hides the button. **Waze:** `https://waze.com/ul?ll=<pin>&navigate=yes`, else `?q=<address>`. Neither carries a name; both only hand a link to the phone, like Call (OD-151).

### 13.9 History (السجل)

A light header with the title, the range chip at the end of the title row ("اليوم", "7 أيام", "30 يوم"; it opens a bottom sheet with one 48dp row each) and Search; today's figures as a compact stats row of three (تم التسليم, تعذّر, حُصّل اليوم: values 20 semibold, small labels, no box; one per line above 140% text); ONE segmented control for the outcome (الكل, تم التسليم, تعذّر) with the server totals; then the entries under day headers (اليوم · 11/12, أمس · 10/12, dates; OD-21, OD-124), each day's rows in one grouped surface: the outcome dot, the name, the place, the outcome in words with the time and the shortened number, and for COD "حُصّل 480 ₪" (success text) or "لم يُحصّل" (muted) at the end. Read-only details keep §14.1's content in the §13.8 layout.

### 13.10 Receive parcels, Account and system screens

- **Receive parcels:** the OD-233 flow unchanged (§16.2), with a light header, the entry card, and select-all plus the parcels as rows of one grouped surface. Entered from the Home tile and from the CUSTODY_REQUIRED dialog.
- **Account (حسابي):** the current content (OD-166 §13.5) restyled: a header block without a box (initials, name, phone, status as dot and text), "الموقع" with the sharing control in one grouped surface, "التطبيق" with language and version, and Log out. No photo, ID or license yet (DRIVER_BACKLOG 57, 58).
- **Update gate and configuration error:** the §14.3 content with the same typography.

## 14. Driver app v1.1 screens (OD-174..OD-177)

Every rule of §13.1 applies. Screens rendered at 360x800 dp in Arabic and English at 1.0, 1.3 and 2.0 text scale and reviewed against this section.

### 14.1 History (السجل)

The layout is §13.9 (OD-244); the states and the read-only details content below still apply.

Top to bottom: the navy app bar "السجل" / "History" with Search at the end; the day-summary card (§14.2); one horizontally scrolling tab row with the period pills "اليوم", "7 أيام", "30 يوم" / "Today", "7 days", "30 days", a 1px divider, then the outcome pills "الكل", "تم التسليم", "تعذّر" / "All", "Delivered", "Failed" with the server totals inside (`totals` of the history response, never a count on the phone); the Tasks search field (§13.2 item 4, placeholder "الاسم أو رقم التتبع أو المنطقة") and chip; the meta line (last update, results); then the list.

- **Day headers** (SectionLabel, 12 semibold, muted): "اليوم · 11/12" / "Today · 11/12", "أمس · 10/12" / "Yesterday · 10/12", older days "08/12/2026" (OD-21 heading rule). Days are Asia/Hebron calendar dates (OD-124); the server order (newest first) is kept.
- **History card** (inset 16, the §13.1 card): Row A the outcome badge (icon + text, read "النتيجة: …") and the tracking number at the end (§13.3 row A rules, middle ellipsis for a long FL-); Row B the recipient name (16 semibold, one line); Row C location icon + "locality · area" (muted, at most two lines); Row D under a divider the finish time with a clock icon at the start and, for a COD parcel only, a pill at the end: "حُصّل 480 ₪" / "Collected 480 ₪" (success tint, payments icon, read with the currency name) or "لم يُحصّل" / "Not collected" (neutral tint). The whole card opens the read-only details.
- **States:** three static skeleton cards while the first page loads; empty "لا توجد مهام منتهية في هذه الفترة." with the hint "تظهر هنا المهام التي تسلّمها أو تسجّل تعذّر تسليمها."; no search match "لا توجد مهام منتهية تطابق البحث." with Clear search; Error with Try again; footer loader and footer retry as OD-134 (pages of 25). Online only: nothing is cached on the phone; offline shows the shell's connection banner (§6) and the screen's own error.
- **Read-only details:** the Task details layout (§13.4): title "تفاصيل الطرد" with the tracking number and Copy under it, the outcome badge, "وقت الإنهاء: dd/MM/yyyy, h:mm" and an info notice "للعرض فقط: هذه المهمة منتهية." / "Read only: this task is finished."; section cards Recipient (name only), Address (locality and area only), COD (amount to collect, the collected amount and "طريقة التحصيل: نقداً" or "لم يُحصّل", or "بدون تحصيل"), Outcome (the failure reason, when failed). Never a phone, street, landmark, map, Open in maps, or action bar: the history does not carry them (OD-169). Nothing is fetched to open it.

### 14.2 Day-summary card

Replaced in the driver app by the compact stats row of §13.9 and the Home progress of §13.4 (OD-244); the loading and failure rules below still apply.

One §13.1 card with the small label "اليوم" / "Today" and four figures from `GET /driver/summary/day`: "تم التسليم" / "Delivered", "تعذّر" / "Failed", "حُصّل اليوم" / "Collected today" and "متبقٍ للتحصيل" / "Still to collect" (open COD tasks). Values 16 semibold navy, tabular figures, money from the server strings (OD-123), each figure one TalkBack stop "label: value". Two columns; above 140% text one figure per line (label at the start, value at the end) so an amount never breaks from its sign. Loading keeps the card's height with a polite "جارٍ تحميل ملخص اليوم…"; a failure shows one muted line "تعذّر تحميل ملخص اليوم." with a Try again text button, never zeros. Pull-to-refresh reloads it with the list.

### 14.3 Update gate

Full screen on the surface background, no app bar and no bottom bar; Back does nothing. Centered: the outlined system-update icon (48, navy), the title "يلزم تحديث التطبيق" / "App update required" (20 semibold, a header), one muted line "هذه النسخة لم تعد مدعومة. ثبّت آخر نسخة من التطبيق أو تواصل مع الشركة.", then one card with two rows "النسخة المثبتة" / "Installed version" and "النسخة المطلوبة" / "Required version" (versions LTR, semibold, tabular). An amber full-width "تحديث التطبيق" / "Update the app" button appears only when the server sends an `https` store link (none today, OD-177 hook). Shown only when the config and the installed version are both known and valid and the installed version is lower; any doubt lets the driver in.

### 14.4 Notice patterns

- **COD collection off (OD-177):** in the COD section of Task details, above the amount, a warning-tone NoticeBox with the info icon: "تحصيل المبلغ غير مفعّل حالياً. تواصل مع الشركة." / "Cash collection isn't enabled right now. Contact your company."; Confirm delivery stays in the action bar, disabled, with the same sentence as its one-line reason; Record failed delivery stays available. Only when the server's flag is false; unknown or true changes nothing.
- **Read-only notice:** info tone with the lock icon, under the header block of a read-only screen.
- **Search minimum:** a caption under the search field, never a toast.

## 15. Launcher icon and splash (OD-224, driver app)

No new color tokens: the icon and the splash use the existing `FleetoraColors.navy` (`#0B1F33`), `amber` (`#F5A524`) and `background` (`#F5F7FA`). Android reads them from `android/app/src/main/res/values/colors.xml` (`fleetora_navy`, `fleetora_amber`, `fleetora_background`), and `test/release/release_readiness_test.dart` fails if they drift from the Dart tokens.

| Item | Rule |
| --- | --- |
| Mark | An original geometric location pin: a circle (radius 17 on the 108-unit icon canvas) joined to its tip by its two tangents, with a round hole (radius 6.5). Amber on navy. No text, no letters, no existing logo or third-party artwork. |
| Adaptive icon (Android 8+) | Background layer: the navy color. Foreground: the amber pin (vector), inside the 66-unit safe circle so every launcher mask keeps it whole. Monochrome layer: the same pin, tinted by Android 13+ themed icons. |
| Legacy icon (Android 7) | 48–192 px PNGs: a navy rounded square with the pin drawn 1.35× larger, because there is no launcher crop. |
| Splash, Android 12+ | `windowSplashScreenBackground` navy, `windowSplashScreenAnimatedIcon` the pin (the icon's foreground). Same in light and dark mode. |
| Launch screen before Android 12 | Navy with the pin at 144dp in the middle (`drawable/launch_background.xml`). |
| After the first frame | The window behind Flutter is `background`, so there is no white or black flash. |
| Source | `tools/driver_brand_assets.py` (standard-library Python) writes every asset; do not edit them by hand. Run `python tools/driver_brand_assets.py --preview <folder>` to see the icon at 48, 96 and 192 px. |

## 16. Custody: entry strip and Receive parcels (OD-233)

Every rule of §13.1 applies. Rendered at 360x800 dp in Arabic and English at 1.0, 1.3 and 2.0 and reviewed against this section.

### 16.1 Entry strip on Tasks

Replaced by the Home Receive tile of §13.4 (OD-244); its visibility rules below still apply.

- Directly under the location strip: one full-width row of at least 48dp in the info tint. It has an outlined inventory icon, then "N طرود بانتظار استلامك" / "N parcels waiting for you to receive" ("طرد واحد بانتظار استلامك" for one), 14 semibold, and a chevron at the end. The chevron mirrors in RTL.
- The whole row is one button stop, read as its text, and opens Receive parcels.
- It is shown only when the server lists parcels waiting for the driver. It is absent while loading, when the list is empty, when the read fails, for a suspended driver and with sample data. It never becomes an error strip.

### 16.2 Receive parcels ("استلام الطرود")

1. **App bar:** back and the title.
2. **Entry card** (a §13.1 card):
   - The field is labelled "رقم التتبع". It is LTR with the number keyboard, and its placeholder is `544 860 4107`, LTR isolated.
   - A keyboard icon button at the end switches to the letters keyboard for legacy `FL-` numbers and back.
   - The input is grouped 3-3-4 while typing or pasting; spaces, dashes and Arabic-Indic digits are accepted.
   - One line under the field, with icon and text, announced when it changes: "N من 10 أرقام" (muted), "رقم التتبع غير صحيح، تحقّق من الأرقام." (danger), "الرقم صحيح، اضغط إضافة." (success) or "هذا الرقم في القائمة بالفعل." (warning).
   - "إضافة" / "Add" is a navy button, enabled only for a valid number. It sits beside the field at 100% text and goes under it, full width, from 130%.
   - A Scan button appears under it only when a camera scanner is plugged in (§16.3).
3. **Notices:**
   - After a confirmation, a NoticeBox with the counts: "تم تأكيد: N. لم يُؤكَّد: M.", success tone when nothing failed, warning tone otherwise.
   - A failed request shows a danger NoticeBox that says nothing was saved.
4. **List:**
   - The section label "بانتظار الاستلام", then a 48dp "تحديد الكل" row: a tri-state checkbox, with "المحدد: N من M" at the end.
   - One row per parcel in one grouped surface (OD-244). Each has a checkbox at the start and the tracking number in 14 semibold, LTR, 3-3-4. A long legacy number stays whole on one line, scaled down to fit, never wrapped or cut.
   - Under the number: the recipient name on one line and "locality · area" muted.
   - A number added by hand shows "أُضيف يدويًا" and a remove button.
   - After a confirmation, a result line with icon and text: success for confirmed or already confirmed (the checkbox becomes a check mark), warning for not ready or changed, danger for not found or not valid.
   - Each card is one TalkBack stop with its checked state. Failed cards stay selected for a retry.
5. **Docked ActionBar:** the amber primary "تأكيد استلام (N)" / "Confirm receipt (N)". It is disabled with the reason "اختر طرداً واحداً على الأقل." when nothing is selected, and it asks through the ConfirmDialog ("تأكيد الاستلام").
6. **States:** loading uses the polite loading state. Empty: "لا توجد طرود بانتظار استلامك." with "يمكنك إضافة رقم تتبع يدويًا.". A failed list shows ErrorView with Try again. Manual entry works in every state.

### 16.3 Scanner hook

`ScanSource` (`lib/features/custody/scan_source.dart`) has `wire` (`MANUAL` or `SCAN`) and `read()`. Manual entry is the only source today. `cameraScanSourceProvider` is null in this release. A later branch overrides it, and the Scan button and the `SCAN` source then appear with no other change.

### 16.4 Start delivery and custody

- When the server answers start-delivery with `CUSTODY_REQUIRED`, a calm ConfirmDialog opens. It reads "يجب تأكيد استلام الطرد أولاً", then "أكّد أنك استلمت الطرد، ثم ابدأ التوصيل." with the tracking number, and its primary is "استلام الطرد". The primary opens Receive parcels with the number in the field.
- When `flags.requireCustodyBeforeStart` is true and the parcel is in the pending list, Task details shows the same notice under the header block (warning NoticeBox with the inventory icon), followed by a full-width outline "استلام الطرد". Start delivery stays in the bar, disabled, with the same sentence (the §14.4 pattern).
- When the flag is false or unknown, or the list is unknown, nothing changes.

## 17. Proof of delivery (OD-237)

Every rule of §13.1 applies. Rendered at 360x800 dp in Arabic and English at 1.0, 1.3 and 2.0, with the camera replaced by a fake preview, and reviewed against this section.

### 17.1 Proof screen ("إثبات التسليم")

- App bar: back and the title. Under it, the parcel line "رقم التتبع: …" as a caption, with the number LTR.
- Card "المستلم": the field "اسم المستلم". It is required and limited to 80 characters, with no auto-capitalization and no suggestions. Its message appears under the field after typing or on submit: required, too short, too long, letters only.
- Card "صورة التسليم" (PHOTO only):
  - Without a photo: one muted line ("the photo goes to your company and is not kept on your phone") and a full-width navy "التقاط صورة" with the camera icon.
  - With a photo: a 4:3 preview with radius 8, a status line with icon and text ("الصورة جاهزة، تُرفع عند التأكيد." / "رُفعت الصورة."), and a full-width outline "إعادة التقاط".
  - While uploading: a linear progress bar read "جارٍ رفع الصورة…".
  - On failure: a danger NoticeBox and a full-width outline "إعادة المحاولة". The photo stays.
- Docked ActionBar: the amber primary "متابعة" when COD follows, "تأكيد التسليم" otherwise. It is disabled with a one-line reason while the name or the photo is missing ("اكتب اسم المستلم أولاً." / "التقط صورة التسليم أولاً.") and while uploading. Back is blocked while uploading.

### 17.2 Camera

- Full screen on navy, with the app bar showing Close (X) and the title.
- The live preview fills the space. Under it: the flash toggle at the start (48dp, only when the phone has a flash, read "تشغيل الفلاش" / "إيقاف الفلاش"), a 64dp amber capture circle with a white ring in the middle (read "التقاط الصورة"), and an equal empty space at the end.
- While the photo is prepared, the circle turns muted with a progress ring.
- Review: the photo, contained, then a surface bar with outline "إعادة التقاط" and amber "استخدام الصورة".
- Permission and device states use one centered layout: a 48 icon, a title (header), one muted paragraph, an amber primary and an optional outline secondary.
  - Rationale "نحتاج الكاميرا لتصوير التسليم" with "متابعة", which then shows the system prompt.
  - Denied: "السماح بالكاميرا" and "فتح الإعدادات".
  - Blocked: "فتح الإعدادات".
  - No camera: "رجوع".
- A photo kept more than 60 s in the background is removed, with a warning notice: "حُذفت الصورة لحمايتها…".

### 17.3 Recorded proof on Task details

After delivery, under the header block: a §13.1 card with the outlined verified icon and "تم توثيق التسليم" (a header), "المستلم: …" and the time. "أُرفقت صورة التسليم." appears when there is a photo. The photo itself is never shown.
