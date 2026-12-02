import type { Locale } from "@/lib/i18n";
import type { MerchantActivationStep } from "./merchant-activation-contract";

type MerchantActivationCopy = {
  title: string;
  checking: string;
  stepsLabel: string;
  steps: Record<MerchantActivationStep, string>;
  stepStates: { done: string; current: string; upcoming: string };
  nextTitle: string;
  next: string;
  help: string;
  open: string;
  code: string;
  copy: string;
  show: string;
  hide: string;
  installHint: string;
  copied: string;
  failed: string;
  unusableTitle: string;
  unusable: string;
  unusableHint: string;
  limitedTitle: string;
  limited: string;
  unavailableTitle: string;
  unavailable: string;
  retry: string;
};

// OD-51: wording never says why a link can't be used (no invalid/expired/used/revoked hints).
export const merchantActivationCopy: Record<Locale, MerchantActivationCopy> = {
  en: {
    title: "Activate Fleetora Merchant",
    checking: "Checking your invitation…",
    stepsLabel: "Activation steps",
    steps: {
      "open-link": "Open your invitation link",
      "open-app": "Open the Fleetora Merchant app",
      "accept-in-app": "Review and accept in the app",
    },
    stepStates: { done: "Completed", current: "Current step", upcoming: "Not started" },
    nextTitle: "What happens next",
    next: "In the app, review your invitation and accept it. For a new merchant account this includes the agreement with your delivery company. Once you accept, your account is ready and you can sign in and start working.",
    help: "Open the app with the button below. If it doesn't open, copy the activation code and paste it under Activate account in the app.",
    open: "Open Fleetora app",
    code: "Activation code",
    copy: "Copy activation code",
    show: "Show code",
    hide: "Hide code",
    installHint: "Don't have the app yet? Install Fleetora Merchant on your phone, then open this link again.",
    copied: "Code copied.",
    failed: "Select the code and copy it manually.",
    unusableTitle: "This invitation link can't be used",
    unusable: "Ask your company for a new invitation link.",
    unusableHint: "Don't have the app yet? Install Fleetora Merchant on your phone, then ask your company for a new invitation.",
    limitedTitle: "Too many attempts",
    limited: "Wait a few minutes, then try again.",
    unavailableTitle: "We couldn't check your invitation",
    unavailable: "Check your connection, then try again.",
    retry: "Try again",
  },
  ar: {
    title: "تفعيل تطبيق Fleetora Merchant",
    checking: "جارٍ التحقق من الدعوة…",
    stepsLabel: "خطوات التفعيل",
    steps: {
      "open-link": "افتح رابط الدعوة",
      "open-app": "افتح تطبيق Fleetora Merchant",
      "accept-in-app": "راجع واقبل داخل التطبيق",
    },
    stepStates: { done: "مكتملة", current: "الخطوة الحالية", upcoming: "لم تبدأ بعد" },
    nextTitle: "ماذا يحدث بعد ذلك",
    next: "في التطبيق، راجع الدعوة واقبلها. لحساب تاجر جديد يشمل ذلك الاتفاقية مع شركة التوصيل. بعد القبول يصبح حسابك جاهزاً ويمكنك تسجيل الدخول والبدء بالعمل.",
    help: "افتح التطبيق بالزر أدناه. إذا لم يفتح، انسخ رمز التفعيل والصقه في خيار تفعيل الحساب داخل التطبيق.",
    open: "فتح تطبيق Fleetora",
    code: "رمز التفعيل",
    copy: "نسخ رمز التفعيل",
    show: "إظهار الرمز",
    hide: "إخفاء الرمز",
    installHint: "ليس لديك التطبيق؟ ثبّت تطبيق Fleetora Merchant على هاتفك ثم افتح هذا الرابط مجدداً.",
    copied: "تم نسخ الرمز.",
    failed: "حدد الرمز وانسخه يدوياً.",
    unusableTitle: "لا يمكن استخدام رابط الدعوة هذا",
    unusable: "اطلب رابط دعوة جديداً من شركتك.",
    unusableHint: "ليس لديك التطبيق؟ ثبّت تطبيق Fleetora Merchant على هاتفك ثم اطلب دعوة جديدة من شركتك.",
    limitedTitle: "محاولات كثيرة",
    limited: "انتظر بضع دقائق ثم حاول مرة أخرى.",
    unavailableTitle: "تعذّر التحقق من الدعوة",
    unavailable: "تحقق من اتصالك ثم حاول مرة أخرى.",
    retry: "إعادة المحاولة",
  },
};
