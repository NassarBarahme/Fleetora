// ignore: unused_import
import 'package:intl/intl.dart' as intl;

import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String text(String key) {
    String _temp0 = intl.Intl.selectLogic(key, {
      'appName': 'Fleetora Driver',
      'configuration': 'The app is not configured correctly. Check API_BASE_URL (HTTPS in release builds) and DRIVER_TASKS_SOURCE.',
      'loading': 'Loading…',
      'retry': 'Try again',
      'language': 'العربية',
      'signOut': 'Log out',
      'nav_tasks': 'Tasks',
      'nav_profile': 'Profile',
      'notFoundPage': 'Page not found',
      'sessionEnded': 'Your session ended, please sign in again',
      'suspendedBanner': 'Your account is suspended. You can view your tasks but cannot act on them. Contact your company.',
      'offboardedTitle': 'Your account is no longer active',
      'offboardedBody': 'Your company has ended your work as a driver, so the app is closed for this account. Contact your company if you think this is a mistake.',
      'error_network':
          'Cannot reach the server. Check your connection and try again.',
      'error_invalidCredentials': 'The phone number or password is incorrect.',
      'error_invalidPhone':
          'Enter a valid phone number, for example 059 123 4567.',
      'error_rateLimited': 'Too many attempts. Try again in SECONDS seconds.',
      'error_rateLimitedLater': 'Too many attempts. Try again later.',
      'error_driverOffboarded':
          'Your account is no longer active. Contact your company.',
      'error_driverSuspended':
          'Your account is suspended. Contact your company.',
      'error_driverOnly': 'This account cannot use the driver app.',
      'error_companyUnavailable': 'The company cannot accept this change right now — please contact the company.',
      'error_parcelNotFound': 'This parcel is not assigned to you.',
      'error_revisionConflict': 'This parcel changed. Reload it and try again.',
      'error_invalidTransition':
          'This action is not allowed for the parcel\'\'s current status.',
      'error_codRequired': 'This parcel has an amount to collect and cannot be delivered from this app version.',
      'error_validation':
          'Some details are not valid. Check them and try again.',
      'error_forbidden': 'You do not have access to this.',
      'error_notFound': 'Not found.',
      'error_conflict': 'This changed in the meantime. Reload and try again.',
      'error_server': 'Something went wrong on the server. Try again.',
      'error_sessionChanged': 'Your session changed. Try again.',
      'refresh': 'Refresh',
      'login_title': 'Driver sign in',
      'login_phone': 'Phone number',
      'login_password': 'Password',
      'login_showPassword': 'Show password',
      'login_hidePassword': 'Hide password',
      'login_submit': 'Sign in',
      'login_phoneRequired': 'Enter your phone number.',
      'login_passwordRequired': 'Enter your password.',
      'login_activateLink': 'First time? How to activate your account',
      'activation_title': 'Activate your account',
      'activation_step1':
          'Your company sends you an invitation link by SMS or WhatsApp.',
      'activation_step2': 'Open the link in your phone\'\'s browser and choose a password (at least 6 characters with one capital letter).',
      'activation_step3': 'Come back to this app and sign in with your phone number and the new password.',
      'activation_expiry': 'The link works for 48 hours and only once. If it expired or does not work, ask your company to send a new one.',
      'activation_back': 'Back to sign in',
      'profile_title': 'Profile',
      'profile_name': 'Name',
      'profile_phone': 'Phone number',
      'profile_status': 'Account status',
      'profile_active': 'Active',
      'profile_suspended': 'Suspended',
      'tasks_title': 'My tasks',
      'tasks_empty': 'No tasks assigned to you right now.',
      'tasks_sample': 'Sample data — not real tasks.',
      'tasks_cod': 'COD',
      'tasks_scheduled': 'Scheduled',
      'status_ASSIGNED': 'Assigned to driver',
      'status_OUT_FOR_DELIVERY': 'Out for delivery',
      'status_FAILED_DELIVERY': 'Delivery failed',
      'priority_HIGH': 'High',
      'priority_URGENT': 'Urgent',
      'tasks_tracking': 'Tracking number',
      'tasks_loading': 'Loading your tasks…',
      'other': 'Not available',
    });
    return '$_temp0';
  }
}
