# Fleetora mobile design addendum — UI-00 for Flutter

- **Status:** owner-approved 2026-12-07 (OD-125..OD-135).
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
| `headline*`, `display*` | 24 | 600–700 | Rare screen hero (e.g. sign-in title) |
| `titleLarge` | 20 | 600 | App bar and page title |
| `titleMedium` | 18 | 600 | Dialog title |
| `titleSmall` | 16 | 600 | Section title, card title |
| `bodyLarge` | 16 | 400 | Text inputs, long text |
| `bodyMedium` | 14 | 400 | Body and operational data |
| `bodySmall` | 12 | 400 | Metadata |
| `labelLarge` | 14 | 500 | Buttons |
| `labelMedium`, `labelSmall` | 12 | 500 | Badges, navigation labels |

- **Weights:** 400, 500, 600 and 700 only.
- **Line height:** Latin 1.4. Arabic 1.5 for headings and labels, 1.75 for paragraphs (`body*`).
- **Letter spacing:** never forced (0).
- **Digits:** Latin in both languages for dates, money, phones and tracking numbers.
- **Text scaling:** every screen and component works at 200% system text without clipping or overflow, and is tested there.

## 3. Geometry, touch, focus, motion, icons (OD-127, OD-130)

| Item | Mobile rule |
| --- | --- |
| Radii | Cards and dialogs 10 (`rounded-lg`); controls and inputs 8 (`--radius`); badges and dots fully round only |
| Spacing | The DESIGN_SYSTEM.md quarter-rem scale only. Screen padding 16; card inset 16 (accepted mobile exception to the web 20–24, OD-135); control gap 8–12; section gap 24 |
| Touch targets | At least **48dp** in both dimensions for every interactive element. This is stricter than the web's 44px. |
| Focus | A visible **2px `FleetoraColors.focusRing` (#3273B5)** border on every focused control, for keyboards and switch access. Inputs use the same 2px focused border. |
| Motion | `FleetoraMotion.standard` (180ms). `FleetoraMotion.of(context)` returns zero when the platform asks for reduced motion. Spinners are replaced by a static icon under reduced motion. |
| Icons | One set: Material **outlined** (`Icons.*_outlined`). No filled, sharp or custom icon sets. A selected navigation item uses the same outlined icon on the amber indicator. |
| Elevation | None on cards and buttons. A subtle border separates surfaces; no gradients or decorative shadows. |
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

- **Amber** marks only the screen's one primary action and the active bottom-navigation indicator. Text and icons on amber are always navy. Amber never signals errors, warnings, success or links.
- **Labels** are verb + object (DESIGN_SYSTEM.md, Copy and RTL).
- **Pending state:** while a write is in flight its button is disabled and shows progress (`pending: true`), so duplicates are impossible.
- **Allowed actions only:** a button appears only for actions the server allows. Tone and visibility never stand in for authorization (the backend decides).

## 5. StatusBadge (OD-128)

- `StatusBadge(status:, label:)` shows the localized label with a 6dp dot in the tone color, in medium weight (500) at 12, on the tone's soft background and border.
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

- **App bar:** navy with white title (`titleLarge`). At most one Refresh action per screen.
- **Bottom navigation:** `NavigationBar` on navy with exactly two destinations, **Tasks** (المهام) and **Profile** (الملف الشخصي). The active indicator is amber with a navy icon; inactive icons and labels use `navyMuted`. Adding a destination needs an owner decision.
- **Language switch:** on the sign-in screen and on Profile; it shows the other language's name.
- **Log out:** on Profile. The offboarded screen replaces the whole app and carries the same action, because Profile is not reachable there (accepted exception to OD-24, OD-135).
- **Account-state banners** sit under the app bar, above content: suspended (warning) and connection (§6).
- **Direction:** the locale sets direction. Use `EdgeInsetsDirectional` and `AlignmentDirectional`. Phones, tracking numbers, money and dates render LTR.

## 8. Layouts

### 8.1 Task list (Tasks tab)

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
| Amounts | Read with the currency's name: "117 شيكل" / "117 shekels", "5.250 دينار أردني" / "5.250 Jordanian dinars", USD "دولار أمريكي" / "US dollars", EUR "يورو" / "euros"; another currency keeps its code. The visible text stays `formatMoney` (OD-123). Exception: the core confirm dialog reads its text as shown (DRIVER_BACKLOG 21). |
| Live regions | Polite, read once: the connection banner (§6), the location sharing state, notices, loading states, toasts (SnackBar) and a confirm dialog's error. A success closes the dialog and the toast announces the result. |
| No duplicate announcements | Two neighbouring nodes never carry the same text. Android's back button repeats "رجوع" as label and tooltip by Flutter design (TalkBack does not read tooltips), and is left as is. |
| The other language's name | The language button's label carries its own locale, so TalkBack reads "English" / "العربية" in that language. |
| Touch targets | 48dp in both dimensions (`androidTapTargetGuideline`). |
| Contrast | Text meets 4.5:1 (`textContrastGuideline` on every walked screen; token pairs in core `contrast_test.dart`). |
| Text size | 200% on a 360dp screen: Tasks, Task details (every section), the COD dialog, the failed-delivery sheet and the location card show no overflow, in Arabic and English. |
| Reduced motion | With "Remove animations", loading shows the static icon, never a spinner (`FleetoraMotion`, §3). |
