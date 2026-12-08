import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_ar.dart';
import 'app_localizations_en.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'generated/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
    : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations)!;
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
        delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('ar'),
    Locale('en'),
  ];

  /// Localized app copy and server status labels.
  ///
  /// In en, this message translates to:
  /// **'{key, select, appName{Fleetora Driver} configuration{The app is not configured correctly. Check API_BASE_URL (HTTPS in release builds) and DRIVER_TASKS_SOURCE.} loading{Loading…} retry{Try again} language{العربية} signOut{Log out} nav_tasks{Tasks} nav_profile{Profile} notFoundPage{Page not found} sessionEnded{Your session ended, please sign in again} suspendedBanner{Your account is suspended. You can view your tasks but cannot act on them. Contact your company.} offboardedTitle{Your account is no longer active} offboardedBody{Your company has ended your work as a driver, so the app is closed for this account. Contact your company if you think this is a mistake.} error_network{Cannot reach the server. Check your connection and try again.} error_invalidCredentials{The phone number or password is incorrect.} error_invalidPhone{Enter a valid phone number, for example 059 123 4567.} error_rateLimited{Too many attempts. Try again in SECONDS seconds.} error_rateLimitedLater{Too many attempts. Try again later.} error_driverOffboarded{Your account is no longer active. Contact your company.} error_driverSuspended{Your account is suspended. Contact your company.} error_driverOnly{This account cannot use the driver app.} error_companyUnavailable{The company cannot accept this change right now — please contact the company.} error_parcelNotFound{This parcel is not assigned to you.} error_revisionConflict{This parcel changed. Reload it and try again.} error_invalidTransition{This action is not allowed for the parcel\'\'s current status.} error_codRequired{This parcel has an amount to collect and cannot be delivered from this app version.} error_validation{Some details are not valid. Check them and try again.} error_forbidden{You do not have access to this.} error_notFound{Not found.} error_conflict{This changed in the meantime. Reload and try again.} error_server{Something went wrong on the server. Try again.} error_sessionChanged{Your session changed. Try again.} refresh{Refresh} close{Close} login_title{Driver sign in} login_phone{Phone number} login_password{Password} login_showPassword{Show password} login_hidePassword{Hide password} login_submit{Sign in} login_phoneRequired{Enter your phone number.} login_passwordRequired{Enter your password.} login_activateLink{First time? How to activate your account} activation_title{Activate your account} activation_step1{Your company sends you an invitation link by SMS or WhatsApp.} activation_step2{Open the link in your phone\'\'s browser and choose a password (at least 6 characters with one capital letter).} activation_step3{Come back to this app and sign in with your phone number and the new password.} activation_expiry{The link works for 48 hours and only once. If it expired or does not work, ask your company to send a new one.} activation_back{Back to sign in} profile_title{Profile} profile_name{Name} profile_phone{Phone number} profile_status{Account status} profile_active{Active} profile_suspended{Suspended} tasks_title{My tasks} tasks_empty{No tasks assigned to you right now.} tasks_sample{Sample data — not real tasks.} tasks_cod{COD} tasks_scheduled{Scheduled} status_ASSIGNED{Assigned to driver} status_OUT_FOR_DELIVERY{Out for delivery} status_FAILED_DELIVERY{Delivery failed} priority_HIGH{High} priority_URGENT{Urgent} tasks_tracking{Tracking number} tasks_loading{Loading your tasks…} tasks_filter_ALL{All} tasks_filterLabel{Filter tasks by status} tasks_emptyFiltered{No tasks with this status right now.} tasks_showAll{Show all} tasks_updated{Last updated: TIME} tasks_loadingMore{Loading more tasks…} details_title{Task details} details_loading{Loading the task…} details_recipient{Recipient} details_recipientName{Recipient name} details_phone{Recipient phone} details_secondaryPhone{Secondary phone} details_call{Call PHONE} details_callFailed{Cannot open the phone app.} details_address{Address} details_locality{City or town} details_area{Area or street} details_landmark{Landmark} details_map{Delivery location map} details_noPin{The delivery location is not pinned on the map.} details_parcel{Parcel} details_merchant{Merchant} details_pieces{Pieces} details_weight{Weight (kg)} details_description{Description} details_instructions{Delivery instructions} details_customerNotes{Customer notes} details_nothingToCollect{Nothing to collect.} details_attempts{Delivery attempts} details_noAttempts{No delivery attempts yet.} attempt_FAILED{Delivery failed} attempt_DELIVERED{Delivered} attempt_other{Attempt} reason_CUSTOMER_UNREACHABLE{Customer unreachable} reason_CUSTOMER_NOT_AVAILABLE{Customer not available} reason_CUSTOMER_REFUSED{Customer refused the parcel} reason_CUSTOMER_REQUESTED_RESCHEDULE{Customer asked for another time} reason_WRONG_ADDRESS{Wrong address} reason_ADDRESS_INACCESSIBLE{Address not accessible} reason_COD_NOT_AVAILABLE{Customer cannot pay the amount} reason_DAMAGED{Parcel damaged} reason_OTHER{Other} reason_UNREACHABLE{Customer unreachable} reason_CUSTOMER_CANCELLED{Customer cancellation} reason_ATTEMPTS_EXHAUSTED{Attempts exhausted} reason_MERCHANT_REQUESTED{Merchant requested return} reason_unknown{Reason not specified} other{Not available}}'**
  String text(String key);
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) =>
      <String>['ar', 'en'].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'ar':
      return AppLocalizationsAr();
    case 'en':
      return AppLocalizationsEn();
  }

  throw FlutterError(
    'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
    'an issue with the localizations generation tool. Please file an issue '
    'on GitHub with a reproducible sample app and the gen-l10n configuration '
    'that was used.',
  );
}
