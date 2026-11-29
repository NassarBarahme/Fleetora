// FR-SH-06 parcel history sentences. {actor} is "Name (Role)" or "System".
export const parcelHistoryArabic = {
  System: "النظام",
  "Operations staff": "موظف العمليات",
  "{name} ({role})": "{name} ({role})",
  "Parcel created by {actor}.": "تم إنشاء الطرد بواسطة {actor}.",
  "Parcel details edited by {actor}.": "تم تعديل بيانات الطرد بواسطة {actor}.",
  "Status changed by {actor}.": "تم تغيير الحالة بواسطة {actor}.",
  "Parcel received from the merchant by {actor}.":
    "تم استلام الطرد من التاجر بواسطة {actor}.",
  "Parcel received at the warehouse by {actor}.":
    "تم استلام الطرد في المستودع بواسطة {actor}.",
  "Parcel sent out for delivery by {actor}.":
    "تم إخراج الطرد للتوصيل بواسطة {actor}.",
  "Delivery recorded by {actor}.": "تم تسجيل تسليم الطرد بواسطة {actor}.",
  "Failed delivery attempt recorded by {actor}.":
    "تم تسجيل محاولة تسليم فاشلة بواسطة {actor}.",
  "Return started by {actor}.": "تم بدء إرجاع الطرد بواسطة {actor}.",
  "Returned parcel received at the warehouse by {actor}.":
    "تم استلام الطرد المرتجع في المستودع بواسطة {actor}.",
  "Parcel returned to the merchant by {actor}.":
    "تم إرجاع الطرد إلى التاجر بواسطة {actor}.",
  "Parcel cancelled by {actor}.": "تم إلغاء الطرد بواسطة {actor}.",
  "Parcel assigned to {driver} by {actor}.":
    "تم إسناد الطرد إلى {driver} بواسطة {actor}.",
  "Parcel reassigned from {previous} to {driver} by {actor}.":
    "تمت إعادة إسناد الطرد من {previous} إلى {driver} بواسطة {actor}.",
  "Custody recorded as {custody} by {actor}.":
    "تم تسجيل العهدة: {custody} بواسطة {actor}.",
  "COD collection recorded by {actor}.":
    "تم تسجيل تحصيل الدفع عند الاستلام بواسطة {actor}.",
  "Cash remittance recorded by {actor}.": "تم تسجيل توريد النقد بواسطة {actor}.",
  "Pickup requested by {actor}.": "تم طلب استلام الطرد بواسطة {actor}.",
  "Physical receipt confirmed by {actor}.":
    "تم تأكيد الاستلام الفعلي للطرد بواسطة {actor}.",
  "Amendment requested by {actor}.": "تم طلب تعديل الطرد بواسطة {actor}.",
  "Cancellation requested by {actor}.": "تم طلب إلغاء الطرد بواسطة {actor}.",
  "Merchant request approved by {actor}.":
    "تمت الموافقة على طلب التاجر بواسطة {actor}.",
  "Merchant request rejected by {actor}.": "تم رفض طلب التاجر بواسطة {actor}.",
  "Parcel updated by {actor}.": "تم تحديث الطرد بواسطة {actor}.",
  "Reason: {reason}": "السبب: {reason}",
  "Note: {note}": "ملاحظة: {note}",
  "Location: {location}": "الموقع: {location}",
} as const;
export const parcelHistoryEnglish = Object.fromEntries(
  Object.keys(parcelHistoryArabic).map((key) => [key, key]),
) as { [K in keyof typeof parcelHistoryArabic]: K };
