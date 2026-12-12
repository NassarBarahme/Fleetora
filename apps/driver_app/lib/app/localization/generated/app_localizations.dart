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
  /// **'{key, select, appName{Fleetora Driver} configuration{This copy of the app is missing its server settings, so it cannot connect. Install the version of the app your company gave you.} configurationTitle{The app is not set up yet} configurationDeveloperHint{For developers: set API_BASE_URL (HTTPS outside debug builds) and DRIVER_TASKS_SOURCE in config/<flavor>.json.} loading{Loading…} retry{Try again} language{العربية} signOut{Log out} nav_tasks{Tasks} nav_history{History} nav_profile{Profile} notFoundPage{Page not found} sessionEnded{Your session ended, please sign in again} suspendedBanner{Your account is suspended. You can view your tasks but cannot act on them. Contact your company.} offboardedTitle{Your account is no longer active} offboardedBody{Your company has ended your work as a driver, so the app is closed for this account. Contact your company if you think this is a mistake.} error_network{Cannot reach the server. Check your connection and try again.} connection_offline{No connection. Showing what was loaded last; actions need the connection.} connection_syncing{Reconnecting…} error_invalidCredentials{The phone number or password is incorrect.} error_invalidPhone{Enter a valid phone number, for example 059 123 4567.} error_rateLimited{Too many attempts. Try again in SECONDS seconds.} error_rateLimitedLater{Too many attempts. Try again later.} error_driverOffboarded{Your account is no longer active. Contact your company.} error_driverSuspended{Your account is suspended. Contact your company.} error_driverOnly{This account cannot use the driver app.} error_companyUnavailable{The company cannot accept this change right now — please contact the company.} error_parcelNotFound{This parcel is not assigned to you.} error_revisionConflict{This parcel changed. Reload it and try again.} error_invalidTransition{This action is not allowed for the parcel\'\'s current status.} error_codNotEnabled{Cash delivery isn’t enabled for your company yet. Contact your company.} error_validation{Some details are not valid. Check them and try again.} error_forbidden{You do not have access to this.} error_notFound{Not found.} error_conflict{This changed in the meantime. Reload and try again.} error_server{Something went wrong on the server. Try again.} error_sessionChanged{Your session changed. Try again.} refresh{Refresh} close{Close} cancel{Cancel} nav_home{Home} nav_account{Account} connection_offlineShort{No connection. Showing what was loaded last.} login_title{Driver sign in} login_phone{Phone number} login_password{Password} login_showPassword{Show password} login_hidePassword{Hide password} login_submit{Sign in} login_phoneRequired{Enter your phone number.} login_passwordRequired{Enter your password.} login_activateLink{First time? How to activate your account} activation_title{Activate your account} activation_step1{Your company sends you an invitation link by SMS or WhatsApp.} activation_step2{Open the link in your phone\'\'s browser and choose a password (at least 6 characters with one capital letter).} activation_step3{Come back to this app and sign in with your phone number and the new password.} activation_expiry{The link works for 48 hours and only once. If it expired or does not work, ask your company to send a new one.} activation_back{Back to sign in} custody_title{Receive parcels} custody_stripOne{1 parcel waiting for you to receive} custody_stripMany{COUNT parcels waiting for you to receive} custody_numberHint{544 860 4107} custody_add{Add} custody_digits{COUNT of 10 digits} custody_invalid{This tracking number is not valid. Check the digits.} custody_ready{The number is valid. Tap Add.} custody_legacyIncomplete{Type the rest of the number.} custody_duplicate{This number is already in the list.} custody_keyboardLetters{Letters keyboard, for numbers that start with FL-} custody_keyboardDigits{Number keyboard} custody_pending{Waiting for receipt} custody_selectAll{Select all} custody_selected{Selected: COUNT of TOTAL} custody_confirm{Confirm receipt (COUNT)} custody_confirmTitle{Confirm receipt} custody_confirmConsequence{You confirm you physically received these parcels (COUNT). They become your custody.} custody_noneSelected{Select at least one parcel.} custody_manual{Added by hand} custody_remove{Remove number} custody_empty{No parcels are waiting for you.} custody_emptyHint{You can still add a tracking number.} custody_loading{Loading parcels…} custody_summary{Confirmed: CONFIRMED. Not confirmed: FAILED.} custody_done{Receipt confirmed for COUNT parcels.} custody_failedRequest{Nothing was saved. The parcels stay selected so you can try again.} custody_resultLabel{Result: RESULT} custody_result_CONFIRMED{Receipt confirmed} custody_result_ALREADY_CONFIRMED{Already confirmed} custody_result_NOT_FOUND_OR_NOT_YOURS{Not found, or not your parcel} custody_result_INVALID_NUMBER{Not a valid tracking number} custody_result_NOT_READY{Can\'\'t be received in its current status} custody_result_REVISION_CONFLICT{The parcel changed. Try again} custody_required{Confirm receipt of this parcel first} custody_requiredBody{Confirm that you received the parcel, then start the delivery.} custody_receive{Receive parcel} custody_scan{Scan code} custody_pieces{Pieces: COUNT} history_title{History} history_summaryTitle{Today} history_delivered{Delivered} history_failed{Failed} history_collected{Collected today} history_expected{Still to collect} history_summaryError{Couldn\'\'t load today\'\'s summary.} history_summaryLoading{Loading today\'\'s summary…} history_rangeLabel{Period} history_range_today{Today} history_range_week{7 days} history_range_month{30 days} history_statusLabel{Outcome} history_tab_ALL{All} history_tab_DELIVERED{Delivered} history_tab_FAILED_DELIVERY{Failed} history_searchOpen{Search history} history_searchClose{Close search} history_searchLabel{Search history} history_searchHint{Name, tracking number or area} history_empty{No finished tasks in this period.} history_emptyHint{Tasks you deliver or mark as failed appear here.} history_searchEmpty{No finished tasks match your search.} history_loading{Loading your history…} history_loadingMore{Loading more…} history_today{Today · DATE} history_yesterday{Yesterday · DATE} history_collectedPill{Collected AMOUNT} history_notCollected{Not collected} history_finishedAt{Finished at} history_readOnly{Read only: this task is finished.} history_outcome{Outcome} history_reason{Reason} history_toCollect{Amount to collect} history_collectedAmount{Collected} history_notAvailable{These details are no longer available. Go back to History.} history_back{Back to History} update_title{App update required} update_body{This version is no longer supported. Install the latest build of the app or contact your company.} update_installed{Installed version} update_required{Required version} update_store{Update the app} home_greetingMorning{Good morning, NAME} home_greetingEvening{Good evening, NAME} home_today{Today} home_progress{DONE of TOTAL done} home_noTasksToday{No tasks today} home_codLine{Collected COLLECTED · Left OPEN} home_locationLive{Live} home_locationOff{Off} home_locationUnknown{Unknown} home_locationLabel{Location sharing: STATE} home_locationLost{Connection lost; sharing stays on.} home_locationHint{Opens location sharing details} home_nextParcel{Next parcel} home_upcoming{Up next} home_seeAll{See all} home_receive{Receive parcels} home_emptyTitle{No parcels are assigned to you right now} home_emptyHint{Parcels show here when your company assigns them to you. Pull down to refresh.} sharing_on{Location sharing: on} sharing_off{Location sharing: off} sharing_onBody{Your company admin sees your latest location while sharing is on.} sharing_offBody{Your location is not being sent.} sharing_start{Share my location} sharing_stop{Stop sharing location} sharing_stopShort{Stop} sharing_suspendedReason{Your account is suspended, so you cannot start sharing your location.} sharing_openSettings{Open settings} sharing_notificationsOff{Notifications are off, so you won’t see the sharing notification. Sharing still works.} sharing_access_serviceDisabled{Location is turned off on this phone. Turn it on and try again.} sharing_access_denied{You didn’t allow location access, so sharing didn’t start.} sharing_access_deniedForever{Location access is blocked. Allow it in the app settings.} sharing_endedServer{Location sharing stopped. Start it again if you want to.} sharing_connectionLost{Connection lost. Sharing stays on; your location is sent again when the connection is back.} sharing_endedAccount{Location sharing stopped because your account status changed.} sharing_alreadyActive{Location sharing is already on.} sharing_changed{Sharing changed and was reloaded.} sharing_notificationTitle{Location sharing is on} sharing_notificationBody{Your company admin can see your location. Stop sharing in the app.} consent_title{Share your location} consent_whatTitle{What is collected} consent_what{Your position (latitude and longitude), when it was taken and its accuracy, plus your speed and direction when available. Nothing else is sent from your phone.} consent_whenTitle{When} consent_when{Only while sharing is on: every 10 seconds while moving and every 30 seconds when stopped, also with the app in the background. A notification stays visible the whole time.} consent_whoTitle{Who sees it} consent_who{Your company admin, in Live Tracking. Only your latest location is kept, with no route history.} consent_stopTitle{How to stop} consent_stop{Tap “Stop sharing location” on the Tasks tab or in Profile. It also stops when you log out, your session ends or your account is suspended.} consent_permissionsTitle{Permissions} consent_permissions{Your phone asks for location access while using the app and, on Android 13 and later, for notifications. We never ask for background location access.} consent_accept{Start sharing location} sharing_unknown{Location sharing: status unavailable} sharing_unknownBody{We couldn’t check whether sharing is on. Try again.} sharing_check{Check sharing} strip_on{Location sharing on} strip_off{Location sharing off} strip_start{Turn on} sharing_title{Location sharing} sharing_badgeOn{On} sharing_badgeOff{Off} sharing_badgeUnknown{Unknown} sharing_stopButton{Stop sharing} sharing_startButton{Start sharing} sharing_whoSees{When sharing is on, your company admin sees your latest location.} profile_title{Account} profile_name{Name} profile_phone{Phone number} profile_status{Account status} profile_active{Active} profile_suspended{Suspended} profile_sectionLocation{Location} profile_sectionApp{App} profile_language{Language} profile_languageCurrent{English} profile_version{App version} signOut_confirmBody{Location sharing stops and you need to sign in again.} proof_title{Proof of delivery} proof_recipient{Recipient} proof_nameLabel{Recipient\'\'s name} proof_nameRequired{Enter the name of the person who received the parcel.} proof_nameShort{The name is too short: at least 2 letters.} proof_nameLong{The name is too long: at most 80 characters.} proof_nameInvalid{Use letters only for the name.} proof_photo{Delivery photo} proof_photoHint{Take a photo of the parcel as you hand it over. It goes to your company and is not kept on your phone.} proof_takePhoto{Take photo} proof_retake{Retake} proof_usePhoto{Use photo} proof_photoReady{Photo ready. It is uploaded when you confirm.} proof_uploaded{Photo uploaded.} proof_uploading{Uploading the photo…} proof_uploadFailed{The photo could not be uploaded. It is still here; try again.} proof_uploadRejected{The server did not accept this photo. Take it again.} proof_uploadNotNeeded{This photo is no longer needed. Go back and refresh the parcel.} proof_needName{Enter the recipient\'\'s name first.} proof_needPhoto{Take the delivery photo first.} proof_continue{Continue} proof_photoExpired{The photo was removed to protect it because the app stayed in the background. Take it again.} proof_cameraTitle{Delivery photo} proof_reviewTitle{Review photo} proof_cameraStarting{Starting the camera…} proof_previewLabel{Camera preview} proof_reviewLabel{The delivery photo taken} proof_capture{Take the photo} proof_flashOn{Turn flash on} proof_flashOff{Turn flash off} proof_captureFailed{The photo could not be taken. Try again.} proof_rationaleTitle{The camera is needed for the delivery photo} proof_rationaleBody{The camera is used inside the app only to photograph the parcel at delivery. The app does not open your gallery or keep the photo on your phone.} proof_rationaleContinue{Continue} proof_deniedTitle{Camera not allowed} proof_deniedBody{This delivery needs a photo, which needs the camera. Allow it and try again.} proof_askAgain{Allow camera} proof_openSettings{Open settings} proof_blockedTitle{The camera is blocked in the phone settings} proof_blockedBody{Open the app settings, allow the camera, then come back here.} proof_unavailableTitle{No camera available} proof_unavailableBody{This phone\'\'s camera cannot be used right now. Contact your company to complete the delivery.} proof_recorded{Delivery documented} proof_recordedAt{Time} proof_photoAttached{A delivery photo is attached.} proof_rejected{The proof of delivery was not accepted. Enter it again.} proof_back{Back} tasks_title{My tasks} tasks_empty{No tasks assigned to you right now.} tasks_sample{Sample data — not real tasks.} tasks_cod{COD} tasks_scheduled{Scheduled} status_ASSIGNED{Assigned to driver} status_OUT_FOR_DELIVERY{Out for delivery} status_FAILED_DELIVERY{Delivery failed} priority_HIGH{High} priority_URGENT{Urgent} tasks_searchLabel{Search tasks} tasks_searchHint{Name, tracking number or last phone digits} tasks_searchClear{Clear search} tasks_searchEmpty{No tasks match your search.} tasks_summaryTitle{Open tasks} tasks_tracking{Tracking number} details_callRecipient{Call recipient} details_navigate{Open in maps} details_mapsFailed{No maps app is available on this phone.} details_copyTracking{Copy tracking number} details_trackingCopied{Tracking number copied} tasks_loading{Loading your tasks…} tasks_filter_ALL{All} tasks_filterLabel{Filter tasks by status} tasks_emptyFiltered{No tasks with this status right now.} tasks_showAll{Show all} tasks_updated{Last updated: TIME} tasks_loadingMore{Loading more tasks…} details_title{Parcel details} details_loading{Loading the task…} details_recipient{Recipient} details_recipientName{Recipient name} details_phone{Recipient phone} details_secondaryPhone{Secondary phone} details_call{Call PHONE} details_callFailed{Cannot open the phone app.} details_address{Address} details_locality{City or town} details_area{Area or street} details_landmark{Landmark} details_map{Delivery location map} details_noPin{The delivery location is not pinned on the map.} details_parcel{Parcel} details_merchant{Merchant} details_pieces{Pieces} details_weight{Weight (kg)} details_description{Description} details_instructions{Delivery instructions} details_customerNotes{Customer notes} details_nothingToCollect{Nothing to collect.} details_attempts{Delivery attempts} details_noAttempts{No delivery attempts yet.} attempt_FAILED{Delivery failed} attempt_DELIVERED{Delivered} attempt_other{Attempt} reason_CUSTOMER_UNREACHABLE{Customer unreachable} reason_CUSTOMER_NOT_AVAILABLE{Customer not available} reason_CUSTOMER_REFUSED{Customer refused the parcel} reason_CUSTOMER_REQUESTED_RESCHEDULE{Customer asked for another time} reason_WRONG_ADDRESS{Wrong address} reason_ADDRESS_INACCESSIBLE{Address not accessible} reason_COD_NOT_AVAILABLE{Customer cannot pay the amount} reason_DAMAGED{Parcel damaged} reason_OTHER{Other} reason_UNREACHABLE{Customer unreachable} reason_CUSTOMER_CANCELLED{Customer cancellation} reason_ATTEMPTS_EXHAUSTED{Attempts exhausted} reason_MERCHANT_REQUESTED{Merchant requested return} reason_unknown{Reason not specified} status_DELIVERED{Delivered} status_CANCELLED{Cancelled} status_other{Another status} action_start{Start delivery} action_deliver{Confirm delivery} action_failed{Record failed delivery} action_startConsequence{The parcel moves to Out for delivery and is in your custody.} action_deliverConsequence{The parcel is recorded as delivered to the recipient. This cannot be undone in the app.} action_failedTitle{Record failed delivery} action_failedConsequence{Choose the reason. The parcel stays in your custody as Delivery failed.} action_reasonOtherNoteRequired{Other (note required)} action_noteOptional{Note (optional)} action_noteRequired{Note (required)} action_noteRequiredError{Write a note that explains the reason.} action_deliverCodConsequence{Collect AMOUNT in cash from the recipient. The parcel is recorded as delivered with this collection. This cannot be undone in the app.} action_codRetry{We couldn’t confirm the delivery was saved. Tap Confirm delivery to try again; it will not be recorded twice.} action_amountChanged{The amount to collect changed, so the parcel was reloaded. Check it, then confirm delivery again.} action_nowAmount{Amount to collect: AMOUNT.} action_collectionExists{A collection is already recorded for this parcel, so it was reloaded.} action_requestReused{This delivery request was already used with different details, so the parcel was reloaded. Check it, then try again.} action_startDone{Delivery started.} action_deliverDone{Delivery confirmed.} action_failedDone{Failed delivery recorded.} action_changedReloaded{This parcel changed and was reloaded. Check it, then try again.} action_nowStatus{It is now: STATUS.} action_unknownOutcome{We couldn’t confirm the action was saved, so the parcel was reloaded.} action_notSaved{The action was not saved. Check your connection and try again.} a11y_status{Status: VALUE} a11y_priority{Priority: VALUE} a11y_outcome{Outcome: VALUE} currency_ILS{shekels} currency_JOD{Jordanian dinars} currency_USD{US dollars} currency_EUR{euros} tasks_searchOpen{Search tasks} tasks_searchClose{Close search} tasks_searchChip{Search: QUERY} tasks_searchChipClear{Remove search} tab_ALL{All} tab_ASSIGNED{Assigned} tab_OUT_FOR_DELIVERY{Out for delivery} tab_FAILED_DELIVERY{Failed} tasks_results{Results: COUNT} tasks_emptyHint{Tasks appear here when your company assigns them to you.} tasks_noCod{No collection} details_notes{Notes} details_codMethod{Collection method} details_cash{Cash} a11y_account{Account status: VALUE} a11y_sharing{Location sharing: VALUE} tasks_searchMin{Type at least 2 characters to search.} cod_disabledNotice{Cash collection isn\'\'t enabled right now. Contact your company.} search_noResults{No results for “QUERY”} details_waze{Open in Waze} details_whatsApp{Message PHONE on WhatsApp} details_whatsAppRecipient{Message the recipient on WhatsApp} details_whatsAppFailed{WhatsApp couldn\'\'t be opened on this phone.} details_proofSection{Proof} other{Not available}}'**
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
