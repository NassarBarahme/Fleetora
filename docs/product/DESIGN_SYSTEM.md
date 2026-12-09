# Fleetora design law — UI-00

Mobile (Flutter) apps also follow [DESIGN_SYSTEM_MOBILE.md](DESIGN_SYSTEM_MOBILE.md), which adds mobile-only patterns and takes every value from this file (OD-125).
Binding for all web UI. Owner approved Phase D1, 2026-11-28 (OD-22); date/time rules are OD-21. This file is the sole design authority. Archived design references are historical. Product rules, permissions, tenant ownership, transitions and persistence remain backend concerns. D1 changes shared foundations and their consumers; individual workflow redesigns belong to D2+.

## Brand allocation (OD-22)

Use approximately **60% light surfaces / 30% structural navy / 10% signature amber** as a visual hierarchy, not a per-screen pixel quota. Surfaces carry working content. Navy frames navigation, header and headings. Amber is scarce: only the **one primary action on the active page**, active navigation indicator and key highlights. A modal is the active task while open; its background is inert. Amber never represents errors, warnings, success or general links. Text on amber is always navy, never white. Generic buttons default to secondary; opt into `variant="primary"` deliberately.

### Exact implemented tokens

`frontend/app/globals.css` owns CSS variables and Tailwind v4 `@theme inline` aliases. Use semantic utility names (`bg-surface`, `text-foreground`, `gap-4`) or CSS variables, never literal feature colors, fonts or arbitrary spacing. Built-in spacing utilities derive from the shared quarter-rem scale. Opacity modifiers may soften decorative borders; do not reduce text contrast.

| CSS variable | Value | Use |
| --- | --- | --- |
| `--background`, `--surface-secondary`, `--muted`, `--secondary` | `#F5F7FA` | Page, subdued sections, secondary controls |
| `--surface`, `--sidebar-foreground` | `#FFFFFF` | Cards; readable ink on navy |
| `--brand-navy`, `--sidebar-navy`, `--foreground`, `--secondary-foreground` | `#0B1F33` | Structure, headings and body ink |
| `--brand-navy-hover`, `--accent-foreground` | `#16324F` | Navy hover/active background; dark link ink |
| `--sidebar-muted` | `#9FB3C8` | Muted text on navy |
| `--sidebar-border` | `#304559` | Decorative divisions on navy |
| `--primary`, `--action-background` | `#F5A524` | Signature primary action and active nav indicator |
| `--primary-hover`, `--primary-active` | `#E08E0B` | Amber action hover/pressed |
| `--primary-foreground` | `#0B1F33` | Required amber ink |
| `--primary-subtle`, `--accent` | `#EAF0F6` | Neutral navy-tinted selection surface |
| `--primary-soft` | `#DCE6F0` | Stronger neutral selection surface |
| `--muted-foreground`, `--control-border` | `#526579` | Secondary text on light surfaces; identifiable controls |
| `--border`, `--input` | `#E3EAF0` | Decorative divisions, not sole control boundaries |
| `--border-strong`, `--form-border` | `#CBD5E1` | Stronger decorative divisions |
| `--ring` | `#3273B5` | Visible keyboard focus on light and navy surfaces |
| `--success` / `--success-background` / `--success-border` | `#166534` / `#EAF6EF` / `#C5E5D1` | Successful state |
| `--warning` / `--warning-background` / `--warning-border` | `#854D0E` / `#FBF3E7` / `#EED9B7` | Attention; distinct from signature amber |
| `--destructive`, `--danger-foreground` / `--danger-background` / `--danger-border` | `#B42332` / `#FCEEEF` / `#F2C9CD` | Failure, rejection, revocation |
| `--destructive-foreground` / `--danger-hover` | `#FFFFFF` / `#8E1C28` | Danger action ink / hover |
| `--in-progress` / `--in-progress-background` / `--in-progress-border` | `#1E40AF` / `#EDF4FB` / `#C9DDF1` | Informational/in-progress state |
| Neutral status | `--muted-foreground` / `--muted` / `--border-strong` | Inactive or unknown state |
| `--overlay` | `#0B1F338C` | Dialog backdrop |
| `--shadow-color`, `--shadow-elevated-color` | `#0B1F3314`, `#0B1F3324` | Restrained elevation |
| `--map-background` | `#EDF1F5` | Map chrome fallback |

The vector basemap's cartographic land/water/road colors are map data styling, separate from UI/status tokens. Resolved MapLibre paint tokens live only in `components/ui/map-tokens.ts` because MapLibre cannot resolve CSS variables: background #F5F3EE, park #CDE5B5, wood #BDD8AA, grass #D5E8BF, wetland #C9E0CD, residential #EFEDE8, water #A9D5EF, building #E4DFD7, road casing #C9C7C1, road #FFFFFF. Controls and popups use the UI system. Never use a basemap color as a product action/status token.

## Typography, spacing and geometry

Always load **Inter** (English) and **Noto Sans Arabic** (Arabic) through root `next/font`, self-hosted by Next. `--font-ui` and `--font-arabic` select the family. Keep both mounted when changing language; do not load a font only after the switch. Use `font-sans`/inherited typography; no feature font stacks.

| Token / utility | Size | Typical use |
| --- | --- | --- |
| `--type-xs` / `text-xs` | 12px | Metadata, status, table headings |
| `--type-sm` / `text-sm` | 14px | Body, controls, dense operational data |
| `--type-base` / `text-base` | 16px | Section title, mobile text inputs |
| `--type-lg` / `text-lg` | 18px | Dialog title |
| `--type-xl` / `text-xl` | 20px | Shared page heading |
| `--type-2xl` / `text-2xl` | 24px | Existing page headings |
| `--type-3xl` / `text-3xl` | 30px | Focused account/auth headings only |

Weights: normal 400, medium 500, semibold 600, bold 700 (`--weight-*`). Body line height at least 1.4; Arabic paragraphs typically 1.7–1.8. Do not force uppercase/letter-spacing on Arabic. Tabular digits align operational data; date values remain Latin in both locales.

Spacing: quarter-rem base (`--spacing`); `--space-0`, `--space-0-5`, `--space-1`, `--space-1-5`, `--space-2`, `--space-2-5`, `--space-3`, `--space-4`, `--space-5`, `--space-6`, `--space-8`, `--space-10`, `--space-11`, `--space-12`, `--space-16`, `--space-20`, `--space-24` correspond to 0, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 44, 48, 64, 80, 96px. Typical control gap 8–12px, section gap 24px, card inset 20–24px. CSS modules use these variables. Layout dimensions may have named component tokens (e.g. `--size-sidebar` 248px); do not encode random margins to position content.

Additional shared scale values are `--space-9` 36px, `--space-13` 52px and `--space-14` 56px. Named map geometry tokens preserve existing panel/editor widths (320/360px), popup minimum (180px), control offsets (76/108px) and viewport reserves (150/100px); `--size-workspace-name-max` is 288px. These are layout dimensions, not new workflow composition.

Radii: `rounded-sm` 6px, `rounded-md` / `--radius` 8px, `rounded-lg` 10px, `rounded-xl` 12px, `rounded-full` for dots/badges only. Cards use a subtle border, no decorative gradients. Motion uses `--motion-default` 180ms and `--motion-easing`; respect reduced-motion preferences.

## Shared components (`frontend/components/ui`)

| Component | When to use | When not to use |
| --- | --- | --- |
| Button | `primary` amber for one principal action; `secondary` default, `outline` for secondary emphasis, `ghost` for tertiary, `danger`/`destructive` for destructive actions. `asChild` preserves link semantics. Default type is button; legacy `default` aliases primary and `destructive` aliases danger. | Never a div with click handler, white text on amber, or multiple competing primary actions. |
| StatusBadge | One `status-map.ts` for every company, merchant, parcel, driver and invitation state. Caller supplies the localized label as children. Text plus dot; unknown states get neutral. | Never infer permission/transition from tone; never duplicate color mapping in a feature. |
| Card | Bounded content section, inherited surface and spacing. | Do not wrap every element or nest decorative cards. |
| PageHeader | Title, optional hint, one `primaryAction` element and secondary children. | Do not add a second competing page heading or several primary buttons. |
| EmptyState | Title, helpful hint and an authorized action (create, reset filters, return, or refresh). | Never claim a failed fetch is an empty list; never offer an unauthorized creation action. |
| LoadingState | Polite loading announcement and reduced-motion-aware skeleton. | Never a fake successful result or persistent blocking spinner after failure. |
| ErrorState | Explain failure and recovery; optional authorized retry. | Never expose raw infrastructure messages or suggest retrying an uncertain write blindly. |
| ConfirmDialog | Destructive confirmation with explicit verb/object, consequence, cancel first, focus trap/restore, disabled pending actions. | Never for harmless routine actions; do not close/re-enable an unresolved write automatically. |
| Toast | Mutation feedback, polite success/info or alert failure, explicit dismissal. | Never the only place for required form errors; never steal focus or auto-dismiss necessary instructions. |
| Select | Short status/role/action/currency enums. Base UI popup supports keyboard/typeahead, selected label, disabled and required state, hidden form value and reset. | Never existing-record search. Never pair a search input and native select. |
| DropdownMenu | Contextual commands and language choices; use its Radix keyboard/focus and radio selection semantics. | Never use a command menu as a form Select or a searchable record Combobox. |
| Combobox | UX-01 existing-record lookup; draft stays local, commit on selection/clear; debounced, authenticated, tenant-scoped suggestions. | Never navigate or remount on typing, invent results, or replace it with Select. |
| Tabs / TabList / Tab / TabPanel | Related panels with Base UI keyboard activation, selected semantics and panel association. | Never hide unrelated routes behind local tabs; route navigation stays links. |
| Table / TableHead / TableCell | Tabular records, semantic headers, named scroll region, contained overflow and keyboard focus. On detail pages, a short record table (about five columns or fewer, e.g. subscription limits and payments) renders as stacked cards below `sm` (390px): one card per row with labelled `dt`/`dd` values and the row menu at the end, from the same data. List pages keep the scroll region by default; at 390px a list table may instead use the same stacked-cards pattern (one labelled card per row, row actions at the end), and stacked cards are the default for platform console lists (e.g. the audit log). | Never use tables for page layout or let dense columns overflow the whole page. |
| Input / Label | Labeled external input with visible focus, invalid state and field help. | Never placeholders instead of labels or localized date strings in API payloads. |
| DatePicker / TimePicker / DateTimePicker / DateRangePicker (`date-picker.tsx`; `LocalizedDateInput` wraps them) | Every date, time, date-time and from/to field. Date: calendar popover plus dd/MM/yyyy typing (OD-21). Time: 15-minute list plus typing, 12-hour with AM/PM or ص/م, Latin digits. Date-time is two aligned controls of the same height, side by side when there is room and stacked otherwise; it submits one exact Asia/Hebron instant (OD-34). Range: one field with presets. Localized placeholders ("Pick a date" / "اختر التاريخ", "Pick a time" / "اختر الوقت"); the format is described for screen readers. ✕ clear, min/max, and own validation messages: invalid date or time, a time without a date, a date without a time, an end before its start. | Never native date/time inputs, raw format strings as placeholders, icons over text, a second date library, browser-local "today", or localized strings in payloads. |
| Breadcrumb (`breadcrumb.tsx`) | Location on detail, create and edit pages: links to ancestors, the current page as plain text with `aria-current="page"`, inside `nav` labelled "Breadcrumb" / "مسار التنقل". Separator is a direction-aware chevron (mirrors in RTL) hidden from screen readers. Long last items truncate with the full text available. Replaces "Back" links on these pages. | Never a second page title, a tab bar, or the only route to a page; never on top-level list pages. |
| Stepper (`stepper.tsx`) | Read-only progress through an approved, ordered set of stages (parcel: OD-35 Intake → Delivery → Closed, with Returns shown in place of Delivery when the parcel is in a return stage). Ordered list; each step has text plus a state (done, current, upcoming) not conveyed by color alone; the current step has `aria-current="step"`. Horizontal when it fits, vertical at narrow widths; no horizontal page overflow. | Never clickable navigation, never a transition control, never inventing stages or states the server did not report. |
| StickySummary (`sticky-summary.tsx`) | Live computed values a long form depends on (parcel: server quote delivery fee, customer total, merchant net). Sticky beside the form on wide screens and docked at the bottom on narrow screens, above the form actions. Polite live region; shows loading, unavailable/retry and stale states; values come only from the server response. | Never a client-calculated price, never hides required errors or form actions, never a second primary button. |
| SummaryCard (`summary-card.tsx`) | A key fact a detail page shows at a glance above its sections (e.g. platform company: status since, plan and end date, worst usage, registration date): a short label, one prominent value and an optional one-line detail. Cards sit in a responsive grid (four across on desktop, one column at 390px). Uses the Card surface, `text-muted-foreground` labels and `text-brand-navy` values; optional `tone` (success, warning, danger, info, neutral) adds the matching StatusBadge semantic colour to the detail text only. | Never a link or button styled as a card, a second page title, decorative colour, or a value the server did not report. |
| UsageMeter (`usage-meter.tsx`) | Aggregate usage against a limit (OD-73): label, `used / limit` in `tabular-nums` Latin digits, a progress bar and a short status text. Tone comes from the shared rule: below 80% neutral, ≥80% warning ("Near limit" / "قريب من الحد"), ≥100% danger ("At or over limit" / "وصل إلى الحد أو تجاوزه"); the text is always shown, never colour alone. An unlimited limit shows "Unlimited" and no bar. The bar is `role="meter"` with min/max/now and an accessible name; the fill uses existing tokens only (`bg-brand-navy` below 80%, `bg-warning` near limit, `bg-danger-foreground` at or over limit) on a `bg-border` track and are capped at 100% width. | Never for money, never per-customer or per-record detail (BR-049), never an enforcement control. |
| SubscriptionBanner (`components/layout/subscription-banner.tsx`, OD-98) | One full-width strip directly under the company app header while the company subscription is in GRACE or READ_ONLY (OD-17, OD-95). GRACE uses the warning tone (`bg-warning-background`, `border-warning-border`, `text-warning`): everything still works, with the date read-only starts. READ_ONLY uses the danger tone (`bg-danger-background`, `border-danger-border`, `text-danger-foreground`): what still works, what is blocked, and whom to contact — the Fleetora platform team for company users; the company, with no plan details, for merchant users (OD-91). Icon plus text, never colour alone; `role="status"` (polite); not dismissible; wraps at 390px; logical spacing; AR/EN copy; dd/MM/yyyy Latin dates. | Never for other alerts, never a modal or toast, never hides content or navigation, never shown while ACTIVE. |

Feature adapters may preserve existing data/error contracts and localization while composing these primitives. They must not define alternative palettes or date formatters. D1 does not change permissions, endpoints or workflow semantics.

### StatusBadge map

All tone values live in `components/ui/status-map.ts`; `StatusBadge` alone maps tones to semantic CSS classes. New statuses must be reviewed here first. Neutral fallback displays supplied text and never invents a domain state.

| Tone | Status keys |
| --- | --- |
| Success | ACTIVE, APPROVED, ACCEPTED, DELIVERED, PAID, RETURNED_TO_MERCHANT, COMPLETED, VERIFIED_DELIVERY, VERIFIED_RETURN_HANDOFF, RECEIVED (pickup), RECORDED (platform payment) |
| Warning | PENDING, INVITED, ON_BREAK, EXPIRED, ON_HOLD, RESCHEDULED, HIGH, RETURN_IN_PROGRESS, RETURNED, RETURNED_TO_WAREHOUSE, GRACE, REQUESTED, PROPOSED (pickup), ENDING_SOON (subscription, OD-78) |
| Danger | SUSPENDED, REJECTED, FAILED, FAILED_DELIVERY, CANCELLED, REVOKED, URGENT, DAMAGED, ACCESS_REVOKED, READ_ONLY (subscription, OD-95) |
| Info | RECEIVED_FROM_MERCHANT, AT_WAREHOUSE, ASSIGNED, OUT_FOR_DELIVERY, PICKED_UP, READY_FOR_DISPATCH, FINALIZED, ISSUED, CONFIRMED (pickup) |
| Neutral | OFFLINE, INACTIVE, DRAFT, CREATED, NORMAL, USED, OFFBOARDED, NONE, ARCHIVED, ENDED (subscription, OD-78), VOIDED (platform payment); unknown keys |

## List page pattern

Derived from the Parcels list (`features/operations/components/parcels-list.tsx`, `parcel-status-tabs.tsx`). Every company record list (parcels, pickups, merchant requests, merchants, drivers, and later lists) follows it. Presentation only: which records, counts and actions exist stays a server decision.

- **Header.** PageHeader with the page title, at most one amber primary action (create, only when the role may create) and exactly **one** Refresh control for the whole page. Sections inside the page never add their own refresh.
- **Status tabs.** "All" plus the approved status groups for that record type, each with a count pill (`tabular-nums`, Latin digits) from a server count read using the same filters as the list. Counts are omitted while loading, never guessed. Tabs use `aria-pressed`, never scroll horizontally, and wrap into a grid at 390px. A tab grouping is a product decision recorded in DECISIONS.md; never invent one.
- **Search.** One labelled search field, results update as you type (UX-01): about 250 ms debounce, server-side, tenant-scoped, Arabic-normalized. No separate Search button; Enter applies immediately. Typing never changes the URL, navigates or remounts the field; a deep-linked `?search=` only seeds it. A new search returns to page 1.
- **Filters.** Tabs, record Comboboxes, enums and date ranges apply on change (no Apply button) and are written to the URL so the view is shareable and Back works. Advanced filters sit in a collapsible section that opens when one is active. "Clear filters" appears only when something is filtered.
- **Rows.** The whole row (or card) opens the record; the record's name is also a real link for keyboard and new-tab use. Clicks on links, buttons, checkboxes and menu items inside the row do not open it. Row actions sit in a `⋯` DropdownMenu with an accessible name naming the record, and list only actions the server reported as allowed for this row and role; no menu when none are allowed. A primary row button appears only when the record's status allows that step; closed records are view only.
- **Columns.** Show human names (merchant, driver, recipient), never internal ids or id fragments. Status uses StatusBadge with a localized label. Money uses the shared money formatter: number then symbol, e.g. "20 ₪" (company currency, OD-02). Phones use one shared display formatter in `bdi dir="ltr"`. Record age uses `formatRelativeAge` with the absolute `formatDateTime` value in the `time` tooltip (OD-21/OD-29); other compact date forms need an owner decision first.
- **States.** LoadingState while reading; ErrorState with retry on failure (never shown as empty). EmptyState has a title, a hint and **one** action: Clear filters (or "Show all") when filtered, otherwise the create action if the role may create, otherwise Refresh; when the EmptyState offers Refresh, the header Refresh is hidden so the page still has one. No pagination bar when the list is empty or fits one page.
- **Pagination.** "Showing x–y of total" when the server returns a total; Previous/Next otherwise. Page changes keep filters in the URL.
- **Long forms.** Create/edit forms with more than one logical group are full pages (`/new`, `/[id]/edit`) with Breadcrumb, titled sections and sticky form actions, not dialogs (precedent: parcel form, OD-36). Short single-purpose actions stay in dialogs; a dialog has one close control (✕ or Cancel per the dialog's footer convention, not both doing the same thing twice).
- **Addresses.** City/town is the shared locality Combobox (OD-25 list) plus the map pin, area/street and landmark fields, reusing the headquarters/parcel address components (`parcel-address-fields.tsx`, HQ location dialog). Raw latitude/longitude never appear as primary fields; manual coordinates stay in the collapsible section.
- **Help text.** Fee, policy and other commercial fields carry a one-line helper (`aria-describedby`) explaining the effect in plain AR/EN, e.g. who pays and when it is charged.
- **Verification.** AR/EN, desktop and 390px, keyboard row opening and menu access, role visibility of actions and columns, and that tab counts match the filtered list.

## Shell and responsive behavior

Navy sidebar and header. Active navigation uses navy hover background, readable white label and amber logical-start indicator. Muted navy text uses `--sidebar-muted`. Scrollable navigation must expose an overflow hint (scroll shadows and scrollbar), retain access to account controls and reveal the current route. At mobile sizes use the existing modal navigation with close button, Escape, focus containment and restored trigger focus. Keep language switching in the header. Under [OD-24](DECISIONS.md), company logout appears only in the sidebar user section (inside mobile navigation on phones); platform logout appears only in the header user menu. The platform console shares tokens and localizes its badge: **منصة Fleetora** / **Fleetora Platform**. Its Overview / Companies / Plans / Team links use the same active indicator; identity/role boundaries remain unchanged. The user menu shows the current name and role with keyboard access and restored trigger focus.

Every dropdown, Select, Combobox and filter popup has a maximum height with inner scrolling, so long lists never extend past the viewport or scroll the page. At **390px** these popups open as a bottom sheet: full width, anchored to the bottom, with a visible title, close control, focus containment, Escape to close and restored trigger focus. Verify English/LTR and Arabic/RTL on desktop and **390px**. Use logical start/end and inline/block spacing. Keep record names wrapping, forms usable and touch targets at least 40px (prefer 44px). Tables scroll within their named region. Never solve overflow by hiding essential content.

The header company chip keeps company context visible: amber initials avatar, company name and a "city · status badge" line. On desktop the full name shows, wrapping as needed. At 390px it may truncate, with the full name in its tooltip and inside the chip menu. Never put the name in a scroll box. For company administrators the chip opens a menu with Company settings and Headquarters; other roles see the chip without a menu. At narrow widths the language control shows `EN` / `ع`; wider headers show the globe and full language name. Its accessible name and menu remain localized. PageHeader uses `h2` beneath the company shell's `h1`; standalone platform pages opt into `as="h1"`.

Maps follow [OD-23](DECISIONS.md) for headquarters/Palestine framing and permitted labels, across previews and full maps. Transform vector styles before first render, including configured providers; keep attribution and settlement/street labels. Remove unknown text-label schemas; raster styles with baked names cannot be filtered and must show the explicit unavailable state. Reserve a separate left rail for zoom/fullscreen controls and a wrapping action stack outside it in both directions. Keep reconnect in that action stack. A loaded fleet with zero drivers has a neutral state without disconnection chips or banners; genuine access and availability errors remain visible. When headquarters is missing, show one primary action with a short hint explaining map centering and future pricing. The hint does not enable pricing behavior. Headquarters is set in one dialog ([OD-25](DECISIONS.md)). It contains a town-search Combobox, a fixed centre pin over a pannable map with the nearest listed town under the pin, and "Use my current location" with ± accuracy (plus a low-accuracy hint on desktop). Address fields are city/town, area/street and landmark. Manual coordinates sit in a collapsible section: text inputs, `inputmode=decimal`, LTR, no spinners, rounded to 6 decimals. Footer: amber Save location and secondary Cancel. Closing with unsaved changes asks for confirmation. On mobile the dialog is a full-screen sheet. Company settings shows a small static map card with Edit.

### Platform Admin Overview (UI-00, OD-22, OD-24, OD-59)

The Platform Admin shell uses one fluid 96rem (1536px) maximum container for the header and content, with 16px, 24px and 32px responsive gutters. The 64px header keeps the brand, centered desktop navigation and language/account controls in one row. Show the account name within available width and retain the full name in its menu. The mobile drawer and navigation links keep their existing behavior.

The Overview can use the existing 30px type token for its page title on wide screens (24px on mobile) and metric values. Use 18px semibold section headings and 14–16px readable labels, records and secondary text, with extra leading for Arabic headings and multi-line text. The five metrics sit on one divided surface with equal cells, one tier of numbers and restrained 16px icons on 32px semantic surfaces. Narrow screens use five equal rows. Semantic color stays on the icons and surfaces, with navy numbers and explicit labels.

Use a compact full-width attention strip. The confirmed all-clear state has one icon and one message. Recent companies uses an integrated table heading and a keyboard-operable company link with name-derived initials. Below the small breakpoint the same records use a labelled plan, status and date in a stacked list. On wide screens the table and recent access feed use a two-to-one layout and align at the top. The activity feed uses event-type icons and localized timestamps, with panels sized to their content. Reuse the shared neutral, semantic and focus tokens.

Platform Overview analytics sit between the attention strip and recent records. Match the existing 2:1 desktop grid, align chart headings, and stack panels at narrower widths. Use solid navy registration bars, subtle token gridlines, and amber with a text label for the current partial month. Assigned plan segments use the existing chart colors, with explicit localized names, counts and rounded shares in the legend. A compact zero state replaces an empty donut. Provide a textual alternative, keyboard access to data details and reduced-motion behavior. Keep chart errors separate from dashboard data and from the other chart.

### DatePicker and TimePicker (OD-21, OD-29, OD-34)

One shared set in `components/ui/date-picker.tsx` serves every date and time field; features never build their own.

- **Opening.** On desktop, clicking the field or tabbing into it opens a non-modal popover anchored to it. Focus stays in the field so typing continues. ArrowDown moves into the popup, and Escape closes it and returns focus. Programmatic focus, such as after an invalid submit, never opens it. At 390px the calendar button or clock button opens a bottom sheet; typing in the field stays available.
- **Layout.** Fields are 40px high like other inputs. The clear (✕) and open buttons sit at the locale's end side (right in EN, left in AR), with matching padding so text never runs under an icon. Values (digits, times) render LTR and align with the label side. An empty field shows its localized placeholder in the page direction.
- **Calendar.** The week starts on Saturday. Month and weekday names follow the locale, digits are always Latin, and RTL mirrors navigation. "Today" and the presets use the Asia/Hebron date (OD-29). The selected day uses navy with white text, a range middle uses `--primary-subtle`, and today is outlined. Amber is never used inside the calendar. Days outside min/max are disabled.
- **Time.** A 15-minute list from 12:00 AM shows 12-hour times with AM/PM or ص/م; typing also accepts 24-hour HH:mm. Date-time values are Asia/Hebron wall time submitted as exact instants (OD-34). A window end must be after its start.
- **Keyboard.** Calendar: arrows, Home/End, PageUp/PageDown, Enter. Time list: ArrowUp/ArrowDown, PageUp/PageDown, Home/End, Enter. Every control has a localized accessible name; the time half is named "Time for {label}" / "وقت: {label}".

### Settings page patterns (OD-211..OD-216)

Used first by Company settings (`/app/settings`). All values are existing tokens; no new colors.

- **SectionNav** (`components/ui/section-nav.tsx`). A list of sections that scrolls to a card of the same page, not a route (the Tabs rule "never hide unrelated routes" still holds, because every section is on the page). From 768px it is a sticky vertical list, 14rem wide, at the layout start: items are 40px high, the current one has `--primary-subtle` background, navy text and a 2px amber logical-start indicator, hover uses `--primary-subtle`. Below 768px it becomes the shared `Tabs` with one visible panel per section and a horizontally scrollable `TabList`. The current section lives in the URL hash (for example `#headquarters`), so deep links keep working. Items expose `aria-current="true"`; the focus ring is `--ring`.
- **SettingsCard** (a `Card` with a heading). Each section is one `Card` with an `h2` (navy, 16px semibold, optional 20px icon), a one-line hint in `--muted-foreground`, then its content. Read-only facts use a `dl`. Cards do not nest.
- **StickySaveBar** (`components/ui/sticky-save-bar.tsx`). Appears only while a form has unsaved changes, docked to the bottom of the content area with `--surface`, a top border and the elevated shadow; at 390px it spans the width and clears the safe area. At the start it says "You have unsaved changes" with a dot icon (never color alone); at the end are **Discard** (outline) and one amber **Save** primary button. It is a `region` labelled with the same text, announces politely when it appears, disables both buttons while saving, and shows a save failure as text inside the bar. It never replaces field-level errors.
- **Leave guard.** While the bar is shown, closing or reloading the tab uses the browser's `beforeunload` prompt and following an in-app link opens a `ConfirmDialog` with "Keep editing" first and "Discard changes" as the destructive verb.
- **CompanyLogo** (`components/shared/company-logo.tsx`). A square image with rounded corners (`rounded-lg`), a `--border` outline and `object-cover`; sizes 32px, 36px (the round header chip), 40px and 72px (page header; 96px in the Branding preview). Without a logo it shows the company initials on the same amber `rounded-lg` tile; the header chip keeps its round avatar through the `circle` shape. The initials stay visible until the image has loaded and return if it fails to load, so a missing file never shows a broken-image icon. The image is decorative (`alt=""`) because the company name is always next to it. It is never mirrored in RTL.
- **Logo upload.** A visible "Upload logo" / "Replace logo" button (keyboard reachable, 44px target) with the allowed types, the 1 MB limit and the 128 to 2048 px range written as text. Choosing a file opens a native `dialog` with a square crop (drag, arrow keys, a zoom slider with zoom buttons) and a live preview at the 72px header size and the 36px round chip size. The cropped square is what is uploaded; the server decides what is stored. Errors name the problem (type, size, dimensions, damaged, too many changes, read-only) in the page language. Removing a logo uses `ConfirmDialog` with the verb "Remove logo".
- **Header (settings).** Logo (72px), company name as an `h2` under the shell page title (the shell owns the only `h1`), a `StatusBadge` for the company status and the plan name as plain text, wrapping at 390px.

## Copy and RTL

Buttons use **verb + object** where the object is not already unambiguous: Create company, Save parcel, Revoke invitation. Destructive confirmation names the record and consequence. Errors explain **what happened + what to do**; uncertain writes require checking the record before retry. Empty states explain the absence and offer an authorized action. Use existing AR/EN translation conventions, no technical implementation details or invented operational facts.

Direction follows the root locale. Use start/end alignment and logical margins/padding. Do not mirror logos or numeric/date sequences. Isolate mixed identifiers/phones with `bdi`/LTR. Keep date input order LTR and labels/help localized. Ensure icon-only controls have accessible names in both languages.

## Dates and times (OD-21)

Use `lib/date-time.ts`: `formatDate`, `formatTime`, `formatDateTime`, `parseDateInput`. **dd/MM/yyyy**, Gregorian calendar, **Latin 0–9 in both languages**; **12-hour** time with **AM/PM** in English and **ص/م** in Arabic. Example: `28/11/2026, 1:05 PM` / `28/11/2026, 1:05 م`. Inputs display the same order/periods and submit ISO date/local-datetime values; Arabic/Persian digit input is normalized to Latin. Reject impossible dates rather than rolling into another month. Missing/invalid display values use `—`.

Preserve the existing time-zone contract. Pass the API's explicit zone where available (e.g. dashboard); otherwise use the existing browser-local zone. A date-only calendar value never shifts with timezone. Relative freshness labels remain relative; absolute timestamps and tooltips use the shared formatter. Never implement a feature-local `Intl.DateTimeFormat` or locale date conversion. (Web only: mobile apps always show Asia/Hebron per OD-124 and format money per OD-123; see DESIGN_SYSTEM_MOBILE.md.)

## Accessibility and verification

Tracking identifiers follow [OD-27](DECISIONS.md). Web display uses `lib/tracking-number.ts`; merchant text display uses `core/formatting/value_format.dart` (until the merchant app adopts `fleetora_core`; apps on `fleetora_core` use its `trackingNumberText`, with dates per OD-124 and money per OD-123). Keep the raw string for API/storage, identifiers and existing QR/PDF paths. Present numeric tracking text in LTR isolation; legacy references retain their original text. Parcel Combobox offers an explicit tracking-only mode for manual checksum feedback while retaining its single input and explicit record selection (UX-01). General recipient-name/phone search must not be rejected by tracking checksum validation. Use localized inline/constraint messages, never native validation bubbles or auto-selection for suffix matches.

WCAG AA: text contrast **4.5:1** (large text **3:1**), meaningful control boundaries/focus indicators **3:1**. Check actual computed foreground/background combinations, including hover and inverse header controls. All semantic badges use dark text on a soft background. Amber action text must remain navy in every state. Use a visible 2px focus ring with offset, including keyboard navigation, dialogs, selects, tabs and scrollable tables; never remove focus without a replacement. Status must have text, not color alone. Associate labels, errors and hints. Every form is `noValidate`: Fleetora's own localized field messages replace native browser validation bubbles. The shared `FormValidationGuard` shows them for constraint attributes; a form with its own field messages opts out with `data-validation="custom"`. Keep `required` and other constraints, `aria-invalid`/`aria-describedby` and submission contracts, and focus the first invalid field. Dialogs trap focus, cancel safely and return focus; pending actions prevent duplicates. Respect reduced motion.

Required D1 evidence: browser + harness + action suites, typecheck and lint; actual AR/EN desktop/390px screenshots **only under `.task-work/`**. Mock-backed browser checks prove frontend behavior, not live backend integration. Record code/test coverage in TRACEABILITY.md and distinguish any unverified condition.
