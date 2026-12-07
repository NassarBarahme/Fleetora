// ignore: unused_import
import 'package:intl/intl.dart' as intl;

import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Arabic (`ar`).
class AppLocalizationsAr extends AppLocalizations {
  AppLocalizationsAr([String locale = 'ar']) : super(locale);

  @override
  String text(String key) {
    String _temp0 = intl.Intl.selectLogic(key, {
      'appName': 'Fleetora للسائقين',
      'configuration': 'التطبيق غير مُعدّ بشكل صحيح. تحقق من API_BASE_URL (HTTPS في نسخ الإصدار) ومن DRIVER_TASKS_SOURCE.',
      'loading': 'جارٍ التحميل…',
      'retry': 'إعادة المحاولة',
      'language': 'English',
      'signOut': 'تسجيل الخروج',
      'nav_tasks': 'المهام',
      'nav_profile': 'الملف الشخصي',
      'notFoundPage': 'الصفحة غير موجودة',
      'sessionEnded': 'انتهت الجلسة، سجّل الدخول مرة ثانية',
      'suspendedBanner':
          'حسابك موقوف. يمكنك عرض مهامك دون تنفيذ أي إجراء. تواصل مع شركتك.',
      'offboardedTitle': 'حسابك لم يعد فعّالًا',
      'offboardedBody': 'أنهت شركتك عملك كسائق، لذلك التطبيق مغلق لهذا الحساب. تواصل مع شركتك إذا كنت تعتقد أن هذا خطأ.',
      'error_network':
          'تعذّر الوصول إلى الخادم. تحقق من الاتصال وحاول مرة ثانية.',
      'error_invalidCredentials': 'رقم الهاتف أو كلمة المرور غير صحيحة.',
      'error_invalidPhone': 'أدخل رقم هاتف صحيحًا، مثل 059 123 4567.',
      'error_rateLimited': 'محاولات كثيرة. حاول مرة ثانية بعد SECONDS ثانية.',
      'error_rateLimitedLater': 'محاولات كثيرة. حاول مرة ثانية لاحقًا.',
      'error_driverOffboarded': 'حسابك لم يعد فعّالًا. تواصل مع شركتك.',
      'error_driverSuspended': 'حسابك موقوف. تواصل مع شركتك.',
      'error_driverOnly': 'هذا الحساب لا يمكنه استخدام تطبيق السائق.',
      'error_companyUnavailable':
          'لا تستطيع الشركة قبول هذا التغيير الآن — يرجى التواصل مع الشركة.',
      'error_parcelNotFound': 'هذا الطرد غير مُسند إليك.',
      'error_revisionConflict': 'تغيّر هذا الطرد. أعد تحميله وحاول مرة ثانية.',
      'error_invalidTransition': 'هذا الإجراء غير مسموح في حالة الطرد الحالية.',
      'error_codRequired': 'على هذا الطرد مبلغ للتحصيل ولا يمكن تسليمه من هذا الإصدار من التطبيق.',
      'error_validation': 'بعض البيانات غير صحيحة. تحقق منها وحاول مرة ثانية.',
      'error_forbidden': 'ليست لديك صلاحية لهذا.',
      'error_notFound': 'غير موجود.',
      'error_conflict': 'تغيّر هذا في الأثناء. أعد التحميل وحاول مرة ثانية.',
      'error_server': 'حدث خطأ في الخادم. حاول مرة ثانية.',
      'error_sessionChanged': 'تغيّرت الجلسة. حاول مرة ثانية.',
      'refresh': 'تحديث',
      'login_title': 'تسجيل دخول السائق',
      'login_phone': 'رقم الهاتف',
      'login_password': 'كلمة المرور',
      'login_showPassword': 'إظهار كلمة المرور',
      'login_hidePassword': 'إخفاء كلمة المرور',
      'login_submit': 'تسجيل الدخول',
      'login_phoneRequired': 'أدخل رقم هاتفك.',
      'login_passwordRequired': 'أدخل كلمة المرور.',
      'login_activateLink': 'أول مرة؟ كيف تفعّل حسابك',
      'activation_title': 'تفعيل حسابك',
      'activation_step1': 'ترسل لك شركتك رابط دعوة عبر رسالة نصية أو واتساب.',
      'activation_step2': 'افتح الرابط في متصفح هاتفك واختر كلمة مرور (6 أحرف على الأقل، منها حرف إنجليزي كبير).',
      'activation_step3':
          'ارجع إلى هذا التطبيق وسجّل الدخول برقم هاتفك وكلمة المرور الجديدة.',
      'activation_expiry': 'الرابط صالح لمدة 48 ساعة ولمرة واحدة. إذا انتهت صلاحيته أو لم يعمل، اطلب من شركتك إرسال رابط جديد.',
      'activation_back': 'العودة لتسجيل الدخول',
      'profile_title': 'الملف الشخصي',
      'profile_name': 'الاسم',
      'profile_phone': 'رقم الهاتف',
      'profile_status': 'حالة الحساب',
      'profile_active': 'فعّال',
      'profile_suspended': 'موقوف',
      'tasks_title': 'مهامي',
      'tasks_empty': 'لا توجد مهام مُسندة إليك حاليًا.',
      'tasks_sample': 'بيانات تجريبية — ليست مهامًا حقيقية.',
      'tasks_cod': 'التحصيل',
      'tasks_scheduled': 'الموعد',
      'status_ASSIGNED': 'مسند إلى سائق',
      'status_OUT_FOR_DELIVERY': 'قيد التوصيل',
      'status_FAILED_DELIVERY': 'تعذر التسليم',
      'priority_HIGH': 'عالية',
      'priority_URGENT': 'عاجلة',
      'tasks_tracking': 'رقم التتبع',
      'tasks_loading': 'جارٍ تحميل مهامك…',
      'other': 'غير متاح',
    });
    return '$_temp0';
  }
}
