/// Shared Fleetora client infrastructure. See docs/product/SHARED_PACKAGE.md.
///
/// This barrel is the only public entry point; everything else is under lib/src.
library;

export 'src/authentication/session_controller.dart' show SessionControllerBase;
export 'src/authentication/token_store.dart' show TokenStore, DeviceTokenStore;
export 'src/config/app_config.dart' show AppConfig;
export 'src/errors/api_failure.dart' show ApiFailure, FailureKind;
export 'src/formatting/date_time.dart'
    show
        businessTimeZone,
        businessDateOf,
        addCalendarDays,
        formatDate,
        formatTime,
        formatDateTime,
        formatIsoDateTime,
        formatIsoDate,
        formatClock;
export 'src/formatting/money.dart' show formatMoney, currencyPrecision;
export 'src/formatting/phone.dart'
    show normalizeMobilePhone, formatPhoneDisplay;
export 'src/formatting/tracking_number.dart' show trackingNumberText;
export 'src/location/geo_pin.dart' show GeoPin;
export 'src/location/pin_preview.dart' show PinPreview, PinMarker;
export 'src/location/pin_picker.dart'
    show PinField, PinPickerLabels, pickLocation;
export 'src/networking/api_client.dart'
    show ApiClient, SessionEndReason, objectJson;
export 'src/networking/auth_paths.dart' show AuthPaths, CredentialKind;
export 'src/networking/tokens.dart' show Tokens;
export 'src/status/status.dart'
    show StatusTone, statusTones, statusTone, ShipmentStatus, ShipmentPriority;
export 'src/theme/fleetora_colors.dart' show FleetoraColors, ToneColors;
export 'src/theme/contrast.dart' show contrastRatio;
export 'src/theme/fleetora_theme.dart' show FleetoraTheme;
export 'src/theme/fleetora_typography.dart'
    show FleetoraTypography, FleetoraMotion, FleetoraRadius;
export 'src/widgets/action_bar.dart'
    show ActionBar, ActionSpec, ConfirmationSpec;
export 'src/widgets/confirm_dialog.dart' show showConfirmDialog;
export 'src/widgets/connection_banner.dart'
    show ConnectionBanner, ConnectionBannerLabels, SyncStatus;
export 'src/widgets/fleetora_button.dart'
    show FleetoraButton, FleetoraButtonVariant;
export 'src/widgets/state_views.dart'
    show StateAction, LoadingState, EmptyState, ErrorState;
export 'src/widgets/status_badge.dart' show StatusBadge;
export 'src/widgets/toast.dart' show showToast;
